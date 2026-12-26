# -*- coding: utf-8 -*-
"""한 줄의 말한 사람만 바꾸기 시험 (POST /api/record/line-speaker, /undo): 그 줄과 그 문단의 조각만 바뀌는지, 내보내기와 AI가 읽는 글에
들어가는지, 참석자의 이름과 목소리 정보는 그대로인지, 새 사람, 되돌리기, 고친 글과 시간 표시를 끈 글, 잘못된 요청.

이름과 글과 벡터는 모두 지어낸 것이다. 진짜 모델은 쓰지 않는다. sorigul.py 는 임시 폴더에 복사해서 쓰므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_line_speaker.py   (끝에 "RESULT: n passed, m failed")
"""
import copy
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-linespk-"))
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

M = "test/v1"
SEGS = [
    {"start": 0.0, "end": 3.0, "text": " 오늘은 꽃집 이야기를 해요.", "spk": 1},
    {"start": 3.2, "end": 6.0, "text": " 봄 화분부터 볼게요.", "spk": 1},
    {"start": 7.0, "end": 9.0, "text": " 네, 좋아요.", "spk": 2},
    {"start": 9.5, "end": 13.0, "text": " 흙은 제가 금요일까지 살게요.", "spk": 1},
    {"start": 14.0, "end": 16.0, "text": " 비용은 제가 낼게요.", "spk": 3},
]
NAMES = {"1": "이하늘", "2": "박바다"}
VECS = {"model": M, "vecs": {"1": s.unit_vec([1, 0, 0]), "2": s.unit_vec([0, 1, 0]), "3": s.unit_vec([0, 0, 1])}}
SCRIPT = ("[00:00] 이하늘: 오늘은 꽃집 이야기를 해요. 봄 화분부터 볼게요.\n\n[00:07] 박바다: 네, 좋아요.\n\n"
          "[00:09] 이하늘: 흙은 제가 금요일까지 살게요.\n\n[00:14] 참석자 3: 비용은 제가 낼게요.\n")


def record(**more):
    rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
    rec = {"id": rid, "title": "꽃집 회의", "filename": "a.m4a", "created": time.time(), "date": "2026-12-26", "duration": 16,
           "segments": copy.deepcopy(SEGS), "docs": {}, "spk_names": dict(NAMES), "spk_auto": {"2": "박바다"}, "spk_voices": copy.deepcopy(VECS)}
    rec["script"] = s.to_text(rec["segments"], timestamps=True, names=rec["spk_names"])
    rec.update(more)
    return rec


def make(**more):
    rec = record(**more)
    s.save_record(rec)
    return rec["id"]


def lines(rid):
    return s.load_record(rid)["script"].split("\n")


def srt(rid):
    rec = s.timed_record(s.load_record(rid))
    return s.to_srt(rec["segments"], rec.get("spk_names"))


def text(rid):
    rec = s.timed_record(s.load_record(rid))
    return s.to_text(rec["segments"], timestamps=True, names=rec.get("spk_names"))


def change(rid, line, n=None, name=None):
    return s.set_line_speaker(rid, line, lines(rid)[line], n, name)


class OneLine(unittest.TestCase):
    def test_made_up_script(self):
        self.assertEqual(record()["script"], SCRIPT)

    def test_only_that_line_changes_everywhere(self):
        rid = make(marks=[7, 14])
        s.remember_voice("박바다", [0, 1, 0], M, rid)
        store = s.VOICES_PATH.read_bytes()
        before, old_srt = s.load_record(rid), srt(rid)
        rec, who = change(rid, 2, n=1)                      # 박바다의 하나뿐인 줄을 이하늘의 말로
        want = SCRIPT.replace("박바다: 네", "이하늘: 네")
        self.assertEqual((who, rec["script"]), (1, want))
        self.assertEqual(text(rid), want)                    # 앞뒤가 같은 사람이 되어도 문단은 붙지 않는다
        self.assertEqual(srt(rid), old_srt.replace("박바다: 네", "이하늘: 네"))
        self.assertEqual([x["spk"] for x in rec["segments"]], [1, 1, 1, 1, 3])
        # 이름과 목소리 정보는 그대로다
        for k in ("spk_names", "spk_auto", "spk_voices"):
            self.assertEqual(rec[k], before[k], k)
        self.assertEqual(s.VOICES_PATH.read_bytes(), store)
        self.assertEqual(rec["marks"], [7, 14])
        v = s.record_view(rec)
        self.assertEqual((v["speakers"], v["speaker_names"]), (2, [{"n": 1, "name": "이하늘"}, {"n": 3, "name": "참석자 3"}]))
        self.assertFalse(v["script_edited_loose"])
        s.forget_all_voices()

    def test_every_piece_of_the_paragraph(self):
        rid = make()
        rec, _ = change(rid, 0, n=3)
        self.assertEqual([x["spk"] for x in rec["segments"]], [3, 3, 2, 1, 3])
        self.assertEqual(srt(rid).count("참석자 3: "), 3)
        self.assertEqual(text(rid), SCRIPT.replace("이하늘: 오늘은", "참석자 3: 오늘은"))

    def test_new_person(self):
        rid = make()
        rec, who = change(rid, 4, name="정노을")
        self.assertEqual((who, rec["spk_names"]), (4, dict(NAMES, **{"4": "정노을"})))
        self.assertIn("[00:09] 정노을: 흙은 제가", rec["script"])
        self.assertIn("[00:00] 이하늘: 오늘은", rec["script"])
        self.assertEqual(sorted(s.record_voice_vecs(rec)[1]), [1, 2, 3])       # 새 사람에게는 목소리 정보가 없다
        with self.assertRaises(s.UserError):
            s.remember_speaker_voice(rid, 4)
        # 기본 이름이면 따로 적어 두지 않는다. 있는 사람의 이름이면 그 사람이다
        rid = make()
        rec, who = change(rid, 4, name="참석자 4")
        self.assertEqual((who, rec["spk_names"]), (4, NAMES))
        rec, who = change(rid, 4, name="박바다")
        self.assertEqual((who, [x["spk"] for x in rec["segments"]]), (2, [1, 1, 2, 2, 3]))

    def test_a_person_without_lines_comes_back(self):
        """하나뿐인 줄을 옮긴 사람의 번호는 새 사람에게 주지 않는다. 그 이름을 다시 적으면 이름과 목소리 정보 그대로 돌아온다."""
        rid = make()
        change(rid, 2, n=1)
        rec, who = change(rid, 6, name="정노을")
        self.assertEqual((who, s.record_view(rec)["speaker_voices"]), (4, [1]))
        rec, who = change(rid, 2, name="박바다")
        self.assertEqual((who, s.record_view(rec)["speaker_voices"]), (2, [1, 2]))
        self.assertEqual(s.record_view(rec)["speaker_auto"], [{"n": 2, "name": "박바다"}])

    def test_whole_speaker_rename_after_it(self):
        rid = make()
        change(rid, 4, n=3)
        rec = s.rename_speaker(rid, 1, "한구름")
        self.assertEqual(rec["script"], SCRIPT.replace("이하늘: 흙은", "참석자 3: 흙은").replace("이하늘: ", "한구름: "))
        self.assertEqual(text(rid), rec["script"])

    def test_goes_into_the_text_for_ai(self):
        rid = make()
        rec, _ = change(rid, 4, name="정노을")
        self.assertIn("정노을: 흙은 제가 금요일까지 살게요.", s.condense_script(rec["script"]))
        told, who = s.owner_context(rec, 10)                 # 할 일을 맡은 사람을 물을 때 보여 주는 글
        self.assertIn("정노을: 흙은", told)
        self.assertIn("정노을", who)


class Undo(unittest.TestCase):
    def test_restores_everything(self):
        rid = make()
        before, old = s.load_record(rid), (srt(rid), text(rid))
        for kw in ({"n": 1}, {"name": "정노을"}):
            change(rid, 2, **kw)
            self.assertNotEqual((srt(rid), text(rid)), old)
            rec = s.undo_line_speaker(rid)
            self.assertEqual((srt(rid), text(rid)), old)
            for k in ("script", "spk_names", "spk_auto", "spk_voices"):
                self.assertEqual(rec[k], before[k], k)
            self.assertEqual([x["spk"] for x in rec["segments"]], [1, 1, 2, 1, 3])
            self.assertNotIn("spk_undo", rec)
            with self.assertRaises(s.UserError):
                s.undo_line_speaker(rid)

    def test_not_after_other_changes(self):
        rid = make()
        change(rid, 2, n=1)
        s.rename_speaker(rid, 3, "정노을")
        now = s.load_record(rid)["script"]
        with self.assertRaises(s.UserError) as e:
            s.undo_line_speaker(rid)
        self.assertIn("그사이", str(e.exception))
        self.assertEqual(s.load_record(rid)["script"], now)

    def test_word_fix_undo_is_dropped(self):
        rid = make()
        s.apply_fixes(rid, [("꽃집", "화원")])
        self.assertTrue(s.record_view(s.load_record(rid))["can_undo_fix"])
        rec, _ = change(rid, 2, n=1)
        self.assertFalse(s.record_view(rec)["can_undo_fix"])
        self.assertIn("화원", rec["script"])

    def test_not_in_the_record_file(self):
        rid = make()
        change(rid, 2, n=1)
        self.assertIn("spk_undo", s.load_record(rid))
        self.assertIn("spk_undo", s.REC_FILE_SKIP)


class Edited(unittest.TestCase):
    def save(self, rid, script):
        def put(rec):
            old = rec["script"]
            rec["script"] = script
            s.keep_up(rec, old)
        return s.update_record(rid, put)

    def test_edited_words_stay(self):
        rid = make()
        self.save(rid, SCRIPT.replace("네, 좋아요.", "네, 아주 좋아요!").replace("흙은 제가", "모래는 제가"))
        rec, _ = change(rid, 2, n=3)
        self.assertIn("[00:07] 참석자 3: 네, 아주 좋아요!", rec["script"])
        self.assertEqual(text(rid), rec["script"])
        self.assertIn("참석자 3: 네, 아주 좋아요!", srt(rid))
        self.assertIn("모래는 제가", srt(rid))

    def test_without_time_stamps(self):
        rid = make()
        self.save(rid, s.to_text(SEGS, names=NAMES))
        self.assertTrue(lines(rid)[2].startswith("박바다: "))
        rec, _ = change(rid, 2, n=1)
        self.assertEqual(lines(rid)[2], "이하늘: 네, 좋아요.")
        self.assertEqual([x["spk"] for x in rec["segments"]], [1, 1, 1, 1, 3])
        self.assertFalse(rec["script_edited_loose"])

    def test_line_that_matches_no_piece(self):
        """시각을 바꾼 줄: 있는 사람으로는 글에서만 바꾸고(자막 파일은 그대로라고 알린다), 새 사람은 둘 곳이 없어 거절한다."""
        rid = make()
        self.save(rid, SCRIPT.replace("[00:07]", "[00:08]"))
        with self.assertRaises(s.UserError) as e:
            change(rid, 2, name="정노을")
        self.assertIn("있는 사람", str(e.exception))
        old = srt(rid)
        rec, _ = change(rid, 2, n=1)
        self.assertEqual(lines(rid)[2], "[00:08] 이하늘: 네, 좋아요.")
        self.assertEqual(srt(rid), old)
        self.assertTrue(s.record_view(rec)["script_edited_loose"])
        self.assertEqual(s.undo_line_speaker(rid)["script"], SCRIPT.replace("[00:07]", "[00:08]"))

    def test_record_of_an_older_version(self):
        """고친 글을 조각에 옮긴 적이 없는 예전 기록과, 줄바꿈이 CRLF 인 글."""
        rec = record(script=SCRIPT.replace("네, 좋아요.", "네, 정말 좋아요.").replace("\n", "\r\n"))
        s.save_record(rec)
        got, _ = s.set_line_speaker(rec["id"], 2, "[00:07] 박바다: 네, 정말 좋아요.", 1)
        self.assertIn("\r\n[00:07] 이하늘: 네, 정말 좋아요.\r\n", got["script"])
        self.assertIn("이하늘: 네, 정말 좋아요.", srt(rec["id"]))

    def test_name_inside_the_words_is_left_alone(self):
        segs = [dict(SEGS[0], text="박바다: 이렇게 적어요. 이하늘: 네."), dict(SEGS[2])]
        rid = make(segments=segs, script=s.to_text(segs, timestamps=True, names=NAMES))
        rec, _ = change(rid, 0, n=2)
        self.assertEqual(rec["script"].split("\n")[0], "[00:00] 박바다: 박바다: 이렇게 적어요. 이하늘: 네.")


class Refused(unittest.TestCase):
    def test_reasons(self):
        rid = make()
        for line, words, n in ((2, "[00:07] 박바다: 다른 글", 1), (99, "", 1), (-1, "", 1), (1, "", 1), (2, lines(rid)[2], 9)):
            with self.assertRaises(s.UserError, msg=(line, n)):
                s.set_line_speaker(rid, line, words, n)
        self.assertEqual(s.load_record(rid)["script"], SCRIPT)
        rid = make(script=SCRIPT.replace("박바다: ", ""))
        with self.assertRaises(s.UserError) as e:
            change(rid, 2, n=1)
        self.assertIn("표시가 없어요", str(e.exception))
        plain = [{k: v for k, v in x.items() if k != "spk"} for x in SEGS]
        rid = make(segments=plain, script=s.to_text(plain, timestamps=True))
        with self.assertRaises(s.UserError):
            change(rid, 0, n=1)
        doc = s.new_doc_record("지어낸 문서", s.clean_doc_pages([{"n": 1, "text": "참석자 1: 글"}]))
        with self.assertRaises(s.UserError):
            change(doc["id"], 0, n=1)

    def test_same_person_changes_nothing(self):
        rid = make()
        rec, who = change(rid, 2, n=2)
        self.assertEqual((who, rec["script"]), (2, SCRIPT))
        self.assertNotIn("spk_undo", rec)


# ---------------------------------------------------------------- API
class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        cls.base = "http://127.0.0.1:%d" % port
        cls.proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=dict(os.environ, SORIGUL_OLLAMA="http://127.0.0.1:9"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                if cls.call("/api/ping")[0] == 200:
                    return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait()

    @classmethod
    def call(cls, path, body=None, headers=None):
        data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(cls.base + path, data=data, headers=dict(headers or {}), method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                raw = r.read().decode("utf-8")
                return r.status, json.loads(raw) if raw.startswith("{") else raw
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def test_flow_and_exports(self):
        rid = make()
        old = {p: self.call("/api/record/%s?id=%s&ts=1" % (p, rid))[1] for p in ("text", "srt", "export.md", "share.html")}
        code, v = self.call("/api/record/line-speaker", {"id": rid, "line": 4, "text": lines(rid)[4], "name": " 정  노을 "})
        self.assertEqual((code, v["line_speaker"], v["speakers"]), (200, 4, 4))
        self.assertIn("[00:09] 정 노을: 흙은 제가", v["script"])
        self.assertNotIn("vecs", json.dumps(v))
        self.assertEqual(self.call("/api/record?id=" + rid)[1]["speaker_names"][3], {"n": 4, "name": "정 노을"})
        for p in old:
            now = self.call("/api/record/%s?id=%s&ts=1" % (p, rid))[1]
            self.assertEqual((now.count("정 노을") > 0, now.count("이하늘") < old[p].count("이하늘"), "박바다" in now), (True, True, True), p)
        code, v = self.call("/api/record/line-speaker/undo", {"id": rid})
        self.assertEqual((code, v["script"]), (200, SCRIPT))
        for p in old:
            self.assertEqual(self.call("/api/record/%s?id=%s&ts=1" % (p, rid))[1], old[p], p)
        self.assertEqual(self.call("/api/record/line-speaker/undo", {"id": rid}), (400, {"error": "되돌릴 것이 없어요."}))

    def test_validation(self):
        rid = make()
        good = {"id": rid, "line": 2, "text": lines(rid)[2], "n": 1}
        for bad in ({"line": "2"}, {"line": True}, {"line": None}, {"text": 3}, {"n": "1"}, {"n": True}, {"n": 1.5}):
            self.assertEqual(self.call("/api/record/line-speaker", dict(good, **bad)), (400, {"error": "요청이 올바르지 않아요."}), bad)
        for name in ("", "가" * 21, "가: 나", "[가]", 3, None):
            code, j = self.call("/api/record/line-speaker", {"id": rid, "line": 2, "text": good["text"], "name": name})
            self.assertEqual((code, "쌍점" in j.get("error", "")), (400, True), name)
        self.assertEqual(self.call("/api/record/line-speaker", dict(good, text="다른 글"))[0], 400)
        self.assertEqual(self.call("/api/record/line-speaker", b"{")[0], 400)
        self.assertEqual(self.call("/api/record/line-speaker", dict(good, id="20200101-000000-aaaaaa"))[0], 404)
        self.assertEqual(self.call("/api/record/line-speaker", dict(good, id="../x"))[0], 404)
        self.assertEqual(self.call("/api/record/line-speaker/undo", {"id": "20200101-000000-aaaaaa"})[0], 404)
        self.assertEqual(self.call("/api/record/line-speaker", good, {"Origin": "http://evil.example"})[0], 403)
        self.assertEqual(s.load_record(rid)["script"], SCRIPT)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=1, stream=sys.stdout).run(suite)
    bad = len(result.failures) + len(result.errors)
    print("RESULT: %d passed, %d failed" % (result.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
