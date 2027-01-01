# -*- coding: utf-8 -*-
"""근거 시각(요약·회의록·할 일의 줄마다 녹음의 어디에서 나온 말인지)의 시험.
- 줄과 받아쓴 글을 견주어 자리를 찾는 규칙(cite_lines): 그대로 옮긴 줄, 바꿔 쓴 줄, 없는 말, 두 곳에 나오는 말, 숫자와 이름, 제목·표·들여 쓴 목록·할 일 줄, 다른 언어, 빈 글
- AI가 적은 시각: 줄의 말이 다른 한곳에 거의 다 있을 때만 그리로 옮기고, 맞는 말이 적다는 까닭으로는 떼지도 감추지도 않는다
- 얼마나 맞는가: 지어낸 회의 여덟 주제를 섞고 잘못 들은 글자까지 넣어 잰 수를 찍는다 (끝의 줄들)
- 걸리는 시간: 세 시간 회의, 일부러 가장 느리게 만든 글
- 기록 안에서: 글을 만들 때 적기, 손으로 고친 글, 고치거나 다시 받아쓴 스크립트와 되돌리기, 번역본, 내보내는 글마다, 기록 파일, 예전 기록

가짜 AI 와 가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 글은 모두 지어낸 것이다. 진짜 녹음이나 진짜 AI 의 요약으로 잰 것이 아니다.
쓰는 법: venv/bin/python -I t/test_cite.py   (끝에 "RESULT: n passed, m failed")
"""
import copy
import importlib.util
import io
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
(ROOT / "tmp-backend").mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix="sorigul-cite-", dir=str(ROOT / "tmp-backend")))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
os.environ.update(SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:9")
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("sorigul", str(APP / "sorigul.py"))
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)
RECS = TMP / "Sorigul" / "기록"
RID = "20270101-100000-aaaaaa"

FACTS = {      # 주제: [(회의에서 한 말, 그것을 옮겨 쓴 요약의 줄)]
    "도서관": [
        ("열람실 바닥은 그러면 고무 타일로 가는 걸로 하시죠. / 발소리가 많이 난다는 얘기가 계속 있었으니까요.", "발소리 민원 때문에 열람실 바닥을 고무 타일로 바꾸기로 함"),
        ("서가를 두 줄 빼면 휠체어가 지나갈 수 있는 폭이 나온다고 하더라고요.", "휠체어 통로 확보를 위해 서가 두 줄을 줄이는 방안 제시"),
        ("공사 기간은 업체에서 육 주를 잡았는데 저는 팔 주는 봐야 된다고 생각해요.", "공사 기간은 업체 안보다 긴 팔 주로 잡아야 한다는 의견"),
        ("어린이 자료실은 이 층에서 일 층으로 내리는 게 유모차 때문에라도 맞고요.", "어린이 자료실을 일 층으로 옮김(유모차 이용 고려)"),
        ("휴관하는 동안은 주민센터 옆 컨테이너에서 예약 도서만 내주기로 했습니다.", "휴관 중에는 주민센터 옆 컨테이너에서 예약 도서만 대출"),
        ("조명은 천장에서 바로 내리쬐는 거 말고 책상마다 스탠드를 놓자는 거였죠.", "천장 조명 대신 책상별 스탠드 설치 제안"),
        ("콘센트가 지금 열두 개밖에 없어서 노트북 쓰시는 분들이 바닥에 앉아 계세요.", "콘센트가 12개뿐이라 노트북 이용자가 바닥에 앉는 문제"),
        ("개관식은 크게 안 하고 그날 오신 분들께 책갈피만 나눠 드리는 걸로 정리할게요.", "개관식은 생략하고 방문객에게 책갈피를 나눠 주기로 결정"),
    ],
    "앱 출시": [
        ("결제 화면에서 자꾸 튕긴다는 제보가 이번 주에만 스물세 건 들어왔어요.", "이번 주 결제 화면 튕김 제보 23건 접수"),
        ("아이폰은 심사가 오래 걸리니까 안드로이드 먼저 11월 9일에 내보내요.", "안드로이드 버전을 11월 9일 먼저 출시(아이폰은 심사 지연 고려)"),
        ("첫 화면 배너는 아예 없애 버리자고요. / 누르는 사람이 천 명 중에 두 명도 안 돼요.", "클릭률이 낮은 첫 화면 배너 삭제"),
        ("알림을 밤 열 시 이후에는 안 보내게 막아 두는 거 그거 꼭 들어가야 됩니다.", "밤 10시 이후 알림 차단 기능을 반드시 넣기로 함"),
        ("베타 테스터는 백오십 명 모집했는데 실제로 들어온 사람은 육십 명 정도예요.", "베타 테스터 150명 모집 중 실제 참여는 60명가량"),
        ("서버 비용이 지난달 대비 사십 퍼센트 뛰었는데 이미지 때문인 것 같습니다.", "이미지 용량으로 서버 비용이 전월보다 40% 증가한 것으로 추정"),
        ("로그인은 전화번호 하나로만 하고 이메일 가입은 나중으로 미루죠.", "로그인은 전화번호 방식만 우선 제공, 이메일 가입은 추후 검토"),
        ("다크 모드에서 글자가 안 보이는 화면이 세 군데 남아 있습니다.", "다크 모드 글자 가독성 문제가 세 화면에 남아 있음"),
    ],
    "창고 이전": [
        ("새 창고는 톨게이트에서 십 분 거리라 새벽 배송 차 돌리기가 훨씬 낫습니다.", "새 창고는 톨게이트와 가까워 새벽 배송에 유리"),
        ("임대료가 평당 삼만 오천 원인데 이 년 계약하면 삼만 이천까지 깎아 준대요.", "2년 계약 시 임대료를 평당 3만 2천 원까지 할인 가능"),
        ("냉동고는 옮기다가 고장 날 수 있으니까 이번 기회에 새로 두 대 사는 걸로 하죠.", "이전 과정의 고장 우려로 냉동고 두 대를 새로 구입하기로 함"),
        ("지게차 자격증 있는 분이 야간 조에는 한 명도 없다는 게 문제예요.", "야간 조에 지게차 자격자가 없음"),
        ("재고 조사는 이사 전날 하루 종일 출고를 멈추고 다 같이 셉시다.", "이사 전날 출고를 중단하고 전원이 재고 조사 실시"),
        ("박스 테이프랑 송장 용지는 거래처를 바꾸면 한 달에 사십만 원이 줄어요.", "테이프·송장 용지 거래처 변경으로 월 40만 원 절감 예상"),
        ("옥상에 물이 새는 자리가 두 군데 있는데 주인이 장마 전에 막아 준다고 했습니다.", "옥상 누수 두 곳은 건물주가 장마 전에 수리하기로 약속"),
        ("기존 창고는 9월 말에 비워 줘야 해서 겹치는 기간이 열흘밖에 안 돼요.", "기존 창고를 9월 말까지 비워야 해 겹치는 기간이 열흘에 그침"),
    ],
    "카페 메뉴": [
        ("감자 수프는 원가가 천팔백 원이라 육천 원에는 못 팔아요.", "감자 수프 원가가 1,800원으로 6천 원 판매는 어려움"),
        ("유자차가 겨울에 잘 나갔으니까 여름에는 유자 에이드로 바꿔 봅시다.", "겨울에 인기 있던 유자차를 여름용 유자 에이드로 출시 검토"),
        ("오트 우유로 바꾸면 추가로 오백 원 받는 거는 안 받는 걸로 했고요.", "오트 우유 변경 추가금 500원 폐지"),
        ("크루아상이 오후 두 시면 다 떨어지는데 굽는 횟수를 하루 세 번으로 늘려야 돼요.", "크루아상 조기 품절로 굽는 횟수를 하루 3회로 확대 필요"),
        ("빨대는 종이로 하니까 자꾸 눅눅해진다고 하셔서 옥수수 전분 빨대를 주문했어요.", "눅눅해지는 종이 빨대 대신 옥수수 전분 빨대 주문"),
        ("단골 쿠폰은 도장 열 개에서 여덟 개로 줄입시다.", "단골 쿠폰 도장 개수를 10개에서 8개로 축소"),
        ("매장 음악이 너무 크다는 후기가 세 개나 올라왔더라고요.", "매장 음악 소리가 크다는 후기 다수"),
        ("원두는 지금 볶는 집이 문을 닫아서 다음 달부터 군산에 있는 곳에서 받습니다.", "기존 로스터리 폐업으로 다음 달부터 군산 업체의 원두 사용"),
    ],
    "동네 축제": [
        ("무대는 분수대 앞에 세우면 전기를 끌어오기가 쉬워요.", "전기 연결이 쉬운 분수대 앞에 무대 설치"),
        ("비 오면 체육관으로 옮긴다는 걸 포스터에 꼭 적어야 합니다.", "우천 시 체육관으로 장소를 바꾼다는 안내를 포스터에 표기"),
        ("먹거리 부스는 스무 팀이 신청했는데 자리는 열네 개라 추첨해야 돼요.", "먹거리 부스 신청 20팀, 자리 14개로 추첨 진행"),
        ("어린이 그림 대회 상품은 문화상품권 말고 색연필 세트로 하는 게 어때요.", "그림 대회 상품으로 색연필 세트 제안"),
        ("주차는 초등학교 운동장을 빌리기로 교감 선생님하고 얘기됐습니다.", "주차장으로 초등학교 운동장을 빌리기로 협의 완료"),
        ("작년에 쓰레기 봉투가 모자라서 밤에 난리였으니까 올해는 삼백 장 준비합시다.", "작년 부족했던 쓰레기 봉투를 300장 준비"),
        ("풍물패 공연비가 팔십만 원인데 협찬받은 떡집에서 절반 내 준대요.", "풍물패 공연비 80만 원 중 절반을 떡집이 협찬"),
        ("안전 요원은 조끼 입고 네거리마다 두 명씩 서 있는 걸로 하죠.", "네거리마다 조끼 입은 안전 요원 두 명씩 배치"),
    ],
    "사내 교육": [
        ("신입 교육을 사흘에서 닷새로 늘려 달라는 요청이 영업팀에서 왔어요.", "영업팀이 신입 교육 기간을 닷새로 연장해 달라고 요청"),
        ("엑셀 강의는 녹화본으로 돌리고 질문만 목요일에 모아서 받겠습니다.", "엑셀 강의는 녹화본으로 대체하고 질문은 목요일에 취합"),
        ("작년 설문에서 제일 점수가 낮았던 게 발표 수업이었거든요. / 강사님이 혼자 말씀만 하셨다고.", "발표 수업이 작년 설문 만족도 최하위"),
        ("외부 강사료는 시간당 이십오만 원까지만 결재가 됩니다.", "외부 강사료 한도는 시간당 25만 원"),
        ("교육장 빔프로젝터가 노랗게 나와서 램프를 갈아야 해요.", "교육장 빔프로젝터 램프 교체 필요"),
        ("안전 교육은 법으로 정해진 거라 11월 안에 전 직원이 다 들어야 합니다.", "법정 안전 교육을 11월 안에 전 직원 이수"),
        ("선배가 후배 한 명씩 맡아서 석 달 동안 점심 같이 먹는 제도를 다시 살리죠.", "선후배 점심 멘토링 제도를 석 달 과정으로 부활"),
        ("수료증은 종이로 안 뽑고 메일로만 보내 드리겠습니다.", "수료증은 메일로만 발송"),
    ],
    "채용": [
        ("디자이너 지원자가 마흔 명인데 포트폴리오를 안 낸 사람이 절반이에요.", "디자이너 지원자 40명 중 절반이 포트폴리오 미제출"),
        ("면접을 세 번 보니까 중간에 그만두는 분이 많아서 두 번으로 줄입니다.", "중도 포기를 줄이려고 면접을 두 차례로 축소"),
        ("연봉은 공고에 범위라도 적어야 지원자가 헛걸음을 안 하죠.", "채용 공고에 연봉 범위를 적자는 의견"),
        ("계약직으로 먼저 여섯 달 해 보고 전환하는 거는 요즘 분들이 싫어하세요.", "6개월 계약직 후 전환 방식은 지원자 선호가 낮음"),
        ("대구 지사 자리는 석 달째 비어 있어서 김 과장님이 주말마다 내려가십니다.", "대구 지사 공석이 석 달째 이어져 김 과장이 주말마다 출장"),
        ("과제 전형에 돈을 드리자는 얘기가 나왔는데 오만 원 정도면 괜찮지 않을까요.", "과제 전형 참가비 5만 원 지급 검토"),
        ("탈락하신 분들한테도 이유를 두 줄이라도 써서 보내는 게 예의 같아요.", "탈락자에게도 간단한 사유를 안내하자는 제안"),
        ("경력 증명서는 입사하고 이 주 안에 내면 되는 걸로 바꿨습니다.", "경력 증명서 제출 기한을 입사 후 2주로 변경"),
    ],
    "보안 점검": [
        ("퇴사하신 분 계정이 일곱 개나 살아 있었습니다. / 바로 막았고요.", "퇴사자 계정 7개가 남아 있어 즉시 차단"),
        ("공용 비밀번호를 모니터에 붙여 놓은 자리가 아직도 있더라고요.", "공용 비밀번호를 모니터에 붙여 둔 자리 발견"),
        ("출입 카드 기록은 구십 일 지나면 지워지는데 일 년은 보관해야 된답니다.", "출입 카드 기록 보관 기간을 90일에서 1년으로 늘려야 함"),
        ("백업은 매일 새벽에 도는데 복구를 한 번도 해 본 적이 없어요.", "매일 백업하지만 복구 시험은 한 적이 없음"),
        ("회의실 와이파이하고 업무용 망을 이번 달 안에 나누겠습니다.", "회의실 와이파이와 업무용 망을 이달 안에 분리"),
        ("가짜 메일 훈련을 했더니 백 명 중에 열여덟 명이 눌렀어요.", "가짜 메일 훈련에서 100명 중 18명이 링크를 누름"),
        ("노트북 분실 신고는 전화로만 받던 걸 채팅으로도 받게 하죠.", "노트북 분실 신고 창구를 채팅까지 확대"),
        ("서버실 에어컨 소리가 이상해서 월요일에 기사님이 오십니다.", "서버실 에어컨 이상으로 월요일 기사 방문 예정"),
    ],
}
ELSEWHERE = [      # 회의에 나오지 않은 말
    "해외 지사 설립을 위한 현지 법무법인 선정 완료", "신제품 향수 라인의 용기 색상은 짙은 보라색으로 확정", "고래 관찰 투어의 출항 시각을 한 시간 앞당김", "반려견 미용 예약이 봄철에 몰려 대기 명단 운영", "태양광 패널 각도를 계절마다 조절하는 방안 논의",
    "연극 대본 3막의 결말을 비극으로 고쳐 쓰기로 함", "선박 엔진 정비 주기를 500시간으로 단축", "등산로 이정표에 점자를 추가하기로 합의", "우주 쓰레기 관측 자료의 공개 범위를 넓히자는 의견", "양봉장 벌통 40개를 산 중턱으로 이동", "피아노 조율사가 화요일에 방문",
    "수영장 염소 농도 기준을 다시 측정하기로 함", "와인 저장고 온도를 13도로 유지", "마라톤 코스의 급수대 간격이 너무 멀다는 지적", "도자기 가마 온도를 낮춰 균열을 줄이는 실험 진행", "전세 계약 만료 전에 이사할 집을 구해야 함", "드론 촬영 허가 신청서를 군부대에 제출",
    "뮤지컬 의상 대여료를 배우별로 정산"]
REWORDED = [       # 뜻은 같지만 말을 거의 모두 바꿔 쓴 줄, FACTS 의 어느 줄인지(첫머리)
    ("소음을 줄이려고 독서 공간의 바닥재를 교체", "발소리 민원"), ("통로를 넓혀 이동 약자 접근성 개선", "휠체어 통로"), ("공기를 여유 있게 두 달로 계획", "공사 기간은"), ("유아 동반 이용객을 위해 아동 열람 공간을 아래층에 배치", "어린이 자료실"),
    ("임시 창구에서 사전 신청한 책만 제공", "휴관 중에는"), ("좌석마다 개별 등을 두어 눈부심 해소", "천장 조명"), ("전원 부족으로 노트북 사용자 불편", "콘센트가"), ("오픈 행사는 간소하게 진행하고 기념품 증정", "개관식은"),
    ("결제 오류 신고 급증", "이번 주 결제"), ("구글 쪽을 우선 공개하고 애플은 나중에", "안드로이드 버전"), ("효과가 없는 메인 광고 영역 제거", "클릭률이"), ("심야 시간대 푸시 금지", "밤 10시"),
    ("시험 사용자 참여율이 절반에 못 미침", "베타 테스터"), ("사진 파일이 커서 인프라 지출 증가", "이미지 용량"), ("가입 절차를 휴대폰 인증으로 단순화", "로그인은"), ("어두운 화면에서 가독성 문제 잔존", "다크 모드"),
    ("고속도로 접근성이 좋아 이른 시간 배송에 유리", "새 창고는"), ("장기 계약으로 월세 인하 협상 가능", "2년 계약"), ("냉장 설비는 이전하지 않고 신규 구매", "이전 과정의"), ("밤 근무자 중 장비 운전 자격 보유자 부재", "야간 조에"),
    ("이사 하루 전 물류를 멈추고 전 품목 실사", "이사 전날"), ("소모품 공급처 변경으로 비용 절감", "테이프"), ("지붕 누수는 임대인이 보수 예정", "옥상 누수"), ("기존 건물 퇴거 기한이 촉박", "기존 창고를")]
VAGUE = [          # 요약에 흔하지만 어디라고 말하기 어려운 줄
    "다음 회의 일정은 추후 공유하기로 함", "담당자별로 진행 상황을 확인하기로 함", "비용 문제를 다시 검토할 필요가 있음", "전반적으로 준비가 순조롭다는 평가", "의견을 모아 다음 주에 결정하기로 함"]
CHAT = [           # 어느 회의에나 있는 말
    "네 그 부분은 저도 같은 생각입니다.", "잠깐만요 제가 자료를 좀 찾아볼게요.", "그 얘기는 지난번에도 한 번 나왔던 것 같은데요.", "아 그건 제가 확인해 보고 다시 말씀드릴게요.", "일단 비용이 얼마나 드는지부터 보시죠.", "다음 주까지는 정리해서 공유하겠습니다.",
    "음 그러면 담당자를 누구로 할까요.", "저는 조금 다르게 생각하는데요.", "그게 사실 말처럼 쉽지가 않아요.", "맞아요 저도 그렇게 들었습니다.", "이거는 오늘 결정하고 넘어가면 좋겠어요.", "시간이 좀 빠듯하긴 한데 해 볼게요.", "혹시 다른 의견 있으신 분 계세요.",
    "그럼 그거는 그렇게 진행하는 걸로 하고요.", "잘 안 들리는데 조금만 크게 말씀해 주세요.", "작년에는 어떻게 했었죠.", "아무래도 준비할 게 많으니까 미리미리 해야죠.", "그 문제는 조금 더 검토가 필요할 것 같습니다.", "네 네 알겠습니다.",
    "메일로 한 번 더 보내 주시면 감사하겠습니다.", "이거 화면 공유가 되고 있나요.", "커피 좀 가져올게요.", "그러니까 제 말은 순서를 바꾸자는 거예요.", "거기까지는 생각을 못 했네요."]
AROUND = {         # 그 주제의 낱말이 들었지만 다른 말
    "도서관": ["도서관 공사 얘기부터 할게요.", "열람실은 시험 기간에 자리가 늘 모자라요.", "서가 배치도를 아직 못 받았습니다.", "휴관 안내문은 누가 쓰죠.", "어린이 자료실 벽 색은 나중에 정하고요."],
    "앱 출시": ["출시 준비가 얼마나 됐는지 볼게요.", "결제 쪽은 담당자가 휴가라서요.", "알림 문구는 마케팅에서 다시 준대요.", "안드로이드 기기가 종류가 너무 많아요.", "서버는 일단 지금 그대로 두고요."],
    "창고 이전": ["창고 이전 건으로 넘어가겠습니다.", "임대료 얘기는 총무팀하고 더 해야 돼요.", "냉동고 전기 요금도 만만치 않습니다.", "출고 마감 시간은 그대로 다섯 시고요.", "지게차가 한 대 고장 났었죠."],
    "카페 메뉴": ["신메뉴 시식은 다들 해 보셨죠.", "원두 값이 계속 올라요.", "크루아상 말고 다른 빵도 생각해 봐야 하고요.", "수프는 겨울에만 팔까 봐요.", "쿠폰 앱은 돈이 많이 들어요."],
    "동네 축제": ["축제 준비 위원회에서 온 내용입니다.", "포스터 시안은 두 개가 나왔어요.", "부스 천막은 구청에서 빌려준대요.", "무대 음향 업체는 작년하고 같아요.", "공연 순서는 아직 안 정했습니다."],
    "사내 교육": ["교육 일정표를 띄워 놓을게요.", "신입이 이번에 아홉 명이에요.", "강의 만족도가 전체적으로는 괜찮았어요.", "교육장 예약이 겹치는 날이 있습니다.", "강사님 섭외는 제가 하고 있어요."],
    "채용": ["채용 현황 말씀드릴게요.", "지원자가 작년보다는 많아요.", "면접관 일정 맞추기가 제일 어렵습니다.", "공고는 세 군데에 올렸고요.", "대구 쪽은 사람 구하기가 쉽지 않네요."],
    "보안 점검": ["보안 점검 결과 보고드리겠습니다.", "비밀번호 바꾸라는 안내는 두 번 나갔어요.", "출입 카드 새로 만드신 분 있으시죠.", "서버실 열쇠는 총무팀에 있습니다.", "백업 용량이 거의 찼어요."],
}
NUMBERS = []       # 잰 수: 끝에 찍는다


# ---------------------------------------------------------------- 짧은 회의 하나 (약 5분). 줄마다 20초
TALK = [
    "네 그러면 시작할게요. 오늘은 화분 축제 이야기입니다.",
    "입구에 놓을 화분은 노란 국화로 마흔 개 주문하겠습니다.",
    "화분 값은 한 개에 4500원이고 운반비는 따로 3만 원이래요.",
    "네 그 부분은 저도 같은 생각입니다.",
    "포스터는 민서 씨가 금요일까지 다시 그려 주기로 했어요.",
    "비가 오면 뒤뜰 천막으로 옮깁시다.",
    "1구역 매출은 320만 원이었고요.",
    "2구역 매출은 480만 원이었습니다.",
    "3구역 매출은 150만 원밖에 안 됐어요.",
    "잠깐만요 제가 자료를 좀 찾아볼게요.",
    "신청서는 QR 코드 말고 종이로 받는 게 낫겠어요.",
    "물 주는 당번은 하루에 두 번 아침이랑 저녁으로 나누죠.",
    "주차 자리가 모자라서 옆 교회 마당을 빌리려고요.",
    "그럼 그거는 그렇게 진행하는 걸로 하고요.",
    "다음 회의는 다음 주 수요일 세 시에 하겠습니다.",
]
UNITS = [(i * 20.0, x) for i, x in enumerate(TALK)]


def at(line, units=UNITS, kind="summary"):
    """그 줄에 붙는 시각 (없으면 None)."""
    got = s.cite_lines(line, units, kind)[1]
    return got[0][1] if got else None


class Find(unittest.TestCase):
    def test_exact_quotes(self):
        for i in (1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 14):
            self.assertEqual(at("- " + TALK[i]), i * 20.0, TALK[i])

    def test_said_in_other_words(self):
        for line, want in (("- 입구에 노란 국화 화분 40개를 놓기로 하고 주문", 20), ("- 화분 값은 개당 4,500원, 운반비 3만 원 별도", 40), ("- 민서가 금요일까지 포스터를 다시 그림", 80),
                           ("- 우천 시 뒤뜰 천막으로 장소 이동", 100), ("- 당번이 하루 두 번(아침, 저녁) 물 주기", 220), ("- 주차 공간 부족으로 옆 교회 마당 대여 추진", 240)):
            self.assertEqual(at(line), want, line)

    def test_spaces_and_particles_do_not_matter(self):
        self.assertEqual(at("- 옆교회 마당 빌리기, 주차자리 모자람"), 240)
        self.assertEqual(at("- 뒤뜰천막으로 옮긴다 비가오면"), 100)

    def test_words_that_were_never_said(self):
        for line in ELSEWHERE + ["화분", "축제", "- 없음", "- 확인 필요", "- 녹음에 없음", "- 전반적으로 분위기가 좋았음", "- 여러 의견을 나눔", "?!", "- 12"]:
            self.assertIsNone(at(line), line)

    def test_numbers_tell_alike_lines_apart(self):
        for line, want in (("- 1구역 매출 320만 원", 120), ("- 2구역 매출 480만 원", 140), ("- 3구역 매출 150만 원으로 부진", 160)):
            self.assertEqual(at(line), want, line)
        self.assertEqual(s.cite_words("값은 4,500원, 3만 원"), {"값은": 1, "#4500": 2, "4500원": 2, "#3": 4, "3만": 4})

    def test_names(self):
        self.assertEqual(at("- 신청서는 qr 코드 대신 종이로 접수"), 200)
        self.assertIsNone(at("- 신청서는 팩스로 접수"))         # 한 낱말만 맞은 것은 자리가 아니다

    def test_one_word_is_not_a_place(self):
        self.assertIsNone(at("- 포스터"))
        self.assertIsNone(at("- 천막으로 천막으로 천막으로"))

    def test_said_in_two_places(self):
        far = UNITS + [(1000 + i * 20.0, x) for i, x in enumerate(TALK)]
        self.assertEqual(at("- " + TALK[12], far), 240)             # 똑같은 말을 두 번 했으면 처음 말한 자리
        half = [(0.0, "노란 국화 화분 받침대는 입구에 놓고요"), (500.0, "노란 국화 화분 받침대가 뒤뜰에도 있어요")] + [(600.0 + i * 20, x) for i, x in enumerate(TALK[3:])]
        self.assertIsNone(at("- 노란 국화 화분 받침대 색깔과 배달 비용 협의", half))      # 두 자리가 비슷하게 조금씩만 맞으면 붙이지 않는다
        self.assertEqual(at("- 노란 국화 화분 받침대 색깔과 배달 비용 협의", half[1:]), 500)       # 한 곳뿐이면 붙인다

    def test_starts_where_the_talk_starts(self):
        units = UNITS[:5] + [(100.0, "천막 얘기인데요."), (104.0, "초록 천막은 구멍이 나서 못 써요."), (109.0, "그래서 하얀 천막을 두 채 빌리기로 했습니다.")] + [(200 + i, x) for i, x in UNITS[6:]]
        self.assertIn(at("- 초록 천막에 구멍이 나 하얀 천막 두 채를 빌리기로 함", units), (104.0, 109.0))

    def test_nothing_to_compare(self):
        for text, units in (("", UNITS), (None, UNITS), ("- 화분 주문", []), ("\n\n", UNITS), ("- 화분 주문", [(0.0, "")]), ("- 화분", [(0.0, "화분")])):
            self.assertEqual(s.cite_lines(text, units), (text or "", []))

    def test_two_minutes_or_less(self):
        self.assertEqual(at("- 노란 국화 화분 마흔 개 주문", UNITS[:4]), 20)


class Shapes(unittest.TestCase):
    def test_headings_lists_tables_and_paragraphs(self):
        text = "\n".join([
            "# 회의록", "- 회의명: 화분 축제", "- 일시: 다음 주 수요일 세 시", "- 참석자: 민서, 옆 교회 마당", "", "## 입구에 놓을 노란 국화 화분 주문", "**주차 자리가 모자라서 옆 교회 마당**",
            "1. 입구에 노란 국화 화분 마흔 개 주문", "- 비용", "    - 화분 한 개 4500원, 운반비 3만 원", "  * 옆 교회 마당을 빌려 주차 자리 마련", "",
            "| 구역 | 매출 |", "|---|---|", "| 2구역 | 480만 원 |", "| 없음 | - |", "", "비가 오면 뒤뜰 천막으로 옮기기로 했다.", "```", "- 없음"])
        out, cites = s.cite_lines(text, UNITS)
        self.assertEqual(out, text)
        self.assertEqual(cites, [["1. 입구에 노란 국화 화분 마흔 개 주문", 20.0], ["- 화분 한 개 4500원, 운반비 3만 원", 40.0], ["* 옆 교회 마당을 빌려 주차 자리 마련", 240.0],
                                 ["| 2구역 | 480만 원 |", 140.0], ["비가 오면 뒤뜰 천막으로 옮기기로 했다.", 100.0]])

    def test_task_rows(self):
        text = "담당자 | 할 일 | 기한\n민서 | 포스터 다시 그리기 | 금요일\n미정 | 옆 교회 마당 빌리기 | -\n참석자 2 | 회계 장부 옮겨 적기 | - | 장부 이야기"
        out, cites = s.cite_lines(text, UNITS, "tasks")
        self.assertEqual((out, cites), (text, [["민서 | 포스터 다시 그리기 | 금요일", 80.0], ["미정 | 옆 교회 마당 빌리기 | -", 240.0]]))

    def test_long_paragraphs_are_left_alone(self):
        self.assertEqual(s.cite_lines("- " + " ".join(TALK * 3), UNITS)[1], [])

    def test_languages(self):
        en = [(i * 30.0, x) for i, x in enumerate((
            "Okay let us start with the garden report.", "We ordered forty yellow chrysanthemums for the entrance.", "Each pot costs 4500 won and delivery is extra.", "Mina will redraw the poster by Friday.",
            "If it rains we move everything to the tent in the backyard.", "The church next door lends us their parking lot.", "Good, see you next week.", "Bye everyone."))]
        text = "- Poster to be redrawn by Mina before Friday\n- Move to the backyard tent if it rains\n- Hire a whale watching guide"
        self.assertEqual(s.cite_lines(text, en)[1], [["- Poster to be redrawn by Mina before Friday", 90.0], ["- Move to the backyard tent if it rains", 120.0]])
        ja = [(i * 30.0, x) for i, x in enumerate(("それでは始めます。", "入口に黄色い菊の鉢を四十個注文します。", "雨が降ったら裏庭のテントに移します。", "ポスターは金曜日までに描き直します。", "駐車場は隣の教会に借ります。", "来週の水曜日にまた会いましょう。"))]
        self.assertEqual(s.cite_lines("- 雨の場合は裏庭のテントに移動\n- 隣の教会から駐車場を借りる", ja)[1], [["- 雨の場合は裏庭のテントに移動", 60.0], ["- 隣の教会から駐車場を借りる", 120.0]])
        for other in ("- The poster will be redrawn by Friday [00:20]\n- We rent the churchyard 4500", "- ポスターは金曜日までに描き直す [00:20]\n- 隣の教会の庭を借りる 4500"):
            self.assertEqual(s.cite_lines(other, UNITS), (other, []))       # 다른 언어로 쓴 글: 견줄 수 없으니 AI가 적은 시각을 그대로 둔다
        both = [(i * 30.0, x) for i, x in enumerate(["QR 코드와 CRM 비용은 4500원, 3200원입니다.", "PDF 문서와 KPI 숫자는 7700, 1500 이고요."] + CHAT)]
        other = "- QR and CRM cost 4500 and 3200\n- KPI in the PDF: 7700 and 1500\n- They move everything to the churchyard [10:00]"
        self.assertEqual(s.cite_lines(other, both), (other, []))            # 숫자와 영문 이름이 겹쳐도, 다른 언어의 글에서 AI가 적은 시각을 떼지 않는다
        self.assertEqual([s.cite_letters(x) for x in ("화분을 옮겨요 그리고 물도 줘요", "We move the pots", "ポスターを描き直します", "重新发送报价单并且预订会议室", "Привет, как дела у вас", "1234")], ["ko", "la", "ja", "zh", 4, ""])


class FromAi(unittest.TestCase):
    """AI가 적은 시각."""
    LONG = UNITS + [(400.0 + i * 20, x) for i, x in enumerate(CHAT)]
    INDEX = s.CiteIndex(LONG)
    GOOD = "- 민서가 금요일까지 포스터를 다시 그림 [01:15]\n- 비가 오면 뒤뜰 천막으로 이동 [01:40]\n"

    def run_(self, line, kind="summary"):
        """그 줄이 어떻게 되었나. 시각이 적힌 줄은 글 옆의 목록에 들어가지 않는다 (들어간 것은 나중에 사라질 수 있다)."""
        good = self.GOOD if kind == "summary" else "민서 | 포스터 다시 그리기 | 금요일 | [01:20]\n미정 | 비가 오면 뒤뜰 천막으로 옮기기 | - | [01:40]\n"
        out, cites = s.cite_lines(good + line, self.LONG, kind)
        self.assertTrue(out.startswith(good), out)
        self.assertEqual(cites, [])
        return out[len(good):]

    def shares(self, line, t):
        """(가장 나은 자리에 있는 몫, 적힌 시각 t 의 언저리에 있는 몫)"""
        body = self.INDEX.read(s.cite_body(line))
        return (self.INDEX.find(body) or (0, 0.0))[1], self.INDEX.near(body, t)

    def test_right_ones_stay_as_written(self):
        for line in ("- 옆 교회 마당을 주차 자리로 빌림 [04:00]", "- 주차 문제는 이웃 교회 도움으로 풀기로 함 [03:20]"):        # 문단 첫머리의 시각, 많이 바꿔 쓴 말
            self.assertEqual(self.run_(line), line)

    def test_moved_when_the_other_place_is_very_strong(self):
        for line, want in (("- 옆 교회 마당을 주차 자리로 빌림 [10:00]", "- 옆 교회 마당을 주차 자리로 빌림 [04:00]"), ("- [10:00] 옆 교회 마당을 주차 자리로 빌림.", "- [04:00] 옆 교회 마당을 주차 자리로 빌림."),
                           ("  - 옆 교회 마당을  주차 자리로 빌림 ( [10:00] ) .", "  - 옆 교회 마당을  주차 자리로 빌림 ( [04:00] ) ."),       # 시각 말고는 한 글자도 건드리지 않는다
                           ("| 옆 교회 마당 | 주차 자리로 빌림 | [10:00] |", "| 옆 교회 마당 | 주차 자리로 빌림 | [04:00] |"),
                           ("- 당번이 하루 두 번(아침, 저녁) 물 주기 [10:00]", "- 당번이 하루 두 번(아침, 저녁) 물 주기 [03:40]")):        # 0.73: 문턱 바로 위
            self.assertEqual(self.run_(line), want)
            self.assertGreaterEqual(self.shares(line, 600)[0], s.CITE_SURE)
            self.assertLess(self.shares(line, 600)[1], s.CITE_KEEP)

    def test_left_alone_when_another_place_is_only_better(self):
        for line in ("- 주차 공간 부족으로 옆 교회 마당 대여 추진 [10:00]", "- 우천 시 뒤뜰 천막으로 장소 이동 [10:00]"):      # 0.55 와 0.67: 시각이 없는 줄이라면 붙일 자리지만, 적힌 것을 고칠 만큼은 아니다
            best, here = self.shares(line, 600)
            self.assertTrue(s.CITE_FLOOR <= best < s.CITE_SURE and here == 0, (best, here))
            self.assertEqual(self.run_(line), line)
            self.assertIsNotNone(at(line[:-8], self.LONG))
        line = "- 2구역 매출 480만 원 [00:20]"           # 아주 나은 자리(02:20)가 있지만 적힌 자리에도 줄의 말이 조금은 있다
        best, here = self.shares(line, 20)
        self.assertTrue(best >= s.CITE_SURE and s.CITE_KEEP <= here < best / 2, (best, here))
        self.assertEqual(self.run_(line), line)
        self.assertEqual(self.run_(line.replace("00:20", "10:00")), line.replace("00:20", "02:20"))

    def test_never_removed_for_lack_of_matching_words(self):
        for line in ("  - 고래 관찰 투어의 출항 시각을 앞당김 [10:00]", "- 피아노 조율사가 방문 ([10:00]).", "- [10:00] 드론 촬영 허가 신청서를 군부대에 제출"):
            self.assertEqual(self.shares(line, 600), (0, 0))
            self.assertEqual(self.run_(line), line)
        line = "- 우천 대비 장소로 천막 활용, 행사 연기는 고려하지 않음 [01:30]"         # 말을 바꿔 쓴 줄: 언저리에 비슷한 말이 조금 있거나, 하나도 없거나
        best, here = self.shares(line, 90)
        self.assertTrue(best == 0 < here < s.CITE_KEEP, (best, here))
        self.assertEqual(self.run_(line), line)
        self.assertEqual(self.run_(line.replace("01:30", "08:00")), line.replace("01:30", "08:00"))

    def test_nothing_but_the_time_ever_changes(self):
        """어떤 줄에 어떤 시각이 적혀 있어도: 시각의 수도 나머지 글자도 그대로이고, 적힌 시각이 둘 이상인 줄은 시각까지 그대로다."""
        rnd = random.Random(3)
        units, truth = meeting(list(FACTS), 5, 2, 0.03)
        shapes = ("- %s %s", "  * %s  %s.", "%s (%s)", "- %s %s %s", "| %s | %s |", "- **%s** %s %s %s")
        said = list(truth) + ELSEWHERE + VAGUE + [x for x, _head in REWORDED]
        moved = 0
        for kind, forms in (("summary", shapes), ("minutes", shapes), ("tasks", ("민서 | %s | 금요일 | %s", "%s | 할 일 | - | 까닭 %s", "| 미정 | %s | - | %s %s |"))):
            lines = []
            for x in rnd.sample(said, len(said)):
                form = rnd.choice(forms)
                lines.append(form % ((x,) + tuple("[%s]" % s.fmt_stamp(rnd.random() * units[-1][0]) for _ in range(form.count("%s") - 1))))
            out, cites = s.cite_lines("\n".join(lines), units, kind)
            self.assertEqual((len(out.split("\n")), cites), (len(lines), []))
            for was, now in zip(lines, out.split("\n")):
                self.assertEqual(s.TIME_STAMP_RE.sub("[]", now), s.TIME_STAMP_RE.sub("[]", was))
                if len(s.TIME_STAMP_RE.findall(was)) > 1:
                    self.assertEqual(now, was)
                moved += now != was
        self.assertGreater(moved, 10)

    def test_several_in_one_line(self):
        for line in ("- 옆 교회 마당을 주차 자리로 빌림 [04:00] [10:00]", "- 옆 교회 마당을 주차 자리로 빌림 [09:00] [10:00]"):       # 여러 자리의 말을 모은 줄: 어느 것도 떼거나 합치지 않는다
            self.assertEqual(self.run_(line), line)

    def test_task_rows_keep_their_shape(self):
        text = "민서 | 포스터 다시 그리기 | 금요일 | [01:20]\n미정 | 고래 관찰 배 빌리기 | - | [10:00]\n미정 | 옆 교회 마당 빌리기 | - | [10:00]"
        self.assertEqual(s.cite_lines(text, self.LONG, "tasks")[0], "민서 | 포스터 다시 그리기 | 금요일 | [01:20]\n미정 | 고래 관찰 배 빌리기 | - | [10:00]\n미정 | 옆 교회 마당 빌리기 | - | [04:00]")
        self.assertEqual(self.run_("미정 | 회계 장부 옮겨 적기 | - | 장부 이야기 [10:00]", "tasks"), "미정 | 회계 장부 옮겨 적기 | - | 장부 이야기 [10:00]")

    def test_not_touched_when_it_cannot_be_judged(self):
        other = "- 고래 관찰 투어의 출항 시각을 앞당김 [02:00]\n- 선박 엔진 정비 주기를 단축 [10:00]"
        self.assertEqual(s.cite_lines(other, self.LONG), (other, []))                 # 한 줄도 찾아지지 않는 글
        near = "- 노란 국화 화분 마흔 개 주문 [01:20]\n- 화분 값은 4500원, 운반비 3만 원 [00:00]"
        self.assertEqual(s.cite_lines(near, UNITS[:6]), (near, []))                    # 짧은 녹음: 어디를 가리켜도 가깝다
        strong = "- 입구에 놓을 노란 국화 화분 마흔 개 주문 [01:55]\n- 화분 값은 4500원, 운반비 3만 원 [00:40]"      # 아주 나은 자리가 있어도
        self.assertEqual(s.cite_lines(strong, UNITS[:6]), (strong, []))
        self.assertEqual(s.cite_lines(strong, UNITS)[0], strong.replace("01:55", "00:20"))
        few = "- 옆 교회 마당을 주차 자리로 빌림 [10:00]\n" + "\n".join("- %s [05:00]" % x for x in ELSEWHERE[:6])          # 한 줄만 찾아지는 글
        self.assertEqual(s.cite_lines(few, self.LONG), (few, []))
        short = self.GOOD + "- 결정 [10:00]\n- 없음 [10:00]"
        self.assertEqual(s.cite_lines(short, self.LONG)[0], short)                      # 견줄 말이 거의 없는 줄
        self.assertEqual(s.cite_lines(self.GOOD + "- 고래 관찰 배 예약 확인하기 [p.3]", self.LONG)[0], self.GOOD + "- 고래 관찰 배 예약 확인하기 [p.3]")


def meeting(topics, seed, echo=0, noise=0.0):
    """주제마다의 말을 군말과 섞은 회의. echo: 그 말의 낱말 두엇이 든 다른 말을 여기저기 몇 번씩. noise: 글자마다 잘못 들을 확률.
    돌려주는 것: ([(초, 말)], {요약의 줄: (그 말의 시작, 끝)})."""
    rnd, units, truth, now = random.Random(seed), [], {}, 0.0
    shapes = ("그 %s %s 얘기는 아까 했고요.", "%s 쪽은 %s 때문에 고민이에요.", "아 맞다 %s 그리고 %s 그것도 봐야죠.", "%s 하고 %s 는 제가 한 번 더 볼게요.")
    facts = [(n, said.split(" / "), line) for n in topics for said, line in FACTS[n]]
    echoes = [rnd.choice(shapes) % tuple(rnd.sample([w.strip(".,") for w in " ".join(said).split() if len(w) > 1], 2)) for _n, said, _l in facts for _ in range(echo)]
    rnd.shuffle(echoes)

    def say(text):
        nonlocal now
        units.append((round(now, 2), "".join(rnd.choice("가나다라마바사아자차카타파하고노도로모보소오조초") if "가" <= c <= "힣" and rnd.random() < noise else c for c in text)))
        now += max(1.5, len(text) / 7.0) + rnd.random()
    for n, said, line in facts:
        for _ in range(rnd.randint(2, 6)):
            r = rnd.random()
            say(rnd.choice(CHAT) if r < 0.45 else rnd.choice(AROUND[n]) if r < 0.75 or not echoes else echoes.pop())
        start = now
        for x in said:
            say(x)
        truth[line] = (start, now)
    while echoes:
        say(echoes.pop())
        say(rnd.choice(CHAT))
    return units, truth


class Precision(unittest.TestCase):
    """지어낸 회의로 잰 수. 규칙의 문턱(CITE_*)은 앞의 네 주제로 골랐다. 요약의 줄도 사람이 지어낸 것이라, 진짜 AI 의 요약에서는 이보다 못할 수 있다."""

    def measure(self, topics, echo, noise, seeds=range(1, 7)):
        right, wrong, none, false, others, far, vague = 0, 0, 0, 0, 0, [], 0
        for seed in seeds:
            units, truth = meeting(topics, seed, echo, noise)
            extra = ELSEWHERE + [line for n in FACTS if n not in topics for _s, line in FACTS[n]]
            text = "## 요약\n" + "\n".join("- " + x for x in random.Random(seed).sample(list(truth) + extra, len(truth) + len(extra)))
            got = dict(map(tuple, s.cite_lines(text, units)[1]))
            others += len(extra)
            vague += len(s.cite_lines("\n".join(VAGUE), units)[1])
            false += sum("- " + x in got for x in extra)
            for line, (a, b) in truth.items():
                t = got.get("- " + line)
                ok = t is not None and a - 5 <= t <= b
                right, wrong, none = right + ok, wrong + (t is not None and not ok), none + (t is None)
                if t is not None and not ok:
                    far.append(abs(t - a))
        n = float(right + wrong + none)
        return {"units": len(units), "lines": int(n), "right": right / n, "wrong": wrong / n, "none": none / n, "others": others, "false": false / float(others), "vague": vague / float(len(VAGUE) * len(seeds)), "far30": sum(x > 30 for x in far) / n}

    def test_most_lines_land_on_the_place_and_unrelated_ones_nowhere(self):
        names = list(FACTS)
        for label, topics in (("앞의 네 주제", names[:4]), ("뒤의 네 주제", names[4:]), ("여덟 주제 모두", names)):
            for how, echo, noise, least in (("또렷한 글", 0, 0.0, 0.8), ("낱말이 되풀이되는 글", 2, 0.0, 0.75), ("되풀이되고 글자 6%가 틀린 글", 3, 0.06, 0.65)):
                m = self.measure(topics, echo, noise)
                NUMBERS.append("%s, %s (조각 %d): 맞은 자리 %.1f%%, 틀린 자리 %.1f%% (30초 넘게 %.1f%%), 안 붙음 %.1f%% / 없는 말 %d줄에 붙은 것 %.1f%% / 흐릿한 줄에 붙은 것 %.0f%%" % (
                    label, how, m["units"], m["right"] * 100, m["wrong"] * 100, m["far30"] * 100, m["none"] * 100, m["others"], m["false"] * 100, m["vague"] * 100))
                self.assertGreaterEqual(m["right"], least, NUMBERS[-1])
                self.assertLessEqual(m["wrong"], 0.05, NUMBERS[-1])
                self.assertLessEqual(m["far30"], 0.03, NUMBERS[-1])
                self.assertLessEqual(m["false"], 0.03, NUMBERS[-1])

    def test_marks_the_ai_wrote(self):
        """AI가 맞게 적은 시각(문단 첫머리: 말보다 0~40초 앞)은 모두 남는다. 아무 데나 적은 시각은 셋에 하나쯤만 제자리로 옮겨지고 나머지는 적힌 대로 남는다:
        맞는 시각을 잃지 않으려고 치르는 값이다. 떼이는 것은 없고, 옮긴 것은 거의 언제나 맞다."""
        kept = moved = astray = dropped = good = left = bad = 0
        for seed in range(1, 7):
            units, truth = meeting(list(FACTS), seed, 2, 0.03)
            rnd, lines = random.Random(seed), []
            for i, (line, (a, _b)) in enumerate(truth.items()):
                t = max(0, a - rnd.random() * 40) if i % 2 else (a + 300 + rnd.random() * (units[-1][0] - 600)) % units[-1][0]
                lines.append((line, a, i % 2, "[%s]" % s.fmt_stamp(t)))
            out = s.cite_lines("\n".join("- %s %s" % (x[0], x[3]) for x in lines), units)[0].split("\n")
            for (line, a, right, mark), now in zip(lines, out):
                if right:
                    good, kept, dropped = good + 1, kept + now.endswith(mark), dropped + (s.stamp_seconds(now) is None)
                else:
                    bad += 1
                    t = s.stamp_seconds(now)
                    near = t is not None and abs(t - a) <= 30
                    left, dropped, moved, astray = left + now.endswith(mark), dropped + (t is None), moved + (near and not now.endswith(mark)), astray + (not near and not now.endswith(mark))
        NUMBERS.append("AI가 적은 시각: 맞는 것 %d개 가운데 그대로 %.1f%% / 엉뚱한 것 %d개 가운데 제자리로 %.1f%%, 다른 엉뚱한 자리로 %.1f%%, 그대로 남음 %.1f%% / 뗀 것 %d개" % (
            good, 100.0 * kept / good, bad, 100.0 * moved / bad, 100.0 * astray / bad, 100.0 * left / bad, dropped))
        self.assertEqual(dropped, 0)
        self.assertGreaterEqual(kept / good, 0.99)
        self.assertGreaterEqual(moved / bad, 0.25)
        self.assertLessEqual(astray / bad, 0.01)

    def test_reworded_lines(self):
        """말을 거의 모두 바꿔 쓴 줄: 글자를 견주어서는 거의 찾지 못한다. 틀린 자리에 붙이지는 않고, AI가 적은 시각은 맞았는지 틀렸는지 알 수 없으니 모두 남는다."""
        found = wrong = kept = stray = n = m = 0
        for seed in range(1, 7):
            units, truth = meeting(list(FACTS), seed, 2, 0.03)
            index, rnd = s.CiteIndex(units), random.Random(seed)
            for line, head in REWORDED:
                a, b = next(v for k, v in truth.items() if k.startswith(head))
                body = index.read(s.cite_body("- " + line))
                spot, n = index.find(body), n + 1
                found, wrong = found + (spot is not None and a - 5 <= spot[0] <= b), wrong + (spot is not None and not a - 5 <= spot[0] <= b)
                kept += index.holds(body, max(0, a - rnd.random() * 40), spot)
                for t in (x for x in [rnd.random() * units[-1][0] for _ in range(4)] if not a - 130 < x < b + 30):
                    m, stray = m + 1, stray + index.holds(body, t, spot)
        NUMBERS.append("말을 거의 모두 바꿔 쓴 줄 %d개: 맞은 자리 %.1f%%, 틀린 자리 %.1f%% / AI가 맞게 적은 시각은 %.1f%%, 엉뚱하게 적은 시각은 %.1f%% 남음" % (
            n, 100.0 * found / n, 100.0 * wrong / n, 100.0 * kept / n, 100.0 * stray / m))
        self.assertLessEqual(wrong / n, 0.05)
        self.assertEqual(kept, n)
        self.assertEqual(stray, m)

    def test_time(self):
        rnd = random.Random(1)
        words = [w for n in FACTS for said, _l in FACTS[n] for w in said.split()] + ["".join(rnd.choice("가나다라마바사아자차카타파하고노도로모보소") for _ in range(rnd.randint(2, 4))) for _ in range(3000)]
        units, now = [], 0.0
        while now < 3 * 3600:
            units.append((now, " ".join(rnd.choice(words) for _ in range(rnd.randint(4, 12)))))
            now += len(units[-1][1]) / 6.5
        text = "\n".join("- " + " ".join(rnd.choice(units)[1].split()[:8]) for _ in range(150))
        t0 = time.time()
        got = s.cite_lines(text, units)[1]
        usual = time.time() - t0
        self.assertGreater(len(got), 100)
        few = words[-300:]          # 낱말마다 이백 곳쯤 나와서 견줄 곳이 가장 많다
        worst = [(i * 2.0, " ".join(rnd.choice(few) for _ in range(12))) for i in range(5400)]
        text = "\n".join("- " + " ".join(rnd.choice(few) for _ in range(75)) for _ in range(3000))
        index = s.CiteIndex(worst)
        self.assertLessEqual(max(sum(len(p) for _w, p, _k in index.read(x)[0]) for x in text.split("\n")[:50]), s.CITE_POSTS)       # 줄마다 하는 일에 끝이 있다
        self.assertGreater(sum(len(index.post[w]) for w in s.cite_words(text.split("\n")[0])), 3 * s.CITE_POSTS)
        t0 = time.time()
        s.cite_lines(text, worst)
        slow = time.time() - t0
        NUMBERS.append("걸린 시간: 세 시간 회의(조각 %d)와 150줄 %.2f초, 같은 말만 되풀이한 세 시간(조각 %d)과 긴 줄 3000개 %.2f초" % (len(units), usual, len(worst), slow))
        self.assertLess(usual, 5)       # 여기서 재는 것보다 넉넉히: 느린 PC 에서 시험이 흔들리지 않게
        self.assertLess(slow, 15)


# ---------------------------------------------------------------- 기록 안에서


def record(**kw):
    """줄(문단)마다 조각 하나인 기록. TALK 뒤에 군말을 붙여 13분쯤으로."""
    segs = [{"start": t, "end": t + 15.0, "text": x} for t, x in UNITS + [(400.0 + i * 20, x) for i, x in enumerate(CHAT)]]
    return dict({"id": RID, "title": "화분 축제", "title_by": "user", "filename": "가.m4a", "created": 1798000000, "date": "2027-01-01", "people": "", "duration": 880, "memo": "", "docs": {}, "folder": "",
                 "star": False, "audio": "", "segments": segs, "script": s.to_text(segs, timestamps=True)}, **kw)


SUMMARY = "## 한눈에 보기\n- 입구에 노란 국화 화분 마흔 개를 주문하기로 함\n- 고래 관찰 배를 빌리기로 함\n\n## 준비\n- 민서가 금요일까지 포스터를 다시 그림 [01:20]\n- 주차 자리가 모자라 옆 교회 마당을 빌림 [10:00]"
FIXED = SUMMARY.replace("[10:00]", "[04:00]")
TASKS = "민서 | 포스터 다시 그리기 | 금요일\n미정 | 옆 교회 마당 빌리기 | - | [04:00]"


def made(rec=None):
    """AI가 글을 막 만든 기록."""
    rec = rec or record()
    for kind, text in (("summary", SUMMARY), ("tasks", TASKS)):
        rec["docs"][kind] = s.cite_doc(rec, kind, {"text": text, "made": 5.0, "model": "m", "lang": "ko"})
    return rec


L1, L3, L4 = "- 입구에 노란 국화 화분 마흔 개를 주문하기로 함", "- 민서가 금요일까지 포스터를 다시 그림 [01:20]", "- 주차 자리가 모자라 옆 교회 마당을 빌림 [04:00]"
T1 = "민서 | 포스터 다시 그리기 | 금요일"


class Record(unittest.TestCase):
    def setUp(self):
        self.rec = made()

    def view(self, kind="summary"):
        """화면에 가는 것: (더 보일 시각, 그 밖에 덧붙은 칸). 글에 적힌 시각을 건드리라는 것은 아무것도 가지 않는다."""
        d = s.record_view(copy.deepcopy(self.rec))["docs"][kind]
        self.assertEqual(d["text"], self.rec["docs"][kind]["text"])
        return d.get("cites", []), sorted(set(d) - {"text", "made", "model", "lang", "src", "stale", "cites"})

    def shown(self, line):
        """그 줄이, 적힌 시각까지 그대로, 시각이 붙어 나가는 파일마다 있는가."""
        words, stamp = line[2:].rsplit(" ", 1)
        with zipfile.ZipFile(io.BytesIO(s.record_docx(self.rec, "summary")[0])) as z:
            docx = re.sub(r"<[^>]+>", "", z.read("word/document.xml").decode("utf-8"))
        return line + "\n" in s.record_markdown(self.rec, ("summary",)) + "\n" and '%s <span class="t">%s</span>' % (words, stamp) in s.share_html(self.rec, ("summary",)) and "%s %s" % (words, stamp) in docx

    def script(self, old, new):
        was = self.rec["script"]
        self.assertIn(old, was)
        self.rec["script"] = was.replace(old, new)
        s.keep_up(self.rec, was, True)

    def test_stored_beside_the_text(self):
        d = self.rec["docs"]["summary"]
        self.assertEqual(d["text"], FIXED)
        self.assertEqual(d["cites"], [[s.text_sig(L1), 20.0]])       # 글에 시각이 적힌 줄(옮긴 것도)은 넣지 않는다: 글에 적힌 대로 보인다
        self.assertEqual(self.view(), ([[L1, 20.0]], []))
        self.assertEqual(self.view("tasks"), ([[T1, 80.0]], []))
        v = s.record_view(self.rec)["docs"]["summary"]
        self.assertEqual(sorted(v), ["cites", "lang", "made", "model", "text"])

    def test_old_records_are_the_same_as_before(self):
        docs = {"summary": {"text": SUMMARY, "made": 5.0}, "minutes": {"text": "- 화분 주문 [59:59]"}}
        rec = record(docs=copy.deepcopy(docs))
        self.assertEqual(s.record_view(rec)["docs"], dict(docs, tasks={"text": ""}))
        for f in (s.record_markdown, s.share_html):
            self.assertNotIn("[00:20]", f(rec).split("받아쓴 글")[0].split('id="script"')[0])
        self.assertEqual(rec["docs"], docs)

    def test_hand_edits(self):
        d = self.rec["docs"]["summary"]
        d["text"] = FIXED.replace("마흔 개를", "쉰 개를")
        self.assertEqual(self.view(), ([], []))                        # 고친 줄: 틀린 자리가 남지 않는다
        d["text"] = "- 새로 적은 줄: 주차는 옆 교회 마당\n" + FIXED + "\n\n" + L1 + "\n  " + L1
        self.assertEqual(self.view(), ([[L1, 20.0]], []))               # 그대로인 줄은 자리를 옮겨도 남고, 사람이 적은 줄에는 붙이지 않는다
        d["text"] = FIXED
        self.assertEqual(self.view(), ([[L1, 20.0]], []))

    def test_script_edited(self):
        self.script("마흔 개 주문하겠습니다", "마흔 개쯤 주문하겠습니다")
        self.assertEqual(self.view(), ([[L1, 20.0]], []))
        self.script("입구에 놓을 화분은 노란 국화로 마흔 개쯤 주문하겠습니다.", "뺀 말입니다.")
        self.assertEqual(self.view(), ([], []))
        self.script("주차 자리가 모자라서 옆 교회 마당을 빌리려고요.", "뺀 말입니다.")
        self.script("포스터는 민서 씨가 금요일까지 다시 그려 주기로 했어요.", "뺀 말입니다.")
        self.assertEqual(self.view(), ([], []))
        self.assertEqual([self.shown(x) for x in (L3, L4)], [True, True])       # 글에 적힌 시각은, AI가 적은 것도 프로그램이 옮긴 것도, 그 자리에 그 말이 없어져도 적힌 대로 보인다
        self.assertEqual(self.rec["docs"]["summary"]["text"], FIXED)     # 글은 건드리지 않는다

    def test_entries_for_written_times_hide_nothing(self):
        """시각이 적힌 줄의 것이 cites 에 들어 있는 기록(다른 데서 온 파일)이어도, 그 줄에 시각을 더 붙이지도 적힌 것을 감추지도 않는다."""
        d = self.rec["docs"]["summary"]
        d["cites"] += [[s.text_sig(L3), 80.0], [s.text_sig(L4), 240.0]]
        self.assertEqual(self.view(), ([[L1, 20.0]], []))
        d["cites_src"] = "옛 글"
        self.assertEqual(self.view(), ([[L1, 20.0]], []))
        self.rec["script"] = "[00:00] 모두 다른 말로 바뀐 글입니다."
        self.assertEqual(self.view(), ([], []))
        self.assertEqual([self.shown(x) for x in (L3, L4)], [True, True])

    def test_whole_paragraph_deleted(self):
        self.rec["script"] = "\n\n".join(p for p in self.rec["script"].split("\n\n") if "노란 국화" not in p)
        s.keep_up(self.rec, record()["script"], True)
        self.assertEqual(self.view(), ([], []))

    def test_stamps_switched_off_and_names(self):
        self.rec["script"] = s.to_text(self.rec["segments"])
        self.assertEqual(self.view(), ([[L1, 20.0]], []))                # 시간 표시를 끈 글: 조각의 시각으로 본다
        self.rec["segments"] = [dict(x, spk=1) for x in self.rec["segments"]]
        self.rec["script"] = s.to_text(self.rec["segments"], timestamps=True)
        self.assertEqual(self.view(), ([[L1, 20.0]], []))

    def test_transcribed_again_and_back(self):
        new = [{"start": 3.0 + i * 20, "end": 18.0 + i * 20, "text": x} for i, x in enumerate(CHAT + ["주차 자리가 모자라서 옆 교회 마당을 빌리려고요."] + CHAT)]
        new = {"segments": new, "script": s.to_text(new, timestamps=True), "ver": "ab12", "duration": 980}
        s.swap_transcript(self.rec, copy.deepcopy(new))
        self.assertTrue(s.record_view(self.rec)["docs"]["summary"]["stale"])
        self.assertEqual(self.view(), ([], []))                          # 찾아 붙인 것은 사라지고
        self.assertEqual([self.shown(x) for x in (L3, L4)], [True, True])       # 글에 적힌 시각은 남는다
        s.swap_transcript(self.rec, self.rec["prev"])
        self.assertEqual(self.view(), ([[L1, 20.0]], []))                # 되돌리면 시각도 돌아온다
        same = [dict(x, start=x["start"] + 1.5) for x in record()["segments"]]
        s.swap_transcript(self.rec, {"segments": same, "script": s.to_text(same, timestamps=True), "ver": "cd34"})
        self.assertEqual(self.view(), ([[L1, 20.0]], []))                # 다시 받아썼지만 거의 같은 자리에 같은 말

    def test_translation(self):
        lines, items = s.trans_units("summary", FIXED)
        text = s.trans_fill(lines, items, {i: "Line %d" % i for i in range(len(items))})
        self.rec["trans"] = {"summary": {"lang": "en", "text": text, "made": 6.0, "src": s.trans_hash(FIXED)}, "tasks": {"lang": "en", "text": "Minseo | Redraw the poster | Friday\nTBD | Rent the yard | - | [04:00]", "src": s.trans_hash(TASKS)}}
        t = s.record_view(self.rec)["trans"]
        self.assertEqual((t["summary"]["cites"], t["tasks"]["cites"]), ([["- Line 1", 20.0]], [["Minseo | Redraw the poster | Friday", 80.0]]))
        self.assertEqual(sorted(t["summary"]), ["cites", "lang", "made", "model", "stale", "text"])
        was = self.rec["script"]
        self.script("주차 자리가 모자라서 옆 교회 마당을 빌리려고요.", "뺀 말입니다.")
        t = s.record_view(self.rec)["trans"]
        self.assertEqual((t["tasks"]["text"], sorted(t["tasks"])), ("Minseo | Redraw the poster | Friday\nTBD | Rent the yard | - | [04:00]", ["cites", "lang", "made", "model", "stale", "text"]))
        self.rec["script"] = was
        self.rec["trans"]["summary"]["text"] = "- 합쳐진 한 줄"
        self.assertNotIn("cites", s.record_view(self.rec)["trans"]["summary"])          # 줄이 맞지 않으면 옮기지 않는다
        self.rec["trans"]["summary"].update(text=text, src="옛 글")
        self.assertNotIn("cites", s.record_view(self.rec)["trans"]["summary"])          # 원문이 바뀐 번역본

    def test_exports(self):
        rec, plain = self.rec, record(docs={k: {"text": self.rec["docs"][k]["text"]} for k in ("summary", "tasks")})
        md, html = s.record_markdown(rec, ("summary", "tasks")), s.share_html(rec, ("summary", "tasks"))
        self.assertIn(L1 + " [00:20]\n- 고래 관찰 배를 빌리기로 함\n", md)
        self.assertIn("- [ ] 민서: 포스터 다시 그리기 (금요일) [01:20]\n- [ ] 미정: 옆 교회 마당 빌리기 [04:00]\n", md)
        self.assertEqual(s.record_markdown(plain, ("summary", "tasks")), md.replace(" [00:20]", "").replace("(금요일) [01:20]", "(금요일)"))
        self.assertIn(L1[2:] + ' <span class="t">[00:20]</span></li>', html)
        self.assertIn('<span class="why"><span class="t">[01:20]</span></span>', html)

        def docx(r, kind, trans=False):
            with zipfile.ZipFile(io.BytesIO(s.record_docx(r, kind, trans)[0])) as z:
                return re.sub(r"<[^>]+>", "", z.read("word/document.xml").decode("utf-8"))
        self.assertIn(L1[2:] + " [00:20]", docx(rec, "summary"))
        self.assertIn("포스터 다시 그리기금요일[01:20]", docx(rec, "tasks"))
        self.assertNotIn("[00:20]", docx(plain, "summary"))
        rec["trans"] = {"tasks": {"lang": "en", "text": "Minseo | Redraw the poster | Friday\nTBD | Rent the yard | - | [04:00]", "src": s.trans_hash(TASKS)}}
        self.assertIn("Redraw the posterFriday[01:20]", docx(rec, "tasks", True))
        s.save_record(copy.deepcopy(rec))
        s.save_record(dict(copy.deepcopy(plain), id=RID[:-1] + "b", trans=rec["trans"]))
        with zipfile.ZipFile(io.BytesIO(s.records_zip([RID, RID[:-1] + "b"]))) as z:         # .txt 는 저장된 글 그대로
            self.assertEqual(len({z.read(n) for n in z.namelist() if n.endswith("_요약.txt")}), 1)
        self.assertEqual(s.rewrite_source(rec["docs"]["summary"]["text"]), s.rewrite_source(plain["docs"]["summary"]["text"]))

    def test_export_after_the_place_is_gone(self):
        self.script("주차 자리가 모자라서 옆 교회 마당을 빌리려고요.", "뺀 말입니다.")
        self.script("입구에 놓을 화분은 노란 국화로 마흔 개 주문하겠습니다.", "뺀 말입니다.")
        md = s.record_markdown(self.rec, ("summary", "tasks"))
        self.assertIn(L1 + "\n", md)                                     # 찾아 붙인 시각은 빠지고
        self.assertIn(L4 + "\n", md)                                     # 글에 적힌 시각은 남는다
        self.assertIn("- [ ] 미정: 옆 교회 마당 빌리기 [04:00]", md)
        self.assertTrue(self.shown(L4))

    def test_marks_put_into_every_kind_of_line(self):
        for line, kind, want in (("- 줄", "summary", "- 줄 [12:40]"), ("  * 줄  ", "", "  * 줄 [12:40]"), ("| 가 | 나 |", "summary", "| 가 | 나 [12:40] |"), ("가 | 나", "tasks", "가 | 나 | - | [12:40]"),
                                 ("가 | 나 | 금요일", "tasks", "가 | 나 | 금요일 | [12:40]"), ("가 | 나 | - | -", "tasks", "가 | 나 | - | [12:40]"), ("가 | 나 | - | 까닭", "tasks", "가 | 나 | - | 까닭 [12:40]"),
                                 ("가 | 나", "summary", "가 | 나 [12:40]")):
            self.assertEqual(s.cited(line, [[line.strip(), 760.4]], kind), want)
        self.assertEqual(s.cited("- 줄  [12:40] \n- 둘\n- 셋", [["- 둘", 5.0]]), "- 줄  [12:40] \n- 둘 [00:05]\n- 셋")

    def test_record_file(self):
        rain = "- 비가 오면 뒤뜰 천막으로 옮기기로 함"
        d = self.rec["docs"]["summary"] = s.cite_doc(self.rec, "summary", {"text": SUMMARY + "\n" + rain, "made": 5.0})
        self.assertEqual([x[1] for x in d["cites"]], [20.0, 100.0])
        d["text"] = FIXED + "\n" + rain.replace("비가", "눈이")
        out = json.loads(json.dumps(s.record_file(self.rec), ensure_ascii=False))
        self.assertEqual([x[1] for x in out["record"]["docs"]["summary"]["cites"]], [20.0])       # 고쳐서 없앤 줄의 것은 나가지 않는다
        back = s.read_record_file(out)
        self.assertEqual(s.record_view(dict(back, id=RID))["docs"]["summary"]["cites"], [[L1, 20.0]])
        bad = [["c1.0000000g", 3], ["x", 3], [s.text_sig(L1), "3"], [s.text_sig(L1), float("nan")], [s.text_sig(L1)], "줄", None, [s.text_sig(L1), True]]
        out["record"]["docs"]["summary"].update(cites=bad, cites_src={"a": 1})
        self.assertNotIn("cites", s.read_record_file(out)["docs"]["summary"])
        out["record"]["docs"]["summary"].update(cites=[[s.text_sig(L1), 1e30]], cites_src={"a": 1})
        entry = s.read_record_file(out)["docs"]["summary"]
        self.assertEqual((entry["cites"], entry["cites_src"]), ([[s.text_sig(L1), s.REC_FILE_MAX_TIME]], ""))
        for v in (None, 3, "줄", {"a": 1}, [[1, 2]], [[s.text_sig(L1), None]]):
            self.rec["docs"]["summary"]["cites"] = v                     # 망가진 칸이 있어도 기록은 열린다
            self.assertEqual(self.view(), ([], []))

    def test_a_failure_does_not_stop_a_record(self):
        self.rec["docs"]["summary"]["cites_src"] = "옛 글"
        real, s.cite_index, real_log, s.log = s.cite_index, lambda *a: 1 / 0, s.log, lambda *a: None
        try:
            self.assertEqual(self.view(), ([], []))
        finally:
            s.cite_index, s.log = real, real_log

    def test_documents_are_not_touched(self):
        doc = {"id": RID, "title": "안내서", "source": "doc", "pages": 1, "script": "[p.1] 화분은 노란 국화로 마흔 개 주문합니다.", "segments": [{"page": 1, "text": "화분은 노란 국화로 마흔 개 주문합니다."}],
               "docs": {"summary": {"text": "- 노란 국화 화분 마흔 개 주문 [p.1]"}}}
        self.assertEqual(s.cite_doc(doc, "summary", doc["docs"]["summary"]), doc["docs"]["summary"])
        doc["docs"]["summary"]["cites"] = [[s.text_sig("- 노란 국화 화분 마흔 개 주문 [p.1]"), 3.0]]
        self.assertEqual(s.doc_cites(doc, "summary"), [])
        doc["docs"]["summary"] = {"text": "- 노란 국화 화분 마흔 개 주문", "cites": [[s.text_sig("- 노란 국화 화분 마흔 개 주문"), 3.0]]}
        self.assertEqual(s.doc_cites(doc, "summary"), [])

    def test_a_failure_does_not_lose_the_document(self):
        real, s.cite_lines, real_log, s.log = s.cite_lines, lambda *a: 1 / 0, s.log, lambda *a: None
        try:
            self.assertEqual(s.cite_doc(self.rec, "summary", {"text": SUMMARY}), {"text": SUMMARY})
        finally:
            s.cite_lines, s.log = real, real_log

    def test_units_follow_the_script(self):
        rec = {"id": RID, "segments": [{"start": 0.4, "end": 4, "text": "첫 문장."}, {"start": 4.2, "end": 8, "text": "둘째 문장."}, {"start": 60.7, "end": 66, "text": "셋째 문장."}],
               "script": "[00:00] 첫 문장. 둘째 문장.\n\n[01:00] 고친 셋째 문장. 덧붙인 말.\n\n꼬리말"}
        got = s.cite_units(rec)
        self.assertEqual([x[1] for x in got], ["첫 문장.", "둘째 문장.", "고친 셋째 문장.", "덧붙인 말.", "꼬리말"])
        self.assertEqual([x[0] for x in got[:3]], [0.4, 4.2, 60.0])
        self.assertTrue(60 < got[3][0] < 66)
        self.assertEqual(s.cite_units(dict(rec, script="")), [(0.4, "첫 문장."), (4.2, "둘째 문장."), (60.7, "셋째 문장.")])
        self.assertEqual(s.cite_units({"segments": [], "script": ""}), [])
        cut = dict(rec, script="[00:00] 첫 문장. 둘째 문장.\n\n[02:00] 넷째 문장.", segments=rec["segments"] + [{"start": 120.5, "end": 125, "text": "넷째 문장."}])
        self.assertEqual(s.cite_units(cut), [(0.4, "첫 문장."), (4.2, "둘째 문장."), (120.5, "넷째 문장.")])      # 사이의 문단을 지운 글


class Job(unittest.TestCase):
    """글 만들기(run_ai_job)를 지나서. AI 의 답만 바꿔 끼운다."""

    def setUp(self):
        self.real = {k: getattr(s, k) for k in ("ai_chat", "start_ollama", "model_present", "refresh_ai_status", "watch_ai_proc", "log", "AI_DIRECT_MAX")}
        s.start_ollama, s.model_present = lambda: True, lambda *a: True
        s.refresh_ai_status, s.watch_ai_proc, s.log = lambda *a, **k: {"models": ["m"]}, lambda job: None, lambda *a: None
        RECS.mkdir(parents=True, exist_ok=True)

    def tearDown(self):
        for k, v in self.real.items():
            setattr(s, k, v)

    def make(self, chat, kinds=("summary",), lang="ko", rec=None):
        s.save_record(rec or record())
        return self.again(chat, kinds, lang)

    def again(self, chat, kinds=("summary",), lang="ko"):
        s.ai_chat = chat
        job = s.AiJob(RID, list(kinds), "m", "meeting", lang)
        s.run_ai_job(job)
        self.assertEqual((job.status, job.error), ("done", ""))
        return s.load_record(RID)

    def test_short_recording_and_making_it_again(self):
        rec = self.make(lambda job, prompt, **kw: TASKS if "담당자 | 할 일 | 기한" in prompt else SUMMARY, ("summary", "tasks"))
        d = rec["docs"]["summary"]
        self.assertEqual((d["text"], [x[1] for x in d["cites"]], d["cites_src"]), (FIXED, [20.0], s.trans_hash(rec["script"])))
        self.assertEqual(s.record_view(rec)["docs"]["tasks"]["cites"], [[T1, 80.0]])
        rec = self.again(lambda job, prompt, **kw: "- 비가 오면 뒤뜰 천막으로 옮기기로 함")
        self.assertEqual(s.record_view(rec)["docs"]["summary"]["cites"], [["- 비가 오면 뒤뜰 천막으로 옮기기로 함", 100.0]])     # 새 글의 것만
        rec = self.again(lambda job, prompt, **kw: "- 드론 촬영 허가 신청서를 군부대에 제출")
        self.assertNotIn("cites", rec["docs"]["summary"])
        text = "- 입구에 노란 국화 화분 마흔 개 주문 [00:20]\n- 비가 오면 뒤뜰 천막으로 이동 [01:40]\n- 우천 대비 장소로 천막 활용 [08:00]\n- 드론 촬영 허가 신청서를 군부대에 제출 [10:00]"
        d = self.again(lambda job, prompt, **kw: text)["docs"]["summary"]
        self.assertEqual(d["text"], text)               # 맞는 말이 없는 시각도 저장한 글에 그대로 남는다
        self.assertNotIn("cites", d)

    def test_the_prompt_is_not_changed(self):
        asked = []
        self.make(lambda job, prompt, **kw: asked.append(prompt) or SUMMARY)
        want = s.prompt_doc("summary", s.load_record(RID), record()["script"].strip(), "받아쓴 글")
        self.assertEqual(asked, [want])

    def test_long_recording_in_pieces(self):
        """조각마다 메모를 뽑고 엮는 길: AI가 시각을 붙이지 않는 '한눈에 보기' 세 줄에도 자리가 붙는다."""
        s.AI_DIRECT_MAX = 300

        def chat(job, prompt, max_tokens=0, **kw):
            if max_tokens in (s.AI_NOTE_TOKENS, s.AI_FAST_NOTE_TOKENS):
                return "- 입구에 노란 국화 화분 마흔 개 주문 [00:20]\n- 옆 교회 마당을 주차 자리로 빌림 [04:00]\n- 포스터는 민서가 금요일까지 [01:20]"
            if max_tokens == s.AI_PART_TOKENS:
                return "## 준비\n- 입구에 노란 국화 화분 마흔 개 주문 [00:20]\n- 옆 교회 마당을 주차 자리로 빌림 [04:00]\n- 포스터는 민서가 금요일까지 다시 그림 [01:20]"
            if max_tokens == s.AI_LEAD_TOKENS:
                return "- 국화 화분 마흔 개를 주문해 입구에 놓는다.\n- 비가 오면 뒤뜰 천막으로 옮긴다.\n- 모두 즐겁게 준비한다."
            return "없음"
        rec = self.make(chat, ("summary", "minutes"))
        d = s.record_view(rec)["docs"]
        self.assertEqual(d["summary"]["cites"], [["- 국화 화분 마흔 개를 주문해 입구에 놓는다.", 20.0], ["- 비가 오면 뒤뜰 천막으로 옮긴다.", 100.0]])
        self.assertIn("- 옆 교회 마당을 주차 자리로 빌림 [04:00]", d["summary"]["text"])
        self.assertIn("- 입구에 노란 국화 화분 마흔 개 주문 [00:20]", d["minutes"]["text"])

    def test_other_language_is_left_alone(self):
        text = "- They ordered forty pots 4500 [10:00]\n- Minseo redraws the poster by Friday"
        d = self.make(lambda job, prompt, **kw: text, lang="en")["docs"]["summary"]
        self.assertEqual(d["text"], text)
        self.assertNotIn("cites", d)


class Http(unittest.TestCase):
    """진짜 서버를 지나서: 저장, 다시 받아쓰기가 끼어든 저장, 내보내기, 가져오기."""
    @classmethod
    def setUpClass(cls):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        cls.base = "http://127.0.0.1:%d" % port
        cls.proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                urllib.request.urlopen(cls.base + "/api/ping", timeout=5).read()
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.kill()
        cls.proc.wait()

    def setUp(self):
        RECS.mkdir(parents=True, exist_ok=True)
        (RECS / (RID + ".json")).write_text(json.dumps(made(), ensure_ascii=False), encoding="utf-8")

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=20) as r:
            return r.read()

    def rec(self, rid=RID):
        return json.loads(self.get("/api/record?id=" + rid).decode("utf-8"))

    def post(self, path, body=None, raw=None):
        with urllib.request.urlopen(urllib.request.Request(self.base + path, data=raw if raw is not None else json.dumps(body).encode("utf-8"), method="POST"), timeout=20) as r:
            return json.loads(r.read().decode("utf-8"))

    def test_save_and_reload(self):
        self.assertEqual(self.rec()["docs"]["summary"]["cites"], [[L1, 20.0]])
        r = self.post("/api/record/save?id=" + RID, {"docs": {"summary": FIXED.replace("고래 관찰 배", "나룻배")}})
        self.assertNotIn("cites", r)
        self.assertEqual(self.rec()["docs"]["summary"]["cites"], [[L1, 20.0]])
        self.post("/api/record/save?id=" + RID, {"docs": {"summary": FIXED.replace("노란 국화", "붉은 장미")}})
        self.assertNotIn("cites", self.rec()["docs"]["summary"])
        script = self.rec()["script"]
        self.post("/api/record/save?id=" + RID, {"docs": {"summary": FIXED}})
        r = self.post("/api/record/save?id=" + RID, {"script": script.replace("입구에 놓을 화분은 노란 국화로 마흔 개 주문하겠습니다.", "뺀 말입니다.")})
        self.assertEqual(r["cites"], {"summary": {}, "tasks": {"cites": [[T1, 80.0]]}})        # 화면이 다시 열지 않고도 알게
        self.assertNotIn("cites", self.rec()["docs"]["summary"])
        r = self.post("/api/record/save?id=" + RID, {"script": script.replace("옆 교회", "어느")})
        self.assertEqual(r["cites"], {"summary": {"cites": [[L1, 20.0]]}, "tasks": {"cites": [[T1, 80.0]]}})
        for path in ("export.md", "share.html"):
            self.assertIn("[04:00]", self.get("/api/record/%s?id=%s&parts=summary" % (path, RID)).decode("utf-8"))      # 그 자리에 그 말이 없어져도 적힌 시각은 남는다
        r = self.post("/api/record/save?id=" + RID, {"script": script})
        self.assertEqual(r["cites"]["summary"], {"cites": [[L1, 20.0]]})

    def test_files(self):
        self.assertIn("[00:20]", self.get("/api/record/export.md?id=" + RID + "&parts=summary").decode("utf-8"))
        self.assertIn("[00:20]", self.get("/api/record/share.html?id=" + RID + "&parts=summary").decode("utf-8"))
        r = self.post("/api/record/import", raw=self.get("/api/record/export?id=" + RID))
        self.assertEqual(self.rec(r["id"])["docs"]["summary"]["cites"], [[L1, 20.0]])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("\n".join(NUMBERS))
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
