# -*- coding: utf-8 -*-
"""녹음에 나오는 말 시험: 방식(엔진)마다 받아쓸 수 있는 말의 목록이 설치판 화면·웹판과 같은지, 고른 방식이 그 말을 모르면 알아서 바꾸고 알리는지,
고른 말이 엔진까지 가는지, 한국어가 아닌 글에서도 군말 덜기·낱말 바로잡기·질문·요약 틀이 글을 버리지 않는지.

가짜 Whisper 와 가짜 Cohere 를 쓴다. 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_languages.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-languages-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
os.environ["SORIGUL_FAKE_COHERE"] = "1"
os.environ["SORIGUL_OLLAMA"] = "http://127.0.0.1:9"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

SHORT = (ROOT / "t" / "short.mp3").read_bytes()
HTML = (APP / "index.html").read_text(encoding="utf-8")
ASKED = "ko en ja zh es fr de vi th id ru pt it hi ar tr".split()       # 꼭 있어야 하는 말
JAPANESE = "[00:00] 参加者 1: 来週の会議は金曜日に変更します。見積書は木曜日までに送ってください。\n\n[00:20] 会場は二階の部屋です。"
RUSSIAN = "[00:00] Встреча переносится на пятницу. Смету нужно отправить до четверга.\n\n[00:20] Да. Комната на втором этаже."
THAI = "[00:00] การประชุมเลื่อนไปวันศุกร์ กรุณาส่งใบเสนอราคาภายในวันพฤหัสบดี\n\n[00:20] ห้องอยู่ชั้นสอง"


class Lists(unittest.TestCase):
    def test_names_and_order(self):
        names = list(s.LANG_NAMES.items())
        self.assertEqual([k for k, _ in names[:4]], ["ko", "en", "ja", "zh"])
        self.assertEqual([n for _, n in names[4:]], sorted(n for _, n in names[4:]))       # 나머지는 가나다 차례
        self.assertEqual(len(set(s.LANG_NAMES.values())), len(names))
        self.assertTrue(all(re.fullmatch(r"[a-z]{2}", k) and re.fullmatch(r"[가-힣]+어", n) for k, n in names), names)
        self.assertFalse([k for k in ASKED if k not in s.LANG_NAMES])

    def test_the_page_lists_the_same(self):
        table = HTML[HTML.index("var LANG_LIST = ["):]
        got = re.findall(r'\["([a-z]+)", "([^"]+)"\]', table[:table.index("]];") + 2])
        self.assertEqual([x for x in got if x[0] != "auto"], list(s.LANG_NAMES.items()))
        self.assertEqual(got[4], ("auto", "자동으로 알아내기"))

    def test_whisper_knows_every_language(self):
        try:
            from faster_whisper.tokenizer import _LANGUAGE_CODES
        except ImportError:
            self.skipTest("faster-whisper 가 없어요")
        self.assertFalse([k for k in s.LANG_NAMES if k not in _LANGUAGE_CODES])

    def test_cohere_list_is_the_one_the_web_uses(self):
        out = subprocess.run(["node", "-e", "process.stdout.write(JSON.stringify(Object.keys(require(process.argv[1]).COHERE.languages)))",
                              str(ROOT / "web" / "lib.js")], capture_output=True, text=True, check=True).stdout
        self.assertEqual(sorted(json.loads(out)), sorted(s.COHERE_LANGS))
        self.assertFalse([k for k in s.COHERE_LANGS if k not in s.LANG_NAMES])


class Fit(unittest.TestCase):
    def test_supported_choices_stay(self):
        for q in s.MODELS:
            for lang in s.engine_langs(q):
                self.assertEqual(s.fit_engine(lang, q), (q, ""))

    def test_cohere_gives_way(self):
        self.assertEqual(s.fit_engine("th", "cohere"), ("accurate", "Cohere는 태국어를 알아듣지 못해서 ‘정확하게’로 받아써요."))
        self.assertEqual(s.fit_engine("ru", "fast"), ("fast", ""))

    def test_web_whisper_cannot_detect(self):
        s.WHISPER_AUTO = False
        try:
            self.assertNotIn("auto", s.engine_langs("fast"))
            self.assertEqual(s.fit_engine("auto", "accurate"), ("cohere", "‘정확하게’는 말하는 언어를 스스로 알아내지 못해서 Cohere로 받아써요."))
            self.assertEqual(s.fit_engine("auto", "cohere"), ("cohere", ""))
        finally:
            s.WHISPER_AUTO = True

    def test_every_language_has_an_engine(self):
        for lang in s.LANGS:
            for q in s.MODELS:
                to, note = s.fit_engine(lang, q)
                self.assertIn(lang, s.engine_langs(to))
                self.assertEqual(bool(note), to != q)


class OtherScripts(unittest.TestCase):
    def test_nothing_is_dropped_before_the_ai_reads(self):
        for text in (JAPANESE, RUSSIAN, THAI):
            out = s.condense_script(text)
            self.assertEqual(out.count("["), 2, out)
        self.assertEqual(s.condense_script(JAPANESE), JAPANESE)
        self.assertEqual(s.condense_script(RUSSIAN), RUSSIAN.replace("Да. ", ""))        # 두 글자짜리 맞장구는 다른 언어에서도 뺀다
        self.assertEqual(s.condense_script("[00:00] 네. 맞아요.\n\n[00:05] 어, 그 견적은 음 금요일까지 보낼게요. ㅋㅋㅋ"), "[00:05] 그 견적은 금요일까지 보낼게요.")

    def test_questions_find_the_place(self):
        rec = {"script": JAPANESE, "duration": 30}
        hit = s.ask_pick(s.ask_chunks(JAPANESE, 30, 40), "見積書はいつまでですか")
        self.assertTrue(hit and "見積書" in hit[0]["text"], hit)
        # 한국어로 물으면 겹치는 글자가 없다: 글을 고르게 뽑아 읽힌다
        self.assertIn("見積書", s.ask_context(rec, "견적서는 언제까지 보내나요?")["chunks"][0]["text"])
        self.assertEqual(s.ask_context(rec, "屋上庭園")["chunks"], [])                     # 그 언어로 물었는데 없으면 없는 내용이다
        self.assertEqual(s.ask_context({"script": "[00:00] 다음 회의는 금요일입니다. 견적서는 목요일까지 보내 주세요."}, "쿠폰?")["chunks"], [])

    def test_spread_reaches_the_end(self):
        chunks = [{"start": i, "end": i + 1, "text": "%03d " % i + "а" * 96} for i in range(200)]
        got = s.ask_spread(chunks, 2000)
        self.assertTrue(15 <= len(got) <= 20 and got[0]["start"] == 0 and got[-1]["start"] >= 180, [c["start"] for c in got])
        self.assertEqual(s.ask_spread(chunks[:3], 2000), chunks[:3])

    def test_words_with_marks_are_whole(self):
        lines = ["Le rapport de la société Bréval est prêt.", "La société Breval signe demain."]
        self.assertEqual([(x["from"], x["to"]) for x in s.suggest_fixes(lines, ["Bréval"])], [("Breval", "Bréval")])
        self.assertEqual(s.suggest_fixes(["La société est prête."], ["Sociable", "Soci"]), [])
        self.assertIn("Müller", s.extract_terms("Frau Müller\nMüller GmbH\n\"Müller\" kommt."))
        self.assertEqual(s.suggest_fixes(JAPANESE.split("\n"), ["달빛보드", "Moonboard"]), [])

    def test_hints_in_hangul_are_left_out_of_other_languages(self):
        self.assertEqual(s.merge_hotwords(["달빛보드", "Moonboard"], ["LG전자", "WARP"], "th"), "Moonboard WARP")
        self.assertEqual(s.merge_hotwords(["달빛보드", "Moonboard"], ["LG전자"], "en"), "달빛보드 Moonboard LG전자")      # 예전부터 있던 말은 그대로
        self.assertEqual(s.merge_hotwords(["달빛보드"], []), "달빛보드")

    def test_headings_in_other_letters(self):
        self.assertEqual(s.clean_heads(["Цель", "Итоги", "目标"]), ["Цель", "Итоги", "目标"])
        with self.assertRaises(s.UserError):
            s.clean_heads(["Цель", "Цель"])
        self.assertEqual(s._task_key("견적서 (2부) · ㅋㅋ"), "견적서2부")

    def test_documents_are_still_asked_for_in_korean(self):
        """받아쓴 글이 다른 언어여도 문서는 고른 언어(기본은 한국어)로 써 달라고 한다: 부탁의 말은 받아쓴 글의 언어에 따라 바뀌지 않는다."""
        ko, ja = ({"title": "회의", "date": "", "duration": 30, "script": x} for x in ("한국어 글", JAPANESE))
        self.assertEqual(s.prompt_doc("summary", ko, "본문", "받아쓴 글"), s.prompt_doc("summary", ja, "본문", "받아쓴 글"))
        self.assertIn("답은 한국어로", s.AI_SYSTEM)


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.calls = []
        real = s.FakeModel.transcribe

        def spy(self, audio, **kw):
            cls.calls.append(kw)
            return real(self, audio, **kw)
        cls.real, s.FakeModel.transcribe = real, spy
        cls.httpd = s.Server(("127.0.0.1", 0), s.Handler)
        cls.port = cls.httpd.server_address[1]
        s.PORT = cls.port
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        s.FakeModel.transcribe = cls.real
        cls.httpd.shutdown()

    def call(self, path, body=None):
        req = urllib.request.Request("http://127.0.0.1:%d%s" % (self.port, path), data=body, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def run_one(self, **q):
        code, r = self.call("/api/start?" + urllib.parse.urlencode(dict({"name": "회의.mp3"}, **q)), SHORT)
        self.assertEqual(code, 200, r)
        for _ in range(400):
            j = self.call("/api/state")[1]["job"]
            if j["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.assertEqual(j["status"], "done", j)
        return j, self.call("/api/record?id=" + j["record_id"])[1]

    def test_state_lists_languages(self):
        langs = self.call("/api/state")[1]["langs"]
        self.assertEqual(sorted(langs), sorted(s.MODELS))
        self.assertEqual(langs["fast"], list(s.LANG_NAMES) + ["auto"])
        self.assertEqual(sorted(langs["cohere"]), sorted(list(s.COHERE_LANGS) + ["auto"]))

    def test_the_language_reaches_the_engine(self):
        del self.calls[:]
        j, rec = self.run_one(lang="vi", quality="fast")
        self.assertEqual((self.calls[-1]["language"], j["lang"], j["engine_note"], rec["lang"], rec["quality"]), ("vi", "vi", "", "vi", "fast"))
        self.run_one(lang="auto", quality="accurate")
        self.assertIsNone(self.calls[-1]["language"])
        self.assertTrue(all(k["condition_on_previous_text"] is False and k["beam_size"] == 5 for k in self.calls))

    def test_the_engine_is_switched_with_a_note(self):
        del self.calls[:]
        j, rec = self.run_one(lang="th", quality="cohere")
        self.assertEqual((j["quality"], rec["quality"], rec["engine"], rec["lang"]), ("accurate", "accurate", "whisper", "th"))
        self.assertEqual(j["engine_note"], "Cohere는 태국어를 알아듣지 못해서 ‘정확하게’로 받아써요.")
        self.assertEqual(self.calls[-1]["language"], "th")

    def test_unknown_languages_are_refused(self):
        for lang in ("xx", "english", "my"):
            self.assertEqual(self.call("/api/start?name=a.mp3&lang=" + lang, SHORT)[0], 400, lang)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
