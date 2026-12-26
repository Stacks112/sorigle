# -*- coding: utf-8 -*-
"""시험용 가짜 Ollama. 진짜 AI 대신 정해진 글을 조금씩 흘려보낸다."""
import hashlib
import json
import re
import sys
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELS = set(a for a in sys.argv[2:] if not a.startswith("--"))
SLOW = "--slow" in sys.argv
LOG = []


MARK = r"\[(?:(?:\d{1,2}:)?\d{1,2}:\d{2}|p\.\d{1,4})\]"    # 녹음의 시각 표시 또는 문서의 쪽 표시 [p.3]
TRANS_TAGS = {"English": "EN", "日本語": "JA", "简体中文": "ZH", "한국어": "KO"}


# 다른 언어로 쓰라는 부탁([쓰는 언어])에 하는 답. 작은 모델이 할 만한 실수(한국어로 남긴 소제목, 대소문자, 비슷한 말, 엉뚱한 시각)를 섞는다.
LANG_ASK = re.compile(r"\[쓰는 언어\]\n답은 모두 \S+\((English|日本語|中文)\)로 쓰세요")
LANG_ANSWERS = {
    "English": {
        "part": "## Quote and dates\n- They will resend the quote [00:12]\n- **Decision:** Send the quote by Friday [00:12]\n- Schedule: The next meeting is on Monday [9:59:59]\n- Jiho books the room [00:22]\n- unfinished line\n",
        "lead": "- The quote will be sent again.\n- The next meeting is on Monday.\n",
        "tasks": "Owner | Task | Due | Time\nMinji | Resend the quote | Friday | Resend the quote [00:10]\nTo be determined | Review the slides | None | -\nJiho | Book the room | - | he offered\nMinji | resend the quote | - | -\nMinji | Call the client | December 15 | -\n",
        "minutes": "# 회의록\n- Meeting: Test\n- 일시: 확인 필요\n- Attendees: [To be confirmed]\n\n## AGENDA\n1. Quote [00:00]\n\n## Discussion\nThey will resend the quote. [00:03]\n\n## 결정 사항\n- Send the quote by Friday [00:03]\n\n## Action items\n- Minji / Resend the quote / Friday [00:03]\n\n## Upcoming dates and other notes\n- 확인 필요\n",
        "summary": "## 한눈에 보기\nThey talked about the quote. [00:00]\n\n## Quote\n- Resend the quote [00:03]\n\n## decisions\n- 없음\n\n## Next steps\n- Minji: Resend the quote (due: Friday) [00:06]\n",
        "style": "Weekly results\n\n1. Agenda\n a. Quote [00:00]\n",
        "form": ("Here is the summary.", "%s details", "late line", "Extra", "Not in the form"),
        "mail": "Here is the draft:\n**Subject:** Quote meeting [00:03]\n\nHello,\n* We will resend the quote by Friday. [00:03]\n\nThank you.\n",
        "messenger": "Sure, here is a short message:\n**Decision:** We resend the quote by Friday. [00:03]\n- Jiho books the room\n",
    },
    "日本語": {
        "part": "## 見積もりと日程\n- 見積書を送り直す [00:12]\n- 決定：金曜日までに見積書を送る [00:12]\n- 次回の会議は月曜日 [9:59:59]\n- 会議室は佐藤さんが予約する [00:22]\n- 書きかけ\n",
        "lead": "- 見積書を送り直すことになった。\n- 次回の会議は月曜日。\n",
        "tasks": "担当者 | タスク | 期限 | 時刻\n田中 | 見積書を送り直す | 金曜日 | 見積書を送り直す [00:10]\n未定 | 資料を見直す | なし | -\n佐藤 | 会議室を予約する | - | 引き受けた\n田中 | 取引先に電話する | 12月15日 | -\n",
        "minutes": "# 議事録\n- 会議名: テスト\n- 日時: 要確認\n- 참석자: 田中\n\n## 議題\n1. 見積もり [00:00]\n\n## 논의 내용\n見積書を送り直す。[00:03]\n\n## 決定事項\n- 金曜日までに送る [00:03]\n\n## タスク\n- 田中 / 見積書 / 金曜日 [00:03]\n\n## 今後の予定とその他\n- 확인 필요\n",
        "summary": "## ひと目でわかる要点\n見積もりの話をした。[00:00]\n\n## 見積もり\n- 送り直す [00:03]\n\n## 결정된 것\n- 없음\n\n## 次にやること\n- 田中: 見積書を送る (期限: 金曜日) [00:06]\n",
        "style": "週次の結果\n\n1. 議題\n ア. 見積もり [00:00]\n",
        "form": ("まとめました。", "%sの内容", "遅い時刻の行", "おまけ", "型にない小見出し"),
        "mail": "以下は下書きです：\n件名：見積もりの会議 [00:03]\n\nこんにちは。\n* 金曜日までに見積書を送り直します。[00:03]\n",
        "messenger": "はい、短い文です。\n決定：金曜日までに見積書を送ります。[00:03]\n- 会議室は佐藤さん\n",
    },
    "中文": {
        "part": "## 报价和日程\n- 重新发送报价单 [00:12]\n- 决定：周五之前发送报价单 [00:12]\n- 下次会议是周一 [9:59:59]\n- 小李预订会议室 [00:22]\n- 没写完\n",
        "lead": "- 决定重新发送报价单。\n- 下次会议是周一。\n",
        "tasks": "负责人 | 待办事项 | 期限 | 时间\n小王 | 重新发送报价单 | 周五 | 重新发送报价单 [00:10]\n待定 | 检查资料 | 无 | -\n小李 | 预订会议室 | - | 他来负责\n小王 | 给客户打电话 | 12月15日 | -\n",
        "minutes": "# 会议纪要\n- 会议名称: 测试\n- 时间: 待确认\n- 참석자: 小王\n\n## 议题\n1. 报价 [00:00]\n\n## 讨论内容\n重新发送报价单。[00:03]\n\n## 결정 사항\n- 周五之前发送 [00:03]\n\n## 待办事项\n- 小王 / 报价单 / 周五 [00:03]\n\n## 后续安排及其他\n- 확인 필요\n",
        "summary": "## 内容速览\n讨论了报价。[00:00]\n\n## 报价\n- 重新发送 [00:03]\n\n## 결정된 것\n- 없음\n\n## 下一步\n- 小王: 发送报价单 (期限: 周五) [00:06]\n",
        "style": "每周结果\n\n1. 议题\n 甲. 报价 [00:00]\n",
        "form": ("整理如下。", "%s的内容", "太晚的时间", "多余", "格式里没有的小标题"),
        "mail": "以下是邮件草稿：\n主题：报价会议 [00:03]\n\n您好。\n* 周五之前重新发送报价单。[00:03]\n",
        "messenger": "好的，简短消息如下。\n决定：周五之前发送报价单。[00:03]\n- 小李预订会议室\n",
    },
}


def lang_answer(prompt, own):
    a = LANG_ANSWERS[own]
    if "[만든 글]" in prompt:
        return a["mail" if "메일로 보낼 글" in prompt else "messenger"]
    if "소제목은 아래에 적힌 것만" in prompt:     # 요약 틀: 부탁에 적힌 소제목마다 한 줄 (마지막은 비운다)
        first, ask = prompt.split("소제목은 아래에 적힌 것만", 1)
        heads, m = re.findall(r"^## (.+)$", ask, re.M), re.search(MARK, first)
        out = [a["form"][0]]
        for h in heads[:-1]:
            out += ["## " + h.upper(), "- %s %s" % (a["form"][1] % h, m.group(0) if m else ""), "- %s [9:59:59]" % a["form"][2], ""]
        return "\n".join(out + ["## " + heads[-1], "", "## " + a["form"][3], "- " + a["form"][4]]) + "\n"
    if "주제별로 묶어 정리하세요" in prompt:
        return a["part"]
    if "세 줄만 쓰세요" in prompt:
        return a["lead"]
    if "담당자 | 할 일 | 기한 |" in prompt:
        return a["tasks"]
    if "[예전 회의록 보기]" in prompt:
        return a["style"]
    return a["minutes" if "이 내용으로 회의록을 쓰세요" in prompt else "summary"]


def answer_for(prompt):
    ask = LANG_ASK.search(prompt)
    if ask:
        return lang_answer(prompt, ask.group(1))
    if "줄마다 '틀린 말 => 바른 말' 모양으로" in prompt:     # 참고 자료로 이름 바로잡기: 쓸 수 있는 것 하나와, 버려야 하는 것들(숫자, 글에 없는 말, 자료에 없는 말, 소리가 다른 말)
        return "찾은 말입니다.\n- 김민지 => 김민제\n1. '박준호' => \"박준오\"\n금요일 => 15일\n없는이름 => 김민제\n견적서 => 견적표\n회의실 => 김민제\n"
    if "붙일 제목을 지으세요" in prompt:     # 기록 제목: 군더더기를 섞은 짧은 제목. 정리한 글에 '…제목'이 있으면 쓸 수 없는 답
        part = prompt.split("[정리한 글]", 1)[1].split("[정리한 글 끝]", 1)[0]
        if "빈 제목" in part:
            return "  \n"
        if "긴 제목" in part:
            return "견적서를 다시 보내는 일과 회의실 예약과 다음 회의 날짜와 그 밖의 여러 이야기\n"
        if "여러 줄 제목" in part:
            return "견적서 발송\n회의실 예약\n"
        return "**제목: \"견적서 발송과 회의실 예약.\"**\n"
    if "[만든 글]" in prompt and "[만든 글 끝]" in prompt:     # 보낼 글: 군말·꾸밈·시각 표시를 섞고, 메신저용은 5줄을 넘긴다 ('망가진 부분'이 있으면 쓸 내용이 없는 답)
        if "망가진 부분" in prompt.split("[만든 글]\n", 1)[1].split("[만든 글 끝]", 1)[0]:
            return "---\n"
        if "메일로 보낼 글" in prompt:
            return ("메일 초안입니다:\n**제목:** 견적 회의 결과 [00:03]\n\n안녕하세요.\n\n## 정해진 것\n* 금요일까지 견적서를 다시 보내기로 했습니다. [00:03]\n\n\n"
                    "할 일\n- 김민지: 견적서 다시 보내기 (금요일)\n- 회의실 예약\n\n감사합니다.\n")
        return ("네, 메신저용 글입니다:\n**결정:** 견적서는 금요일까지 다시 보내요. [00:03]\n* 김민지: 견적서 다시 보내기 (금요일)\n\n- 박준호: 회의실 예약\n"
                "- 다음 회의는 월요일이에요.\n- 예산은 그대로예요.\n- 여섯째 줄이라 빠져야 해요.\n")
    if "기록 없이, 아는 것만으로" in prompt:     # 기록 없이 묻기: 모델이 지어낸 기록·시각 표시를 섞는다
        return "물은 해수면에서 100도에 끓어요. [기록 1 00:10]\n- 높은 산에서는 더 낮은 온도에서 끓어요. [기록 2 p.3] [9:59:59]\n"
    if "[퀴즈 부분]" in prompt and "단답형 문제를 하나" in prompt:     # 단답형 퀴즈: 부분에 있는 세 글자 넘는 첫 낱말이 정답 ('망가진 부분'이면 부분에 없는 정답)
        part = prompt.split("[퀴즈 부분]", 1)[1].split("[퀴즈 부분 끝]", 1)[0].strip()
        words = [w for w in re.findall(r"[^\s.,?!:]+", part) if len(w) >= 3 and w != "참석자"]
        ans = "어디에도 없는 말" if "망가진 부분" in part or not words else words[0]
        return ("네, 문제입니다.\n**문제:** 이 부분에서 처음 다룬 것은 무엇인가요? (%d)\n정답: %s [00:12]\n다른 표현: 첫 %s, 없음\n해설: 이 부분은 그 이야기로 시작해요.\n"
                % (zlib.crc32(part.encode("utf-8")) % 100000, ans, ans))
    if "[슬라이드 부분]" in prompt and "[슬라이드 부분 끝]" in prompt:     # 슬라이드 한 장: 부분의 첫 세 낱말로 제목, 군말·번호·꾸밈·표시·너무 긴 줄을 섞는다
        part = prompt.split("[슬라이드 부분]", 1)[1].split("[슬라이드 부분 끝]", 1)[0].strip()   # '망가진 부분'이면 제목 줄이 없는 답
        if "망가진 부분" in part:
            return "슬라이드를 만들어 보았습니다.\n- 요점 하나\n- 요점 둘\n"
        words = re.findall(r"[^\s.,?!:]+", re.sub(r"^참석자 \d+:\s*", "", part))
        head = " ".join(words[:3]) if words else "내용"
        if "\n말할 내용: (두세 문장)\n" in prompt:     # 말할 내용까지: 시각을 섞고 두 줄에 나눠 쓴다. 두 번째 슬라이드도 붙인다
            return ("**제목:** %s 이야기\n- %s 내용을 다뤘어요\n- 둘째 요점이에요\n- 셋째 요점\n**말할 내용:** 먼저 %s 이야기를 했습니다. [00:12]\n그래서 받침을 바꾸기로 했습니다.\n\n"
                    "제목: 두 번째\n- 읽지 않을 줄\n" % (head, head, head)) if "메모 없이" not in part else "제목: %s 이야기\n- 하나\n- 둘\n- 셋\n" % head
        return ("네, 슬라이드입니다.\n**제목:** %s 이야기 [00:12]\n1. %s 내용을 다뤘어요\n- **둘째** 요점이에요 [p.2]\n* 셋째 요점\n"
                "- 넷째 요점은 아주 길게 써서 팔십 자를 훌쩍 넘어 버리는 줄이라 낱말 경계에서 잘려야 하는 요점 줄입니다 정말로 길어요 그래서 여기에 말을 더 붙여 둡니다\n" % (head, head))
    if "[슬라이드 목록]" in prompt and "[슬라이드 목록 끝]" in prompt:     # 정리 슬라이드: 제목마다 한 줄 ('정리 실패'가 있으면 쓸 수 없는 답)
        lst = prompt.split("[슬라이드 목록]", 1)[1].split("[슬라이드 목록 끝]", 1)[0]
        if "정리 실패" in lst:
            return "잘 모르겠습니다.\n"
        titles = re.findall(r"^## (.+)$", lst, re.M)
        return "정리 요점입니다.\n" + "".join("- %s 기억하기\n" % t for t in titles[:4]) + ("- 말할 내용: 오늘 이야기는 여기까지입니다.\n" if "'말할 내용: '으로 시작해" in prompt else "")
    if "[퀴즈 부분]" in prompt and "[퀴즈 부분 끝]" in prompt:     # 퀴즈: 부분의 첫 낱말을 묻는다. 정답은 늘 1번 (서버가 돌려 퍼뜨린다).
        part = prompt.split("[퀴즈 부분]", 1)[1].split("[퀴즈 부분 끝]", 1)[0].strip()   # '망가진 부분'이면 모양이 틀린 답
        if "망가진 부분" in part:
            return "문제: 무엇을 했나요?\n1) 가\n2) 가\n3) 나\n정답: 7\n"
        words = re.findall(r"[^\s.,?!]+", part)
        head = words[0] if words else "무엇"
        return ("네, 문제를 만들었습니다.\n**문제:** 이 부분은 어떤 말로 시작하나요? (%s)\n"
                "1) %s\n2) %s 아님\n3) 알 수 없음\n4) 아무 말도 없음\n정답: 1\n해설: 이 부분은 '%s'(으)로 시작해요.\n"
                % (" ".join(part[:30].split()), head, head, head))
    if "[옮길 줄]" in prompt and "[옮길 줄 끝]" in prompt:     # 번역본: 번호마다 "[EN] 원문" (첫 줄 앞에 군말, 시각 하나를 엉뚱하게 붙이고, '빠뜨릴 줄'은 빼먹는다)
        lang = re.search(r"\((English|日本語|简体中文|한국어)\)", prompt)
        tag = TRANS_TAGS[lang.group(1)] if lang else "XX"
        rows = re.findall(r"^(\d+)\) (.*)$", prompt.split("[옮길 줄]", 1)[1].split("[옮길 줄 끝]", 1)[0], re.M)
        out = ["Here is the translation:"]
        for n, t in rows:
            if "빠뜨릴 줄" in t:
                continue
            out.append("%s) [%s] %s%s" % (n, tag, t, " [9:59:59]" if n == "1" else ""))
        return "\n".join(out) + "\n"
    if "[이어서 물어볼 질문]" in prompt:     # 이어서 물어보기: 번호·따옴표·되풀이·너무 긴 것·질문이 아닌 줄을 섞는다 ('아무거나'를 물으면 쓸 만한 것이 없다)
        q = prompt.split("[질문]\n", 1)[1].split("\n", 1)[0]
        if "아무거나" in q:
            return "잘 모르겠습니다.\n위 내용으로는 더 물어볼 것이 없어요.\n"
        return ("1. %s\n2) \"회의실 예약은 누가 하나요?\"\n- 다음 회의는 언제인가요\n"
                "3. 회의실 예약은 누가 하나요?\n이 질문은 아주 길어서 사십 자를 훌쩍 넘어 버리기 때문에 빠져야 하는 질문인가요?\n"
                "견적서 금액이 정리돼 있습니다.\n4. 견적서는 누구에게 보내나요?\n5. 예산은 얼마인가요?\n" % q)
    if "여러 기록에서 질문과" in prompt and "[뽑은 부분]" in prompt:     # 모든 기록에 묻기: 기록마다 첫 표시, 없는 기록, 읽히지 않은 시각, 번호 없는 엉터리 시각
        part = prompt.split("[뽑은 부분]", 1)[1].split("[뽑은 부분 끝]", 1)[0]
        firsts = {}
        for n, body in re.findall(r"\[기록 (\d+) ([^\]]+)\]", part):
            firsts.setdefault(n, body)
        lines = ["- 기록 %s에서 찾은 내용이에요. [기록 %s %s]" % (n, n, b) for n, b in sorted(firsts.items())]
        return "견적서는 금요일까지 다시 보내기로 했어요. [기록 9 00:10]\n%s\n- 먼 곳이에요. [기록 1 9:59:59] [9:59:59]\n" % "\n".join(lines)
    if "[질문]" in prompt and "[뽑은 부분]" in prompt:     # 녹음에 물어보기: 뽑은 부분(없으면 요약)의 첫 시각과, 녹음보다 늦은 엉터리 시각을 붙인다
        part = prompt.split("[뽑은 부분]", 1)[1].split("[뽑은 부분 끝]", 1)[0]
        m = re.search(MARK, part) or re.search(MARK, prompt)
        extra = " [p.999]" if "[p." in part else ""     # 문서: 없는 쪽도 하나 섞는다
        return "견적서는 금요일까지 다시 보내기로 했어요. %s\n- 다음 회의는 월요일이에요. [9:59:59]%s\n" % (m.group(0) if m else "", extra)
    if "[정리한 글]" in prompt and "바람에 맞는 모양으로" in prompt:     # 엮은 요약을 부탁한 모양으로: 소제목마다 표 ('망가진 답'을 부탁하면 소제목을 바꾼 답)
        part = prompt.split("[정리한 글]", 1)[1].split("[정리한 글 끝]", 1)[0]
        out = ["표로 고쳤습니다."]
        for sec in part.strip().split("## ")[1:]:
            head, lines = sec.split("\n", 1)
            out += ["## " + ("엉뚱한 소제목" if "망가진 답" in prompt else head), "| 내용 | 시각 |", "|---|---|"]
            out += ["| %s | [9:59:59] |" % l.lstrip("- ").replace("|", "/") for l in lines.strip().split("\n")] + [""]
        return "\n".join(out) + "\n"
    if "소제목은 아래에 적힌 것만" in prompt:     # 요약 틀: 적힌 소제목마다 한 줄 (마지막 소제목은 비우고, 없는 소제목 하나와 녹음보다 늦은 시각을 섞는다)
        ask = prompt.split("소제목은 아래에 적힌 것만", 1)[1]
        heads = re.findall(r"^## (.+)$", ask, re.M)
        m = re.search(MARK, prompt.split("소제목은 아래에 적힌 것만", 1)[0])
        out = ["틀에 맞춰 정리했습니다."]
        for i, h in enumerate(heads[:-1]):
            out += ["## " + h, "- %s 내용 %s" % (h, m.group(0) if m else ""), "- 늦은 시각 줄 %d [9:59:59]" % i, ""]
        out += ["## " + heads[-1], "", "## 덤", "- 틀에 없는 소제목"]
        return "\n".join(out) + "\n"
    if "에 넣을 줄을 고르세요" in prompt:     # 요약 틀, 긴 녹음: 소제목에 넣을 줄의 번호 (마지막 소제목들은 0, 나머지는 목록에 있는 번호 하나와 없는 번호)
        head = re.search(r"이 가운데 '(.+?)'에 넣을 줄", prompt).group(1)
        nums = re.findall(r"^(\d+)\. ", prompt.split("[목록]", 1)[1].split("[목록 끝]", 1)[0], re.M)
        if head in ("기억하거나 찾아볼 것", "더 알아볼 것", "다음에 할 일", "빈 칸"):
            return "0\n"
        return "%s, 9999\n" % nums[len(head) % len(nums)]
    if "주제별로 묶어 정리하세요" in prompt:      # 긴 녹음: 메모의 한 부분을 정리 (마지막 줄은 쓰다 만 것처럼 시각이 없다)
        return "## 견적과 일정\n- 견적서를 다시 보내기로 함 [00:12]\n- 결정: 금요일까지 견적서 발송 [00:12]\n- 다음 회의는 다음 주 월요일 [9:59:59]\n- 회의실 예약은 박준호가 맡음 [00:22]\n- 쓰다 만 줄\n"
    if "누군가 실제로 해야 할 일을" in prompt:      # 할 일만 따로 찾는 단계: 그 조각의 첫 시각, 없는 시각, 맡은 사람을 모르는 일, 설명을 옮긴 줄을 섞는다
        m = re.search(MARK, prompt)       # 받아쓴 글이 부탁의 맨 앞에 있다 (문서 기록이면 쪽 표시)
        at = m.group(0) if m else ""
        return ("이 대목에서 찾은 할 일입니다.\n- 금요일까지 견적서를 다시 보내기 (김민지) %s\n- 견적 방식 설명 (김민지) %s\n"
                "- 회의실 예약하기 (박준호) [9:59:59]\n- 발표 자료를 함께 검토하기 (미정) %s\n" % (at, at, at))
    if "세 줄만 쓰세요" in prompt:
        return "- 견적서를 다시 보내기로 했다.\n- 다음 회의는 다음 주 월요일이다.\n"
    if "담당자 | 할 일 | 기한 | 시각" in prompt or "담당자 | 할 일 | 기한 | 쪽" in prompt:
        return "김민지 | 견적서 다시 보내기 | 금요일 | 민지 씨가 금요일까지 보내기로 함\n박준호 | 회의실 예약 | - | 준호 씨가 맡기로 함\n김민지 | 고객사에 일정 확인 | 12월 15일 | 확인해 보겠다고 함\n미정 | 발표 자료 검토 | - | 누가 할지 정하지 않음\n"
    if "[예전 회의록 보기]" in prompt:
        return "주간 회의 결과\n\n1. 안건\n 가. 견적 [00:00]\n\n2. 결정\n 가. 금요일까지 견적서를 다시 보냄 [00:03]\n"
    if "# 회의록" in prompt:
        return "# 회의록\n- 회의명: 시험 회의\n- 일시: 2026-12-11\n- 참석자: 김민지, 박준호\n\n## 안건\n1. 견적 [00:00]\n\n## 논의 내용\n견적을 다시 보내기로 했다. [00:03]\n\n## 결정 사항\n- 금요일까지 견적서 발송 [00:03]\n\n## 할 일\n- 김민지 / 견적서 보내기 / 금요일 [00:03]\n\n## 다음 일정과 기타\n- 확인 필요\n"
    if "## 한눈에 보기" in prompt:
        return "## 한눈에 보기\n견적과 일정을 이야기했다. [00:00]\n\n## 주요 내용\n- 견적서 재발송 [00:03]\n\n## 결정된 것\n- 금요일까지 발송 [00:03]\n\n## 다음에 할 일\n- 김민지: 견적서 보내기 [00:06]\n"
    if "절반 길이로" in prompt:
        return "- 줄인 메모: 견적서 금요일까지, 담당 김민지 [00:10]\n"
    return "- 메모: 견적서를 다시 보내기로 함 (김민지, 금요일) [00:12]\n- 메모: 회의실 예약은 박준호 [00:22]\n- 할 일: 김민지가 금요일까지 견적서 다시 보내기 [00:10]\n"


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path == "/api/version":
            return self._json({"version": "0.0.0-fake"})
        if self.path == "/api/tags":
            return self._json({"models": [{"name": m, "model": m} for m in sorted(MODELS)]})
        if self.path == "/api/ps":   # 모델이 CPU에서 도는 것으로 흉내 낸다
            return self._json({"models": [{"name": m, "model": m, "size": 1000, "size_vram": 0} for m in sorted(MODELS)]})
        if self.path == "/__log":
            return self._json(LOG)
        self._json({"error": "not found"}, 404)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n)
        req = json.loads(raw.decode("utf-8"))
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()

        def emit(obj):
            self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
            self.wfile.flush()
        try:
            if self.path == "/api/pull":
                LOG.append({"pull": req.get("model")})
                emit({"status": "pulling manifest"})
                for d in ("sha256:aaa", "sha256:bbb"):
                    for i in range(1, 6):
                        emit({"status": "pulling", "digest": d, "total": 1000, "completed": i * 200})
                        time.sleep(0.4 if SLOW else 0.05)
                MODELS.add(req["model"])
                emit({"status": "success"})
            elif self.path == "/api/chat":
                prompt = req["messages"][-1]["content"]
                LOG.append({"chat": req.get("model"), "chars": len(prompt), "options": req.get("options"),
                            "system": req["messages"][0]["role"] == "system", "head": prompt[:60],
                            "sys_head": req["messages"][0]["content"][:12],
                            "keep_alive": req.get("keep_alive"),
                            "sha": hashlib.sha256(raw).hexdigest(),       # 요청의 몸통이 글자 하나까지 같은지 보는 데 쓴다
                            "roles": [m["role"] for m in req["messages"]],
                            "turns": [m["content"] for m in req["messages"][1:-1]],      # 이어서 묻기: 부탁 앞에 온 앞의 질문과 답
                            "follow": "앞에서 주고받은 대화에 이어지는 질문입니다" in prompt,
                            "part": prompt.split("[뽑은 부분]\n", 1)[1].split("\n[뽑은 부분 끝]", 1)[0] if "[뽑은 부분]\n" in prompt else "",
                            "lang": (LANG_ASK.search(prompt) or [None, ""])[1],       # 어느 언어로 쓰라고 했는지 ("" = 한국어)
                            "sys_lang": (re.search(r"답은 \S+\((English|日本語|中文)\)로", req["messages"][0]["content"]) or [None, ""])[1],
                            "title": "붙일 제목을 지으세요" in prompt,      # 기록 제목을 짓는 부탁인지
                            "memo": prompt.split("[참고]\n", 1)[1].split("\n[참고 끝]", 1)[0] if "[참고]\n" in prompt else "",
                            "refs": prompt.split("[참고 자료]\n", 1)[1].split("\n[참고 자료 끝]", 1)[0] if "[참고 자료]\n" in prompt else "",
                            "fix": "줄마다 '틀린 말 => 바른 말' 모양으로" in prompt,      # 참고 자료로 이름을 바로잡는 부탁인지
                            "level": "easy" if "- 쉬운 문제로 만드세요." in prompt else "hard" if "- 어려운 문제로 만드세요." in prompt else "",
                            "quiz": prompt.split("[퀴즈 부분]\n", 1)[1].split("\n[퀴즈 부분 끝]", 1)[0] if "[퀴즈 부분]\n" in prompt else "",
                            "slide": prompt.split("[슬라이드 부분]\n", 1)[1].split("\n[슬라이드 부분 끝]", 1)[0] if "[슬라이드 부분]\n" in prompt else ""})
                if req.get("model") not in MODELS:
                    emit({"error": "model not found"})
                    return
                if "고장" in prompt:
                    emit({"error": "model requires more system memory (9.0 GiB) than is available"})
                    return
                text = answer_for(prompt)
                emit({"message": {"role": "assistant", "content": "", "thinking": "생각 중"}, "done": False})
                step = 6
                for i in range(0, len(text), step):
                    emit({"message": {"role": "assistant", "content": text[i:i + step]}, "done": False})
                    time.sleep(0.25 if SLOW else 0.01)
                emit({"message": {"role": "assistant", "content": ""}, "done": True})
        except (BrokenPipeError, ConnectionError):
            LOG.append({"client_gone": self.path})


if __name__ == "__main__":
    port = int(sys.argv[1])
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
