# -*- coding: utf-8 -*-
"""워드 파일(.docx) 시험: 요약·회의록·할 일·받아쓴 글을 글마다 파일 하나로 (/api/record/export.docx).
꾸러미에 있어야 할 것이 다 있고 XML 이 모두 읽히는지, 글이 화면의 글과 똑같고 차례도 그대로인지(예전 회의록·내 틀의 소제목),
제목·목록·번호·표·굵은 글씨가 워드의 것으로 들어갔는지, 받아쓴 글의 이름과 시각, 번역본과 다른 언어의 글꼴, 파일 이름, 주소의 답.

워드로 열어 보는 시험은 아니다 (여기에는 워드가 없다). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_docx.py   (끝에 "RESULT: n passed, m failed")
"""
import io
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
(ROOT / "tmp-backend").mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix="sorigul-docx-", dir=str(ROOT / "tmp-backend")))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

W = "{%s}" % s._WX_W
SUMMARY = ("## 한눈에 보기\n- **받침**은 초록으로 정했어요 [00:12]\n- 물은 월요일에 줘요 [1:02:03]\n\n"
           "## 받침 고르기\n- 후보\n  - 초록\n  - 갈색 <흙색> & 비슷\n1. 색을 고르고\n2. 크기를 재고\n\n이어서 적은 문단이에요.\n\n"
           "| 받침 | 값 |\n|---|---|\n| 초록 | 3,000원 |\n| 갈색 | **2,500원** |\n\n## 결정된 것\n- 초록 받침")
MINUTES = ("# 회의록\n- 회의명: 화분 회의\n- **일시:** 2026-12-21\n- 참석자: 김하나, 이두리\n\n## 안건\n1. 받침 색 [00:01]\n2. 물 주기 [00:05]\n\n## 논의 내용\n- 초록이 낫다는 의견\n\n## 결정 사항\n- 초록 받침")
STYLE = "주간 회의 결과\n\n1. 안건\n 가. 받침 [00:01]\n\n5. 결정\n 가. 초록 받침으로 함\n\n6. 다음 회의"      # 예전 회의록의 짜임새를 따라 쓴 글
TASKS = "| 담당자 | 할 일 | 기한 | 근거 |\n|---|---|---|---|\n| 김하나 | 받침 사기 | 금요일 | [00:12] |\n| 미정 | 물뿌리개 찾기 | - | - |\n| 김하나 | 화분 닦기 | - | 닦기로 함 [00:20] |"


def record(**more):
    rec = {"id": "20261221-090000-aaaaaa", "title": "지어낸 화분 회의", "date": "2026-12-21", "people": "김하나, 이두리", "duration": 754, "created": 1, "folder": "비밀 폴더",
           "segments": [{"start": 0.0, "end": 5.0, "text": "받침 색을 골라 볼까요?", "spk": 1}, {"start": 65.0, "end": 70.0, "text": "초록이 좋겠어요.", "spk": 2}],
           "spk_names": {"1": "김하나"}, "docs": {"summary": {"text": SUMMARY}, "minutes": {"text": MINUTES}, "tasks": {"text": TASKS}}}
    rec["script"] = s.to_text(rec["segments"], timestamps=True, names=rec["spk_names"])
    rec.update(more)
    return rec


class Docx:
    """파일을 풀어 본문을 읽는다."""
    def __init__(self, case, data):
        self.z = zipfile.ZipFile(io.BytesIO(data))
        case.assertIsNone(self.z.testzip())
        self.names = self.z.namelist()
        self.xml = {n: ET.fromstring(self.z.read(n)) for n in self.names}         # 모든 XML 이 읽힌다
        self.body = self.xml["word/document.xml"].find(W + "body")

    @staticmethod
    def text(node):
        return "".join(t.text or "" for t in node.iter(W + "t"))

    def paras(self):
        """본문의 문단들 (표 밖): [(스타일, 글, (목록 번호, 단계) 또는 None)]"""
        out = []
        for p in self.body.findall(W + "p"):
            st, num = p.find("%spPr/%spStyle" % (W, W)), p.find("%spPr/%snumPr" % (W, W))
            out.append((st.get(W + "val") if st is not None else "", self.text(p),
                        (int(num.find(W + "numId").get(W + "val")), int(num.find(W + "ilvl").get(W + "val"))) if num is not None else None))
        return out

    def lines(self):
        """글자가 있는 줄을 본문의 차례대로. 표는 칸마다 한 줄."""
        return [x for x in (self.text(p) for p in self.body.iter(W + "p")) if x]

    def tables(self):
        return [[[self.text(c) for c in r.findall(W + "tc")] for r in t.findall(W + "tr")] for t in self.body.findall(W + "tbl")]

    def bold(self):
        return [self.text(r) for r in self.body.iter(W + "r") if r.find("%srPr/%sb" % (W, W)) is not None]

    def start(self, num):
        """그 번호 목록이 몇부터 시작하는가. 점 목록이면 None."""
        root = self.xml["word/numbering.xml"]
        n = next(x for x in root.findall(W + "num") if x.get(W + "numId") == str(num))
        o = n.find("%slvlOverride/%sstartOverride" % (W, W))
        return int(o.get(W + "val")) if o is not None else None


def plain(text):
    """문서의 글에서 꾸밈만 뗀 줄들: 워드 파일에 있어야 하는 글자 그대로."""
    out = []
    for line in text.split("\n"):
        if not line.strip() or re.match(r"^[\s|:-]*-[\s|:-]*$", line):
            continue
        if line.lstrip().startswith("|"):
            out += [c.strip().replace("**", "") for c in line.strip().strip("|").split("|")]
            continue
        out.append(re.sub(r"^\s*(?:#{1,6}|[-*]|\d+[.)])\s+", "", line).replace("**", "").strip())
    return out


class Files(unittest.TestCase):
    def test_numbers_too_large_for_a_list(self):
        """목록 번호로 쓸 수 없는 큰 수(날짜, 문서 번호)로 시작하는 줄은 적힌 그대로의 문단이다. 워드의 번호는 32767 까지다."""
        body = s._WxBody()
        body.markdown("20261226. 화분 회의\n99999999999999999999) 문서 번호\n32768. 넘는 수\n0. 영부터\n32767. 끝까지 되는 수\n3. 셋부터\n4. 넷")
        d = Docx(self, s.docx_file("제목", [], "요약", body))
        got = [(text, num and d.start(num[0])) for style, text, num in d.paras() if style in ("", "ListParagraph")]
        self.assertEqual(got, [("20261226. 화분 회의", None), ("99999999999999999999) 문서 번호", None), ("32768. 넘는 수", None), ("0. 영부터", None),
                               ("끝까지 되는 수", 32767), ("셋부터", 3), ("넷", 3)])
        starts = re.findall(r'startOverride w:val="(\d+)"', d.z.read("word/numbering.xml").decode("utf-8"))
        self.assertTrue(starts and all(1 <= int(x) <= 32767 for x in starts), starts)

    def open(self, rec, kind, trans=False):
        data, name = s.record_docx(rec, kind, trans)
        return Docx(self, data), name

    def test_package(self):
        d, name = self.open(record(), "summary")
        for need in ("[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/numbering.xml", "word/_rels/document.xml.rels", "word/fontTable.xml",
                     "word/settings.xml", "word/header1.xml", "word/footer1.xml", "docProps/core.xml", "docProps/app.xml"):
            self.assertIn(need, d.names)
        self.assertEqual(d.names[0], "[Content_Types].xml")
        parts = {x.get("PartName") for x in d.xml["[Content_Types].xml"] if x.get("PartName")}
        self.assertEqual(parts, {"/" + n for n in d.names if n.endswith(".xml") and n != "[Content_Types].xml"})            # 모든 조각에 종류가 적혀 있다
        rels = {r.get("Id"): r.get("Target") for r in d.xml["word/_rels/document.xml.rels"]}
        for t in rels.values():
            self.assertIn("word/" + t, d.names)
        self.assertEqual([r.get("Target") for r in d.xml["_rels/.rels"]], ["word/document.xml", "docProps/core.xml", "docProps/app.xml"])
        sect = d.body.findall(W + "sectPr")
        self.assertEqual(len(sect), 1)
        self.assertIs(d.body[-1], sect[0])                                                                               # 쪽 설정은 맨 끝에
        rid = "{%s}id" % s._PX_REL
        self.assertEqual(rels[sect[0].find(W + "headerReference").get(rid)], "header1.xml")
        self.assertEqual(rels[sect[0].find(W + "footerReference").get(rid)], "footer1.xml")
        self.assertEqual((sect[0].find(W + "pgSz").get(W + "w"), sect[0].find(W + "pgSz").get(W + "h")), ("11906", "16838"))      # A4
        for side in ("top", "right", "bottom", "left"):
            self.assertEqual(sect[0].find(W + "pgMar").get(W + side), "1418")                                             # 2.5cm
        self.assertEqual(Docx.text(d.xml["word/header1.xml"]), "지어낸 화분 회의 · 2026.12.21")
        self.assertIn("PAGE", "".join(x.text for x in d.xml["word/footer1.xml"].iter(W + "instrText")))
        styles = {x.get(W + "styleId") for x in d.xml["word/styles.xml"].findall(W + "style")}
        used = {p[0] for p in d.paras() if p[0]} | {"TableText", "TableGrid", "Header", "Footer"}
        self.assertTrue(used <= styles, used - styles)
        nums = {x.get(W + "numId") for x in d.xml["word/numbering.xml"].findall(W + "num")}
        self.assertTrue({str(p[2][0]) for p in d.paras() if p[2]} <= nums)
        self.assertEqual(name, "지어낸 화분 회의_요약.docx")
        self.assertEqual(s.record_docx(record(), "summary"), s.record_docx(record(), "summary"))                          # 늘 같은 바이트

    def test_summary_keeps_every_word_in_order(self):
        d, _ = self.open(record(), "summary")
        lines = d.lines()
        self.assertEqual(lines[:5], ["지어낸 화분 회의", "날짜: 2026.12.21", "길이: 12분 34초", "참석자: 김하나, 이두리", "요약"])
        self.assertNotIn("비밀 폴더", "".join(lines))                                                                       # 폴더는 나만 쓰는 것이라 적지 않는다
        self.assertEqual(lines[5:], plain(SUMMARY))
        paras = d.paras()
        self.assertEqual(paras[0][0], "Title")
        self.assertEqual([p[1] for p in paras if p[0] == "Heading1"], ["요약"])
        self.assertEqual([p[1] for p in paras if p[0] == "Heading2"], ["한눈에 보기", "받침 고르기", "결정된 것"])
        self.assertEqual([p[2] for p in paras if p[1] in ("후보", "초록", "갈색 <흙색> & 비슷")], [(1, 0), (1, 1), (1, 1)])            # 들여 쓴 항목은 한 단계 안쪽
        one, two = [p[2] for p in paras if p[1] in ("색을 고르고", "크기를 재고")]
        self.assertEqual(one, two)
        self.assertEqual(d.start(one[0]), 1)
        self.assertIsNone(d.start(1))
        self.assertEqual(d.tables(), [[["받침", "값"], ["초록", "3,000원"], ["갈색", "2,500원"]]])
        for x in ("받침", "2,500원"):
            self.assertIn(x, d.bold())
        self.assertNotIn("**", "".join(lines))

    def test_minutes_and_their_labels(self):
        d, name = self.open(record(), "minutes")
        self.assertEqual(name, "지어낸 화분 회의_회의록.docx")
        lines = d.lines()
        self.assertEqual(lines.count("회의록"), 1)                                                                          # 글의 첫 제목은 위의 제목과 같아서 한 번만
        self.assertEqual(lines[lines.index("회의록") + 1:], plain(MINUTES)[1:])
        self.assertEqual([x for x in d.bold() if x.endswith(":")], ["회의명:", "일시:", "참석자:"])
        heads = [p[1] for p in d.paras() if p[0] == "Heading2"]
        self.assertEqual(heads, ["안건", "논의 내용", "결정 사항"])
        self.assertEqual([x for x in lines if x in heads], [l[3:] for l in MINUTES.split("\n") if l.startswith("## ")])

    def test_old_minutes_style_and_own_headings_keep_their_order(self):
        d, _ = self.open(record(docs={"minutes": {"text": STYLE}}), "minutes")
        self.assertEqual(d.lines()[5:], ["주간 회의 결과", "안건", "가. 받침 [00:01]", "결정", "가. 초록 받침으로 함", "다음 회의"])
        nums = [p[2] for p in d.paras() if p[1] in ("안건", "결정", "다음 회의")]
        self.assertEqual([d.start(n[0]) for n in nums], [1, 5, 6])                                                         # 사이에 다른 줄이 있어도 글에 적힌 번호 그대로
        own = "\n".join("## %s\n- %s 내용" % (h, h) for h in ("배운 것", "가장 먼저 할 것", "질문"))
        d, _ = self.open(record(docs={"summary": {"text": own, "form": "custom"}}), "summary")
        self.assertEqual([p[1] for p in d.paras() if p[0] == "Heading2"], ["배운 것", "가장 먼저 할 것", "질문"])

    def test_tasks_are_a_real_table(self):
        d, name = self.open(record(), "tasks")
        self.assertEqual(name, "지어낸 화분 회의_할 일.docx")
        self.assertEqual(d.tables(), [[["담당자", "할 일", "기한", "근거"], ["김하나", "받침 사기", "금요일", "[00:12]"], ["김하나", "화분 닦기", "", "닦기로 함 [00:20]"], ["미정", "물뿌리개 찾기", "", ""]]])
        tbl = d.body.find(W + "tbl")
        self.assertIsNotNone(tbl.find("%str/%strPr/%stblHeader" % (W, W, W)))                                               # 쪽이 넘어가면 머리 줄을 되풀이한다
        grid = [int(c.get(W + "w")) for c in tbl.find(W + "tblGrid")]
        self.assertEqual(len(grid), 4)
        self.assertLessEqual(sum(grid), s._WX_WIDTH)
        for r in tbl.findall(W + "tr"):
            self.assertEqual([int(c.find("%stcPr/%stcW" % (W, W)).get(W + "w")) for c in r.findall(W + "tc")], grid)
            for c in r.findall(W + "tc"):
                self.assertIsNotNone(c.find(W + "p"))                                                                    # 빈 칸에도 문단이 있어야 열린다
        self.assertEqual(list(d.body)[list(d.body).index(tbl) + 1].tag, W + "p")
        d, _ = self.open(record(docs={"tasks": {"text": "- 할 일 없음"}}), "tasks")                                            # 표로 읽을 줄이 없으면 적힌 그대로
        self.assertEqual((d.tables(), d.lines()[-1]), ([], "할 일 없음"))
        d, _ = self.open(record(docs={"tasks": {"text": "Kim | Buy saucers | Friday | [00:12]", "lang": "en"}}), "tasks")
        self.assertEqual(d.tables()[0][0], ["Owner", "Task", "Due", "Source"])

    def test_script_with_speakers_and_times(self):
        d, name = self.open(record(), "script")
        self.assertEqual(name, "지어낸 화분 회의_스크립트.docx")
        self.assertEqual(d.lines()[5:], ["[00:00] 김하나: 받침 색을 골라 볼까요?", "[01:05] 참석자 2: 초록이 좋겠어요."])
        self.assertEqual(d.bold(), ["김하나: ", "참석자 2: "])
        d, _ = self.open(record(script=""), "script")                                                                    # 저장된 글이 없으면 조각으로
        self.assertEqual(len(d.lines()), 7)
        d, _ = self.open(record(script="고쳐 쓴 글 **별표** 그대로\n\n# 제목이 아님\n- 목록이 아님"), "script")                       # 말한 글은 꾸미지 않는다
        self.assertEqual(d.lines()[5:], ["고쳐 쓴 글 **별표** 그대로", "# 제목이 아님", "- 목록이 아님"])

    def test_document_record(self):
        rec = record(source="doc", pages=3, people="", segments=[{"page": 1, "text": "첫 쪽"}], script="[p.1] 첫 쪽 글\n이어진 줄\n\n[p.3] 셋째 쪽", duration=0)
        d, name = self.open(rec, "script")
        self.assertEqual(name, "지어낸 화분 회의_본문.docx")
        self.assertEqual(d.lines(), ["지어낸 화분 회의", "날짜: 2026.12.21", "쪽 수: 3쪽", "본문", "1쪽", "첫 쪽 글", "이어진 줄", "3쪽", "셋째 쪽"])
        self.assertEqual([p[1] for p in d.paras() if p[0] == "Heading2"], ["1쪽", "3쪽"])

    def test_translated_copy_and_fonts(self):
        rec = record(trans={"summary": {"lang": "ja", "text": "## 要点\n- 受け皿は緑 [00:12]"}, "script": {"lang": "en", "text": "[00:00] 김하나: Shall we pick?"}})
        for kind, trans, font, alt, title in (("summary", False, "Malgun Gothic", "맑은 고딕", "요약"), ("summary", True, "Yu Gothic", "Hiragino Sans", "요약 (일본어 번역본)"),
                                              ("script", True, "Malgun Gothic", "맑은 고딕", "스크립트 (영어 번역본)")):
            d, name = self.open(rec, kind, trans)
            fonts = d.xml["word/styles.xml"].find("%sdocDefaults/%srPrDefault/%srPr/%srFonts" % (W, W, W, W))
            self.assertEqual({fonts.get(W + k) for k in ("ascii", "hAnsi", "eastAsia", "cs")}, {font})
            f = d.xml["word/fontTable.xml"].find(W + "font")
            self.assertEqual(f.get(W + "name"), font)
            self.assertIn(alt, f.find(W + "altName").get(W + "val").split(","))                                          # 그 글꼴이 없으면 쓸 다른 이름
            self.assertEqual([p[1] for p in d.paras() if p[0] == "Heading1"], [title])
        self.assertEqual(self.open(rec, "summary", True)[1], "지어낸 화분 회의_요약_일본어.docx")
        self.assertIn("受け皿は緑 [00:12]", self.open(rec, "summary", True)[0].lines())

    def test_odd_text_still_opens(self):
        bad = "- 제어\x07문자 \x00 & <w:p> \"따옴표\" 😀\n" + "| 한 칸 |\n|---|\n| 가 | 나 | 다 |\n" + "\n".join("%d. 번호 %d" % (1, i) for i in range(3)) + "\n````\n코드\n```\n####### 일곱\n- "
        d, name = self.open(record(title='이름 <1>/"2" & 3', docs={"summary": {"text": bad}}), "summary")
        self.assertEqual(name, "이름 _1___2_ & 3_요약.docx")
        self.assertIn('제어문자  & <w:p> "따옴표" 😀', d.lines())
        self.assertEqual(d.tables(), [[["한 칸", "", ""], ["가", "나", "다"]]])
        self.assertEqual(len({p[2] for p in d.paras() if p[1].startswith("번호 ")}), 1)                                       # '1.' 을 되풀이한 목록은 화면처럼 한 목록

    def test_nothing_to_export(self):
        for kind in ("summary", "minutes", "tasks"):
            with self.assertRaises(s.UserError):
                s.record_docx(record(docs={}), kind)
        with self.assertRaises(s.UserError):
            s.record_docx(record(), "summary", True)


class Route(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        cls.rid, cls.doc = "20261221-090000-aaaaaa", "20261221-090001-aaaaaa"
        for rid, more in ((cls.rid, {}), (cls.doc, {"source": "doc", "pages": 2, "script": "[p.1] 글"})):
            (s.RECORDS_DIR / (rid + ".json")).write_text(json.dumps(record(id=rid, **more), ensure_ascii=False), encoding="utf-8")
        cls.httpd = s.ThreadingHTTPServer(("127.0.0.1", 0), s.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:%d/api/record/export.docx" % cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def get(self, **q):
        try:
            with urllib.request.urlopen(self.base + "?" + urllib.parse.urlencode(q), timeout=10) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    def test_download(self):
        for kind, name in (("summary", "요약"), ("minutes", "회의록"), ("tasks", "할 일"), ("script", "스크립트")):
            code, head, body = self.get(id=self.rid, kind=kind)
            self.assertEqual((code, head["Content-Type"]), (200, s.DOCX_CT))
            self.assertIn("filename*=UTF-8''" + urllib.parse.quote("지어낸 화분 회의_%s.docx" % name), head["Content-Disposition"])
            self.assertEqual(body, s.record_docx(s.load_record(self.rid), kind)[0])

    def test_errors(self):
        for q, want in ((dict(id="20991231-000000-ffffff", kind="summary"), 404), (dict(id=self.rid, kind="memo"), 400), (dict(id=self.rid), 400), (dict(id=self.rid, kind="summary", trans="2"), 400),
                        (dict(id=self.rid, kind="summary", trans="1"), 404), (dict(id=self.doc, kind="minutes"), 400), (dict(id=self.doc, kind="script"), 200)):
            code, _h, body = self.get(**q)
            self.assertEqual(code, want, q)
            if want != 200:
                self.assertRegex(json.loads(body.decode("utf-8"))["error"], "[가-힣]")


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
