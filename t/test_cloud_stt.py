# -*- coding: utf-8 -*-
"""클라우드 AI로 받아쓰기(구글, 본인 키) 시험: 긴 소리를 쉬는 곳에서 자르기와 시각 옮기기, 낱말 시각으로 조각 만들기, 올린 소리를 꼭 지우는지,
한도·붐빔·끊김·빈 답을 만났을 때, 키가 없으면 고를 수 없는지, 받아쓴 뒤의 일(말한 사람, 저절로 만드는 글, 내보내기)이 그대로 도는지, 키가 새지 않는지.

진짜 구글은 쓰지 않는다 (stub/fake_gemini.py). 소리는 시험이 만든 삐 소리이고, 글과 키는 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_cloud_stt.py   (끝에 "RESULT: n passed, m failed")
"""
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-cloud-stt-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY", "SORIGUL_CLOUD_URL", "SORIGUL_CLOUD_WAIT"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import numpy as np  # noqa: E402
import sorigul as s  # noqa: E402

REAL_PIECE = s.CLOUD_STT_PIECE
s.CLOUD_STT_PIECE, s.CLOUD_STT_SPLIT = 1500, 600      # 아래 시험은 자르고 나누는 법을 본다: 이 길이로 지어 둔 것이다 (실제로 쓰는 길이는 REAL_PIECE)

KEY = "test-key-0123456789"
SR = 16000
SAID = ["달빛보드", "시안을", "다시", "그려요.", "예산은", "김하늘", "님이", "확인해요."]      # 가짜 구글이 삐 소리마다 붙이는 낱말


def free_port():
    with socket.socket() as x:
        x.bind(("127.0.0.1", 0))
        return x.getsockname()[1]


def tone(sec, spans, level=0.3):
    """spans 의 시각에만 삐 소리가 나는 소리."""
    x = np.zeros(int(sec * SR), dtype=np.float32)
    for a, b in spans:
        i, j = int(a * SR), int(b * SR)
        x[i:j] = level * np.sin(np.arange(j - i, dtype=np.float32) * (2 * np.pi * 440 / SR))
    return x


def wav_bytes(x):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((x * 32767).astype("<i2").tobytes())
    return out.getvalue()


def talk(sec, start=0.0):
    """말하는 것처럼: 0.4초짜리 낱말이 0.6초마다, 네 낱말마다 1.2초 쉰다."""
    out, t = [], start
    while t + 0.4 < sec:
        for _ in range(4):
            if t + 0.4 < sec:
                out.append((round(t, 2), round(t + 0.4, 2)))
            t += 0.6
        t += 1.2
    return out


def answer(text, words, **more):
    """구글의 답 모양. words: [(낱말, 시작, 끝, 사람)]"""
    notes = [dict({"type": "word_info", "text": w, "start_offset": "%.3fs" % a, "end_offset": "%.3fs" % b}, **({"speaker": who} if who else {})) for w, a, b, who in words]
    return dict({"id": "interactions/x", "status": "completed", "steps": [{"id": "1", "type": "model_output", "content": [
        dict({"type": "text", "text": text}, **({"annotations": notes} if words else {}))]}]}, **more)


def texts(segs):
    return [x["text"] for x in segs]


class Google:
    """가짜 구글 하나."""
    def __init__(self):
        self.port = free_port()
        self.url = "http://127.0.0.1:%d" % self.port
        self.proc = subprocess.Popen([sys.executable, "-B", str(ROOT / "stub" / "fake_gemini.py"), str(self.port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                self.look()
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("the fake Google did not start")

    def set(self, **kw):
        urllib.request.urlopen(urllib.request.Request(self.url + "/_set", data=json.dumps(kw).encode("utf-8")), timeout=5).read()

    def look(self):
        with urllib.request.urlopen(self.url + "/_log", timeout=5) as r:
            return json.loads(r.read())

    def log(self):
        return self.look()["log"]

    def files(self):
        return self.look()["files"]

    def asks(self):
        return [json.loads(x["body"]) for x in self.log() if x["path"] == "/v1beta/interactions"]

    def stop(self):
        self.proc.terminate()
        self.proc.wait(timeout=5)


# ================================================================ 셈과 모양
class Cuts(unittest.TestCase):
    def test_short_sound_is_one_piece(self):
        self.assertEqual(s.cloud_cuts([0.2] * 14999, 0.0, 1499.9, s.CLOUD_STT_PIECE), [(0.0, 1499.9)])
        self.assertLessEqual(REAL_PIECE, 900)        # 20분쯤부터 낱말 시각이 끊겼다

    def test_cut_goes_to_the_longest_pause_in_the_last_minute(self):
        rms = [0.2] * 40000
        rms[14000:14100] = [0.0] * 100          # 10초 쉬지만 끝에서 100초 앞: 보지 않는다
        rms[14600:14604] = [0.001] * 4          # 0.4초
        rms[14800:14810] = [0.001] * 10         # 1초: 여기
        rms[14900:14902] = [0.0] * 2            # 0.2초: 낱말 안의 막힌 소리일 수 있다
        cuts = s.cloud_cuts(rms, 0.0, 4000.0, 1500)
        self.assertEqual(cuts[0], (0.0, 1480.5))
        self.assertEqual((cuts[-1][1], [a for a, _b in cuts[1:]]), (4000.0, [b for _a, b in cuts[:-1]]))      # 빈틈도 겹침도 없다
        self.assertTrue(all(0 < b - a <= 1500 for a, b in cuts))

    def test_noise_does_not_hide_the_pause(self):
        rng = np.random.default_rng(3)
        rms = list(0.2 + rng.random(20000) * 0.1)
        rms[14700:14708] = list(0.02 + rng.random(8) * 0.01)        # 바닥 잡음이 있는 쉬는 자리
        self.assertAlmostEqual(s.cloud_cuts(rms, 0.0, 2000.0, 1500)[0][1], 1470.4, delta=0.2)

    def test_no_pause_at_all(self):
        rng = np.random.default_rng(4)
        rms = list(0.2 + rng.random(20000) * 0.02)
        rms[14555] = 0.12
        a, b = s.cloud_cuts(rms, 0.0, 2000.0, 1500)[0]
        self.assertTrue(1440 <= b <= 1500)
        self.assertEqual(s.cloud_cuts([], 0.0, 2000.0, 1500), [(0.0, 1500.0), (1500.0, 2000.0)])

    def test_silent_pieces_are_not_sent(self):
        rms = [0.0] * 15000 + [0.1] * 5000
        todo = s.cloud_todo(rms, 0.0, 2000.0, 1500)
        self.assertEqual(todo, [x for x in s.cloud_cuts(rms, 0.0, 2000.0, 1500) if x[1] == 2000.0])

    def test_wav(self):
        x = tone(3, [(1, 2)])
        x[0], x[1] = 2.0, -2.0                  # 넘치는 값은 잘라 넣는다
        raw = bytes(s.CloudSound(x).wav(0, 2.5))
        with wave.open(io.BytesIO(raw)) as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()), (SR, 1, 2, 40000))
            pcm = np.frombuffer(w.readframes(40000), "<i2")
        self.assertEqual((len(raw), pcm[0], pcm[1]), (44 + 80000, 32767, -32767))
        self.assertLessEqual(int(np.abs(pcm[2:40000] - (x[2:40000] * 32767)).max()), 1)


class Segments(unittest.TestCase):
    def test_speaker_change_and_pause(self):
        text = "안녕하세요. 달빛보드 시안을 볼게요. “네, 화요일까지 드릴게요.” 좋아요."
        words = [("안녕하세요.", 0.1, 0.5, "spk_1"), ("달빛보드", 0.6, 1, "spk_1"), ("시안을", 1, 1.2, "spk_1"), ("볼게요.", 1.2, 1.6, "spk_1"),
                 ("네,", 1.7, 1.9, "spk_2"), ("화요일까지", 2, 2.5, "spk_2"), ("드릴게요.", 2.5, 3, "spk_2"), ("좋아요", 3.8, 4.4, "spk_2")]
        segs = s.cloud_segments(answer(text, words), 2, 100.0, 110.0)
        self.assertEqual(segs, [
            {"start": 100.1, "end": 101.6, "text": "안녕하세요. 달빛보드 시안을 볼게요.", "gspk": "2:spk_1"},
            {"start": 101.7, "end": 103.0, "text": "“네, 화요일까지 드릴게요.”", "gspk": "2:spk_2"},        # 여는 따옴표는 뒤의 말에
            {"start": 103.8, "end": 104.4, "text": "좋아요.", "gspk": "2:spk_2"}])

    def test_spacing_is_googles_own(self):
        text = "그럴 수밖에 없죠 .  달빛보드2.0 은\n3만5천 원이에요"
        words = [("그럴", 0, .3, ""), ("수밖에", .3, .6, ""), ("없죠", .6, .9, ""), ("달빛보드2.0", 1, 1.5, ""), ("은", 1.5, 1.6, ""), ("35,000", 1.7, 2.2, ""), ("원이에요", 2.2, 2.6, "")]
        segs = s.cloud_segments(answer(text, words), 1, 0, 10)
        self.assertEqual(texts(segs), ["그럴 수밖에 없죠 . 달빛보드2.0 은 3만5천 원이에요"])      # 글에 없는 낱말(35,000)이 있어도 글은 그대로
        self.assertEqual((segs[0]["start"], segs[0]["end"], "gspk" in segs[0]), (0, 2.6, False))

    def test_no_spaces_between_words(self):
        segs = s.cloud_segments(answer("予算を確認します。来週です。", [("予算", 0, .4, "a"), ("を", .4, .5, "a"), ("確認", .5, .9, "a"), ("します", .9, 1.2, "a"), ("来週", 2.5, 2.9, "a"), ("です", 2.9, 3.1, "a")]), 1, 0, 9)
        self.assertEqual(texts(segs), ["予算を確認します。", "来週です。"])

    def test_long_talk_breaks_at_sentences_and_never_grows_too_long(self):
        words, t = [], 0.0
        for i in range(60):
            words.append(("낱말%d%s" % (i, "." if i % 10 == 9 else ""), t, t + 0.4, "spk_1"))
            t += 0.5
        segs = s.cloud_segments(answer(" ".join(w[0] for w in words), words), 1, 0, 60)
        self.assertTrue(all(x["text"].endswith(".") for x in segs))
        self.assertTrue(2 <= len(segs) <= 6, len(segs))
        words = [("가나다라마바사%d" % i, i * 0.5, i * 0.5 + 0.45, "") for i in range(300)]        # 마침표가 없는 말
        whole = " ".join(w[0] for w in words)
        segs = s.cloud_segments(answer(whole, words), 1, 0, 200)
        self.assertEqual(" ".join(texts(segs)), whole)
        self.assertTrue(all(len(x["text"]) <= s.CLOUD_SEG_HARD[1] and x["end"] - x["start"] <= s.CLOUD_SEG_HARD[0] + 0.01 for x in segs))

    def test_without_word_times(self):
        segs = s.cloud_segments(answer("하나입니다. 둘입니다. 셋입니다.", []), 3, 1000, 1030)
        self.assertEqual(texts(segs), ["하나입니다.", "둘입니다.", "셋입니다."])
        self.assertEqual((segs[0]["start"], segs[-1]["end"]), (1000, 1030))
        self.assertTrue(all(a["end"] == b["start"] for a, b in zip(segs, segs[1:])) and not any("gspk" in x for x in segs))

    def test_several_blocks_some_without_times(self):
        data = answer("처음 말이에요.", [("처음", 1, 1.5, "spk_1"), ("말이에요.", 1.5, 2, "spk_1")])
        data["steps"].insert(0, {"type": "thought", "content": [{"type": "text", "text": "생각하는 글"}]})
        data["steps"][1]["content"].append({"type": "text", "text": "시각 없는 말이에요."})
        data["steps"].append({"type": "model_output", "content": [{"type": "text", "text": "끝 말.", "annotations": [
            {"type": "word_info", "text": "끝", "start_offset": 8, "end_offset": 8.5}, {"text": "말.", "start_offset": {"seconds": 8, "nanos": 500000000}, "end_offset": "9"}]}]})
        self.assertEqual([(x["start"], x["end"], x["text"]) for x in s.cloud_segments(data, 1, 0, 10)],
                         [(1, 2, "처음 말이에요."), (2, 8, "시각 없는 말이에요."), (8, 9, "끝 말.")])

    def test_times_that_stop_halfway(self):
        tail = " ".join("뒤에 남은 말 %d번입니다." % i for i in range(30))
        segs = s.cloud_segments(answer("앞의 말. " + tail, [("앞의", 0, 1, "spk_1"), ("말.", 1, 2, "spk_1")]), 1, 0, 100)
        # 낱말 시각이 끊긴 뒤의 글은 버린다: 진짜 구글이 거기서부터 없는 말을 지어냈다. 그 자리의 소리는 다시 받아쓰게 한다 (test_answer_that_stops_early)
        self.assertEqual((texts(segs), segs[-1]["end"]), (["앞의 말."], 2))

    def test_odd_answers(self):
        for data in ({}, {"steps": None}, {"steps": [None, 3, {"type": "model_output"}, {"type": "model_output", "content": [None, 5, {"type": "text"}, {"type": "image", "text": "x"}]}]}):
            self.assertEqual(s.cloud_segments(data, 1, 0, 10), [], data)
        self.assertEqual(texts(s.cloud_segments({"outputs": [{"type": "text", "text": "예전 모양의 답."}]}, 1, 0, 10)), ["예전 모양의 답."])
        segs = s.cloud_segments(answer("뒤로 가는 시각 표", [("뒤로", 5, 6, "s 1!"), ("가는", 3, 4, "s 1!"), ("시각", 99, 120, "s 1!"), ("표", 50, 51, "s 1!")]), 1, 0, 10)
        self.assertTrue(all(0 <= x["start"] <= x["end"] <= 10 for x in segs) and [x["start"] for x in segs] == sorted(x["start"] for x in segs))
        self.assertEqual(segs[0]["gspk"], "1:s1")

    def test_seconds(self):
        for v, want in ((12.5, 12.5), (3, 3.0), ("12.300s", 12.3), ("12.3", 12.3), (" 4 s ", 4.0), ({"seconds": "2", "nanos": 5e8}, 2.5), (None, None), ("", None), ("1:02", None), (True, None), (-1, None), ({"seconds": "x"}, None), (float("nan"), None)):
            self.assertEqual(s.cloud_sec(v), want, v)


class Rules(unittest.TestCase):
    def test_what_is_asked(self):
        body = s.cloud_stt_ask("https://x/files/a", "ko-KR")
        self.assertEqual(body, {"model": "gemini-3.5-transcribe", "input": [{"type": "audio", "uri": "https://x/files/a", "mime_type": "audio/wav"}], "store": False,
                                "generation_config": {"transcription_config": {"mode": {"type": "verbatim", "diarization_mode": "speaker", "timestamp_granularities": ["word"]}, "language_codes": ["ko-KR"]}}})
        self.assertNotIn("language_codes", s.cloud_stt_ask("u", "")["generation_config"]["transcription_config"])
        self.assertEqual({k: s.CLOUD_STT_LANGS.get(k, "") for k in ("ko", "en", "ja", "zh", "th", "auto")}, {"ko": "ko-KR", "en": "en-US", "ja": "ja-JP", "zh": "", "th": "", "auto": ""})

    def test_where_the_sound_may_go(self):
        good = "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=abc&upload_protocol=resumable"
        self.assertTrue(s.cloud_upload_ok(good))
        for bad in (None, "", 3, "http" + good[5:], good.replace("googleapis.com", "googleapis.com.evil.example"), good.replace("https://", "https://a@"), good.replace("/upload/", "/v1beta/"),
                    "https://evil.example/upload/v1beta/files", good.replace(".com/", ".com:444/"), good + "\r\nX: y", good + " z", "//evil.example/upload/", "/upload/v1beta/files"):
            self.assertFalse(s.cloud_upload_ok(bad), bad)
        os.environ["SORIGUL_CLOUD_URL"] = "http://127.0.0.1:81"
        self.assertTrue(s.cloud_upload_ok("http://127.0.0.1:81/upload/x") and not s.cloud_upload_ok(good) and not s.cloud_upload_ok("http://127.0.0.1:82/upload/x"))
        os.environ.pop("SORIGUL_CLOUD_URL")

    def test_failed_answers(self):
        self.assertEqual(s.cloud_failed({"errors": [{"code": 503, "message": "m"}]})[0], 503)
        self.assertEqual(s.cloud_failed({"errors": [{"code": "429"}]})[0], 429)
        self.assertEqual(s.cloud_failed({"errors": [{"code": "resource_exhausted"}]})[0], 429)
        self.assertEqual(s.cloud_failed({"error": {"status": "NOT_FOUND"}})[0], 404)
        self.assertEqual((s.cloud_failed({"status": "failed"})[0], s.cloud_failed({"errors": ["x", {"code": 13}]})[0]), (599, 599))

    def test_still_working_answers(self):
        self.assertEqual(s.cloud_answer_path({"id": "interactions/a-1_b", "status": "in_progress"}), "/v1beta/interactions/a-1_b")
        self.assertEqual(s.cloud_answer_path({"id": "a1", "status": "in_progress"}), "/v1beta/interactions/a1")
        for bad in ({"id": "a1", "status": "completed"}, {"id": "../files/x", "status": "in_progress"}, {"status": "in_progress"}, {"id": "a?b", "status": "in_progress"}):
            self.assertEqual(s.cloud_answer_path(bad), "")

    def test_never_swapped_into(self):
        for lang in list(s.LANG_NAMES) + ["auto"]:
            for q in s.MODELS:
                self.assertIn(s.fit_engine(lang, q)[0], s.MODELS)           # 다른 방식에서 클라우드로 저절로 바뀌지 않는다
            self.assertEqual(s.fit_engine(lang, "cloud"), ("cloud", ""))
        self.assertEqual([s.engine_of(q) for q in ("accurate", "fast", "cohere", "cloud", "x", "")], ["whisper", "whisper", "cohere", "cloud", "", ""])


# ================================================================ 가짜 구글과 주고받기 (서버 없이)
class Talk(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.g = Google()
        os.environ["SORIGUL_CLOUD_URL"] = cls.g.url
        cls.scale, s.CLOUD_WAIT_SCALE = s.CLOUD_WAIT_SCALE, 0.001
        s.save_cloud_key(KEY)

    @classmethod
    def tearDownClass(cls):
        s.CLOUD_WAIT_SCALE = cls.scale
        os.environ.pop("SORIGUL_CLOUD_URL")
        s.save_cloud_key("")
        cls.g.stop()

    def setUp(self):
        self.g.set()

    def hear(self, x, lang="ko", want=None):
        """소리를 받아쓴다. want 를 주면 그 말로 실패해야 한다. 어느 때든 올린 소리는 남지 않는다."""
        job, self.notes = s.Job("가.wav", Path("/nonexistent"), lang, "cloud"), []
        keep = job.set

        def note(**kw):
            self.notes += [kw["note"]] if kw.get("note") else []
            keep(**kw)
        job.set = note
        if want is None:
            s.cloud_stt(job, s.CloudSound(x))
        else:
            with self.assertRaises(s.UserError) as e:
                s.cloud_stt(job, s.CloudSound(x))
            self.assertEqual(str(e.exception), want)
        self.assertEqual([f["name"] for f in self.g.files() if not f["deleted"]], [])
        self.assertEqual(job.note, "")
        return job

    def test_one_short_piece(self):
        spans = [(1.0, 1.4), (1.6, 2.0), (2.2, 2.6), (2.8, 3.2), (5.0, 5.4), (5.6, 6.0), (6.2, 6.6), (6.8, 7.2), (9.0, 9.4)]
        job = self.hear(tone(12, spans))
        self.assertEqual([(x["start"], x["end"], x["text"], x["gspk"]) for x in job.segments], [
            (1.0, 3.2, "달빛보드 시안을 다시 그려요.", "1:spk_1"), (5.0, 7.2, "예산은 김하늘 님이 확인해요.", "1:spk_1"), (9.0, 9.4, "달빛보드", "1:spk_2")])
        log, files = self.g.log(), self.g.files()
        self.assertEqual([(x["method"], x["path"].split("?")[0]) for x in log], [("POST", "/upload/v1beta/files"), ("POST", "/upload/v1beta/files"), ("POST", "/v1beta/interactions"), ("DELETE", "/v1beta/files/made-up-1")])
        self.assertEqual(files, [{"name": "files/made-up-1", "bytes": 44 + 12 * SR * 2, "wav": True, "rate": SR, "channels": 1, "width": 2, "seconds": 12.0, "deleted": True}])
        self.assertEqual(json.loads(log[0]["body"]), {"file": {"display_name": "sound"}})          # 녹음의 이름은 보내지 않는다
        self.assertEqual(log[0]["headers"]["x-goog-upload-header-content-length"], str(44 + 12 * SR * 2))
        ask = self.g.asks()[0]
        self.assertIs(ask["store"], False)
        self.assertEqual((ask["input"][0]["uri"], ask["generation_config"]["transcription_config"]["language_codes"]), ("https://generativelanguage.googleapis.com/v1beta/files/made-up-1", ["ko-KR"]))
        self.assertEqual(self.notes, [s.CLOUD_STT_UP, s.CLOUD_STT_HEAR])

    def test_key_only_in_the_header(self):
        self.hear(tone(5, [(1, 2)]))
        for x in self.g.log():
            self.assertNotIn(KEY, x["path"] + x["body"] + json.dumps({k: v for k, v in x["headers"].items() if k != "x-goog-api-key"}))
            sent = x["headers"].get("x-goog-api-key")
            self.assertEqual(sent, None if "upload_id=" in x["path"] else KEY, x["path"])       # 알려 준 주소로는 소리만 보내고 키는 보내지 않는다
        self.assertNotIn(KEY, s.LOG_PATH.read_text(encoding="utf-8"))

    def test_long_sound_is_cut_and_the_times_fit(self):
        spans = talk(55 * 60 - 3, 0.5)
        job = self.hear(tone(55 * 60, spans))
        files = self.g.files()
        self.assertEqual(len(files), 3)
        self.assertTrue(all(f["wav"] and f["rate"] == SR and f["channels"] == 1 and f["seconds"] <= 1500 for f in files))
        self.assertAlmostEqual(sum(f["seconds"] for f in files), 55 * 60, delta=0.01)
        self.assertEqual({x["gspk"].split(":")[0] for x in job.segments}, {"1", "2", "3"})
        starts = {a for a, _b in spans}
        heads = [x["start"] for x in job.segments]
        self.assertEqual(heads, sorted(heads))
        self.assertTrue(all(min(abs(a - t) for a in starts) <= 0.06 for t in heads[::7] + heads[-3:]))       # 뒤 조각의 시각도 녹음 전체의 시각이다
        self.assertAlmostEqual(job.segments[-1]["end"], spans[-1][1], delta=0.06)
        self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans))                     # 자른 곳에서 낱말이 없어지거나 겹치지 않는다
        self.assertEqual(self.notes[::2], ["%d조각 가운데 %d번째: %s" % (3, i, s.CLOUD_STT_UP) for i in (1, 2, 3)])
        self.assertEqual(job.progress, 0.999)

    def test_languages(self):
        for lang, want in (("en", ["en-US"]), ("ja", ["ja-JP"]), ("th", None), ("auto", None)):
            self.g.set()
            self.hear(tone(4, [(1, 2)]), lang)
            self.assertEqual(self.g.asks()[0]["generation_config"]["transcription_config"].get("language_codes"), want, lang)

    def test_refused_language_is_asked_again_without_it(self):
        self.g.set(stt_lang=True)
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.assertEqual([x["generation_config"]["transcription_config"].get("language_codes") for x in self.g.asks()], [["ko-KR"], None])

    def test_waits_for_the_free_limit(self):
        self.g.set(rate=2, delay="7s")
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.assertEqual((len(self.g.asks()), len(self.g.files()), s.CLOUD_WAIT_NOTE in self.notes), (3, 1, True))      # 소리는 다시 올리지 않는다
        self.g.set(rate=99)
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_QUOTA)
        self.assertEqual(len(self.g.asks()), s.CLOUD_WAITS + 1)

    def test_day_limit(self):
        self.g.set(day=True)
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_QUOTA)
        self.assertEqual(len(self.g.asks()), 1)

    def test_busy(self):
        self.g.set(busy=2, up_busy=1)
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.assertIn(s.CLOUD_BUSY_NOTE, self.notes)
        self.g.set(busy=99)
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_BUSY)
        self.assertEqual(len(self.g.asks()), s.CLOUD_STT_TRIES + 1)
        self.g.set(up_busy=99)
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_BUSY)
        self.assertEqual((len(self.g.asks()), self.g.files()), (0, []))

    def test_key_without_the_model(self):
        for knob in ({"gone": [s.CLOUD_STT_MODEL]}, {"forbidden": [s.CLOUD_STT_MODEL]}, {"zero": [s.CLOUD_STT_MODEL]}):
            self.g.set(**knob)
            self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_NO_MODEL)
            self.assertEqual(len(self.g.asks()), 1, knob)

    def test_refused_key(self):
        self.g.set(key="another-key-000000")
        job = self.hear(tone(4, [(1, 2)]), want=s.CLOUD_BAD_KEY)
        self.assertEqual((len(self.g.log()), job.segments), (1, []))        # 소리는 보내지 않았다

    def test_no_word_times(self):
        self.g.set(stt_plain=True, stt_say=[["하나입니다. 둘입니다.", []]])
        self.assertEqual([(x["start"], x["end"], x["text"]) for x in self.hear(tone(10, [(1, 9)])).segments], [(0.0, 5.45, "하나입니다."), (5.45, 10.0, "둘입니다.")])

    def test_empty_answers(self):
        self.g.set(stt_empty=1)
        self.assertEqual(texts(self.hear(tone(60, [(1, 50)])).segments), ["달빛보드"])      # 한 번은 다시 물어본다
        self.g.set(stt_empty=9)
        self.hear(tone(60, [(1, 50)]), want=s.CLOUD_STT_EMPTY)
        self.assertEqual(len(self.g.asks()), 2)
        self.g.set(stt_empty=9)
        self.hear(tone(60, [(1, 2)]), want=s.CLOUD_STT_NOTHING)             # 소리가 거의 없는 녹음

    def test_silence_is_not_sent(self):
        self.hear(tone(30, []), want=s.CLOUD_STT_NOTHING)
        self.assertEqual(self.g.log(), [])

    def test_one_failed_piece_fails_the_whole(self):
        self.g.set(stt_states=["completed", "failed", "failed", "failed", "failed"], stt_errors=[{"code": 13, "message": "made up"}])
        self.hear(tone(1800, talk(1790)), want=s.CLOUD_STT_FAILED)
        self.assertEqual(len(self.g.asks()), 1 + s.CLOUD_STT_TRIES + 1)

    def test_failed_once_is_asked_again(self):
        self.g.set(stt_states=["failed"], stt_errors=[{"code": 503, "message": "overloaded"}])
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.g.set(stt_states=["failed"], stt_errors=[{"code": 400, "message": "blocked by safety filters"}])
        self.hear(tone(4, [(1, 2)]), "auto", want=s.CLOUD_STT_BLOCKED)
        self.g.set(stt_states=["failed"], stt_errors=[{"code": "RESOURCE_EXHAUSTED", "message": "limit: 0"}])
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_NO_MODEL)

    def test_answer_that_stops_early(self):
        # 진짜 구글이 긴 조각에서 한 일: 끝났다고 하면서 낱말 시각은 도중까지만 주고, 그 뒤로는 시각 없는 글(없는 말까지)을 이어 붙였다
        spans = [(t, t + 0.4) for t in range(1, 290)]
        head = [[SAID[i % len(SAID)], a, b, "spk_1"] for i, (a, b) in enumerate(spans) if b <= 100]
        made_up = " ".join("없는 말을 지어낸 문장 %d번입니다." % i for i in range(40))
        self.g.set(stt_say=[[" ".join(w[0] for w in head) + " " + made_up, head]])
        job = self.hear(tone(300, spans))
        files = self.g.files()
        self.assertEqual(len(files), 2)
        self.assertAlmostEqual(files[1]["seconds"], 300 - 99.4, delta=0.1)      # 받아쓰지 못한 뒷부분만 다시 올린다
        said = " ".join(x["text"] for x in job.segments)
        self.assertNotIn("지어낸", said)
        self.assertEqual(len(said.split()), len(spans))                         # 낱말 하나도 빠지거나 겹치지 않는다
        self.assertAlmostEqual(job.segments[-1]["end"], spans[-1][1], delta=0.06)
        self.assertEqual([x["start"] for x in job.segments], sorted(x["start"] for x in job.segments))

    def test_quiet_tail_is_not_asked_again(self):
        spans = [(t, t + 0.4) for t in range(1, 100)]
        self.hear(tone(300, spans))                                             # 뒤 200초에는 소리가 없다
        self.assertEqual(len(self.g.files()), 1)
        # 소리는 있는데 말이 없는 뒷부분(음악, 소음): 한 번만 더 물어보고, 빈 답이면 그대로 둔다
        noise = spans + [(t, t + 0.4) for t in range(150, 290)]
        head = [[SAID[i % len(SAID)], a, b, "spk_1"] for i, (a, b) in enumerate(spans)]
        self.g.set(stt_say=[[" ".join(w[0] for w in head), head]], stt_empty=0)
        self.g.set(stt_say=[[" ".join(w[0] for w in head), head], ["", []]])
        job = self.hear(tone(300, noise))
        self.assertEqual(len(self.g.files()), 2)
        self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans))

    def test_thin_piece_is_asked_again_in_halves(self):
        # 진짜 구글이 한 일: 10분 조각 하나를 "끝났다"면서 거의 비워서 돌려줬다. 다른 조각에 견줘 글이 유난히 적으면 둘로 나눠 다시 받아쓰게 한다
        spans = [(t, t + 0.8) for t in range(1, 1199)]
        keep, span = s.CLOUD_STT_PIECE, s.CLOUD_STT_THIN_SPAN
        s.CLOUD_STT_PIECE, s.CLOUD_STT_THIN_SPAN = 300, 60
        try:
            sound = tone(1200, spans)
            cuts = s.cloud_todo(s.CloudSound(sound).rms(), 0.0, 1200.0, 300)
            a3, b3 = cuts[2]
            inside = sum(1 for x, _y in spans if a3 <= x < b3)
            end = b3 - a3 - 1.5
            few = [[SAID[0], 1.0, 1.4, "spk_1"], [SAID[1], end, end + 0.4, "spk_1"]]      # 세 번째 조각: 처음과 끝의 두 낱말만
            self.assertTrue(len(cuts) >= 4 and inside > 60)
            self.g.set(stt_say=[None, None, [" ".join(w[0] for w in few), few]])
            job = self.hear(sound)
            files = self.g.files()
            self.assertEqual(len(files), len(cuts) + 2)                         # 다시 한 두 조각이 더 올라간다
            self.assertAlmostEqual(files[-2]["seconds"] + files[-1]["seconds"], b3 - a3, delta=0.5)
            self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans))
            self.assertEqual([x["start"] for x in job.segments], sorted(x["start"] for x in job.segments))
            # 나눈 앞쪽 반이 또 거의 비어 오면 그 반쪽을 한 번 더 나눈다
            self.g.set(stt_say=[None, None, [" ".join(w[0] for w in few), few]] + [None] * (len(cuts) - 3) + [[SAID[0], [[SAID[0], 1.0, 1.4, "spk_1"]]]])
            job = self.hear(sound)
            self.assertEqual(len(self.g.files()), len(cuts) + 4)
            self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans))
            self.assertEqual([x["start"] for x in job.segments], sorted(x["start"] for x in job.segments))
            # 다시 해도 나아지지 않으면 처음 것을 둔다 (말이 정말 적은 곳)
            self.g.set(stt_say=[None, None, [" ".join(w[0] for w in few), few]] + [None] * (len(cuts) - 3) + [["", []], ["", []]])
            job = self.hear(sound)
            self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans) - inside + 2)
            # 다시 하는 것이 안 돼도 받아쓰기는 끝난다
            self.g.set(stt_say=[None, None, [" ".join(w[0] for w in few), few]], stt_states=["completed"] * len(cuts) + ["failed"] * 9)
            job = self.hear(sound)
            self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans) - inside + 2)
        finally:
            s.CLOUD_STT_PIECE, s.CLOUD_STT_THIN_SPAN = keep, span

    def test_answer_cut_short_is_asked_in_halves(self):
        self.g.set(stt_states=["incomplete"])
        spans = talk(1190)
        job = self.hear(tone(1200, spans))
        self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans))
        self.assertAlmostEqual(job.segments[-1]["end"], spans[-1][1], delta=0.06)
        files = self.g.files()
        self.assertEqual((len(files), files[0]["seconds"]), (3, 1200.0))
        self.assertAlmostEqual(files[1]["seconds"] + files[2]["seconds"], 1200, delta=0.01)
        self.assertTrue(all(500 < f["seconds"] < 700 for f in files[1:]))
        self.g.set(stt_states=["incomplete"])
        self.hear(tone(60, [(1, 50)]), want=s.CLOUD_STT_FAILED)             # 더 나눌 수 없을 만큼 짧으면 받아쓰다 만 글로 기록을 만들지 않는다

    def test_still_working(self):
        self.g.set(stt_states=["in_progress"])
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.assertEqual([x["method"] for x in self.g.log() if x["path"].startswith("/v1beta/interactions")], ["POST", "GET", "GET"])

        self.g.set(stt_states=["in_progress"], stt_gone=True)       # 다시 물어볼 수 없으면 새로 부탁한다
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.assertEqual(len(self.g.asks()), 2)

    def test_refused_as_too_long_is_cut_shorter(self):
        self.g.set(stt_max=700)
        spans = talk(1190)
        job = self.hear(tone(1200, spans), "auto")
        self.assertEqual(sum(len(x["text"].split()) for x in job.segments), len(spans))
        self.assertEqual(len(self.g.files()), 3)
        self.g.set(stt_max=10)
        self.hear(tone(60, [(1, 50)]), want=s.CLOUD_STT_FAILED)

    def test_file_not_ready_yet(self):
        self.g.set(file_wait=3)
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.assertEqual([x["method"] for x in self.g.log() if x["path"].startswith("/v1beta/files/")], ["GET", "GET", "GET", "DELETE"])
        self.g.set(file_state="FAILED")
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_FAILED)
        self.assertEqual((len(self.g.asks()), len(self.g.files())), (0, s.CLOUD_STT_TRIES + 1))

    def test_connection_lost(self):
        self.g.set(stt_cut=1, up_cut=1)
        self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
        self.g.set(stt_cut=99)
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_LOST)
        self.g.set(up_cut=99)
        self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_OFFLINE)
        os.environ["SORIGUL_CLOUD_URL"] = "http://127.0.0.1:%d" % free_port()
        try:
            self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_OFFLINE)
        finally:
            os.environ["SORIGUL_CLOUD_URL"] = self.g.url

    def test_no_answer_in_time(self):
        wait, s.CLOUD_STT_WAIT = s.CLOUD_STT_WAIT, 0.4
        try:
            self.g.set(stt_holds=[2])
            self.assertEqual(texts(self.hear(tone(4, [(1, 2)])).segments), ["달빛보드"])
            self.g.set(stt_holds=[2, 2])
            self.assertEqual(len(self.hear(tone(700, talk(690))).segments) > 10, True)
            self.assertEqual(len(self.g.files()), 3)            # 거듭 오지 않으면 반으로 나눠 다시 한다
        finally:
            s.CLOUD_STT_WAIT = wait

    def test_odd_upload_address(self):
        for url in ("http://127.0.0.1:%d/upload/v1beta/files?upload_id=x" % free_port(), "https://evil.example/upload/v1beta/files?upload_id=x", self.g.url + "/v1beta/files", ""):
            self.g.set(up_url=url)
            self.hear(tone(4, [(1, 2)]), want=s.CLOUD_STT_FAILED)
            self.assertEqual(len(self.g.log()), 1, url)         # 첫 부름뿐: 소리는 아무 데로도 나가지 않았다

    def stopped(self, x, when):
        """받아쓰다가 when 이 참이 되면 그만하기를 누른다. 멈추는 데 걸린 시간(초)."""
        job, got = s.Job("가.wav", Path("/nonexistent"), "ko", "cloud"), []

        def run():
            try:
                s.cloud_stt(job, s.CloudSound(x))
            except BaseException as e:
                got.append(e)
        th = threading.Thread(target=run)
        th.start()
        end = time.time() + 20
        while not when() and time.time() < end:
            time.sleep(0.02)
        t = time.time()
        job.stop()
        th.join(20)
        self.assertIsInstance(got[0], s.Cancelled)
        return time.time() - t

    def test_cancel_deletes_the_upload(self):
        self.g.set(stt_hold=6)
        self.assertLess(self.stopped(tone(4, [(1, 2)]), lambda: self.g.asks()), 3)              # 답을 기다리는 중
        self.assertEqual([f["deleted"] for f in self.g.files()], [True])
        self.g.set(up_hold=1.5)
        self.stopped(tone(4, [(1, 2)]), lambda: self.g.files())                                 # 다 올리고 이름을 받기 전
        self.assertEqual(([f["deleted"] for f in self.g.files()], self.g.asks()), ([True], []))
        s.CLOUD_WAIT_SCALE = 1
        try:
            self.g.set(rate=9, delay="60s")
            self.assertLess(self.stopped(tone(4, [(1, 2)]), lambda: self.g.asks()), 3)          # 무료 한도 때문에 기다리는 중
        finally:
            s.CLOUD_WAIT_SCALE = 0.001
        self.assertEqual([f["deleted"] for f in self.g.files()], [True])

    def test_key_removed_halfway(self):
        self.g.set(stt_hold=1.5)
        got = []

        def run():
            try:
                self.hear(tone(1800, talk(1790)))
            except s.UserError as e:
                got.append(str(e))
        th = threading.Thread(target=run)
        th.start()
        end = time.time() + 20
        while not self.g.asks() and time.time() < end:
            time.sleep(0.02)
        s.save_cloud_key("")
        th.join(30)
        s.save_cloud_key(KEY)
        self.assertEqual(got, [s.CLOUD_NO_KEY])
        self.assertEqual([f["deleted"] for f in self.g.files()], [True])        # 올릴 때의 키로 지웠다


# ================================================================ 진짜 서버로 처음부터 끝까지
class Server:
    def __init__(self, google, wait="0.002"):
        self.g, self.wait = google, wait
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.records = self.dir / "Sorigul" / "기록"
        self.oport, self.sent = free_port(), []
        self.ollama = subprocess.Popen([sys.executable, "-B", str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.up()

    def up(self):
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport, SORIGUL_CLOUD_URL=self.g.url, SORIGUL_CLOUD_WAIT=self.wait,
                   SORIGUL_FAKE_SPEAKERS="ready", PATH="/nonexistent")
        self.proc = subprocess.Popen([sys.executable, "-B", str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(self.port)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(150):
            try:
                urllib.request.urlopen(self.base + "/api/ping", timeout=5).read()
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("the server did not start")

    def down(self):
        self.proc.kill()
        self.proc.wait(timeout=5)

    def stop(self):
        self.down()
        self.ollama.terminate()
        self.ollama.wait(timeout=5)

    def call(self, method, path, body=None):
        data = None if method == "GET" else body if isinstance(body, bytes) else json.dumps(body or {}).encode("utf-8")
        try:
            r = urllib.request.urlopen(urllib.request.Request(self.base + path, data=data, method=method), timeout=60)
        except urllib.error.HTTPError as e:
            r = e
        with r:
            code, text = r.getcode(), r.read().decode("utf-8", "replace")
        self.sent.append(text)
        try:
            return code, json.loads(text)
        except ValueError:
            return code, text

    def get(self, path):
        return self.call("GET", path)[1]

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def start(self, sound, **q):
        q = dict({"name": "지어낸 회의.wav", "lang": "ko", "quality": "cloud"}, **q)
        return self.post("/api/start?" + urllib.parse.urlencode(q), sound)

    def done(self, want="done"):
        end, self.seen = time.time() + 60, []
        while time.time() < end:
            job = self.get("/api/state")["job"]
            self.seen.append(job)
            if job["status"] in ("done", "error", "cancelled"):
                if job["status"] != want:
                    raise AssertionError((job["status"], job["error"]))
                self.post("/api/reset")
                return job
            time.sleep(0.03)
        raise AssertionError("timeout")

    def ai_done(self):
        end = time.time() + 60
        while time.time() < end:
            job = self.get("/api/state")["ai_job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                self.post("/api/ai/reset")
                return job
            time.sleep(0.05)
        raise AssertionError("timeout")

    def file(self, rid):
        return json.loads((self.records / (rid + ".json")).read_text(encoding="utf-8"))


SOUND = wav_bytes(tone(26, [(a + d, b + d) for d in (0, 8, 16) for a, b in ((1.0, 1.4), (1.6, 2.0), (2.2, 2.6), (2.8, 3.2), (4.4, 4.8), (5.0, 5.4), (5.6, 6.0), (6.2, 6.6))]))


class App(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.g = Google()
        cls.srv = Server(cls.g)

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()
        cls.g.stop()

    def setUp(self):
        self.g.set()
        self.srv.post("/api/cloud/key", {"key": KEY})

    def test_only_with_a_key(self):
        srv = self.srv
        self.assertIs(srv.get("/api/state")["engines"]["cloud"]["ready"], True)
        srv.post("/api/cloud/key", {"key": ""})
        st = srv.get("/api/state")
        self.assertIs(st["engines"]["cloud"]["ready"], False)
        self.assertNotIn("cloud", st["models"])             # 내려받는 모델이 아니다
        self.assertEqual(srv.start(SOUND), (400, {"error": s.CLOUD_NO_KEY}))
        self.assertEqual((self.g.log(), srv.get("/api/state")["job"]), ([], None))
        self.assertEqual(srv.start(SOUND, quality="clouds")[0], 400)

    def test_never_by_itself(self):
        srv = self.srv
        srv.post("/api/settings", {"cloud_default": True})      # '클라우드 AI를 기본으로 쓰기'는 글 만들기에만 듣는다
        try:
            for q in ({"quality": "fast"}, {"quality": "accurate", "lang": "auto"}):
                self.assertEqual(srv.start(SOUND, auto="none", **q)[0], 200)
                rec = srv.file(srv.done()["record_id"])
                self.assertEqual(rec["engine"], "whisper")
            code, _r = srv.post("/api/start?name=a.wav&lang=ko", SOUND)     # 방식을 말하지 않은 요청
            self.assertEqual((code, srv.file(srv.done()["record_id"])["engine"]), (200, "whisper"))
        finally:
            srv.post("/api/settings", {"cloud_default": False})
        self.assertEqual(self.g.log(), [])

    def test_record_and_everything_after(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/vocab", {"words": ["달빛보드"]})[0], 200)
        self.g.set(stt_hold=0.4)
        code, r = srv.start(SOUND, speakers="2", auto="summary", vocab="1", terms="김하늘", memo="지어낸 메모")
        self.assertEqual(code, 200, r)
        job = srv.done()
        self.assertEqual((job["quality"], job["vocab"], job["hotwords"], job["spk_count"], job["spk_error"], job["terms"]), ("cloud", False, "", 2, "", 1))
        self.assertTrue(any(s.CLOUD_STT_HEAR in x["note"] for x in srv.seen) and job["note"] == "")
        self.assertFalse(any("gspk" in seg for x in srv.seen for seg in x["segments"]))         # 화면에는 보내지 않는다
        rec = srv.file(job["record_id"])
        self.assertEqual((rec["engine"], rec["quality"], rec["lang"], rec["duration"]), ("cloud", "cloud", "ko", 26.0))
        self.assertTrue(all(x["gspk"].startswith("1:spk_") for x in rec["segments"]))
        self.assertEqual(" ".join(texts(rec["segments"])), " ".join((SAID * 3)[:24]))
        self.assertTrue(all(isinstance(x["spk"], int) for x in rec["segments"]))                # 번호는 이 기기에서 나눈 것
        self.assertIn("참석자 1: 달빛보드 시안을", rec["script"])
        self.assertNotIn("spk_", rec["script"])
        self.assertEqual(srv.ai_done()["status"], "done")
        self.assertTrue(srv.file(rec["id"])["docs"]["summary"]["text"])
        self.assertEqual([x["path"] for x in self.g.log() if "streamGenerate" in x["path"]], [])        # 글은 기기 안의 AI가 만들었다
        view = srv.get("/api/record?id=" + rec["id"])
        self.assertEqual((view["engine"], view["quality"], view["speakers"], view["has_audio"]), ("cloud", "cloud", 2, True))
        self.assertNotIn("gspk", json.dumps(view))
        # 글 고치기, 말한 사람 다시 나누기, 내보내기와 가져오기
        srv.post("/api/record/save?id=" + rec["id"], {"script": view["script"].replace("김하늘", "김하늘 님", 1)})
        self.assertIn("김하늘 님", " ".join(texts(srv.file(rec["id"])["segments"])))
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=3" % rec["id"])[0], 200)
        end = time.time() + 30
        while srv.get("/api/state")["speakers"]["job"]["status"] not in ("done", "error") and time.time() < end:
            time.sleep(0.05)
        self.assertEqual(srv.get("/api/state")["speakers"]["job"]["status"], "done")
        srv.post("/api/speakers/reset")
        again = srv.file(rec["id"])
        self.assertTrue(all(x["gspk"].startswith("1:") for x in again["segments"]) and s.speaker_count(again["segments"]) == 3)

    def test_export_and_import(self):
        srv = self.srv
        srv.start(SOUND, auto="none")
        rec = srv.file(srv.done()["record_id"])
        self.assertIn("gspk", rec["segments"][0])
        out = s.record_file(rec)
        self.assertNotIn("gspk", json.dumps(out))                   # 구글이 붙인 표시는 파일로 나가지 않는다
        self.assertEqual((out["record"]["engine"], out["record"]["quality"]), ("cloud", "cloud"))
        back = s.read_record_file(json.loads(json.dumps(out)))
        self.assertEqual((back["engine"], back["quality"], texts(back["segments"])), ("cloud", "cloud", texts(rec["segments"])))
        out["record"]["segments"][0]["gspk"] = "1:<b>"
        self.assertNotIn("gspk", s.read_record_file(out)["segments"][0])
        out["record"].update(engine="clouds", quality="clouds")
        self.assertEqual((s.read_record_file(out)["engine"], s.read_record_file(out)["quality"]), ("", ""))
        for path in ("/api/record?id=%s", "/api/record/export?id=%s", "/api/record/srt?id=%s", "/api/record/share.html?id=%s", "/api/record/export.md?id=%s"):
            code, got = srv.call("GET", path % rec["id"])
            self.assertEqual(code, 200, path)
            self.assertFalse("gspk" in json.dumps(got) or "spk_1" in json.dumps(got), path)

    def test_again_and_versions(self):
        srv = self.srv
        srv.start(SOUND, quality="fast", auto="none")
        rid = srv.done()["record_id"]
        was = srv.file(rid)
        self.assertEqual(srv.post("/api/start?again=%s&lang=ko&quality=cloud" % rid)[0], 200)
        self.assertEqual(srv.done()["record_id"], rid)
        rec, view = srv.file(rid), srv.get("/api/record?id=" + rid)
        self.assertEqual((rec["engine"], rec["prev"]["engine"], view["prev"]["engine"], rec["title"]), ("cloud", "whisper", "whisper", was["title"]))
        self.assertEqual(srv.post("/api/record/again/undo?id=" + rid)[1]["engine"], "whisper")
        self.assertEqual(srv.file(rid)["prev"]["engine"], "cloud")
        self.assertEqual(srv.post("/api/record/again/undo?id=" + rid)[1]["engine"], "cloud")
        self.assertIn("gspk", srv.file(rid)["segments"][0])
        self.g.set(day=True)
        keep = srv.file(rid)
        srv.post("/api/start?again=%s&lang=ko&quality=cloud" % rid)
        self.assertEqual(srv.done("error")["error"], s.CLOUD_STT_QUOTA)
        self.assertEqual(srv.file(rid), keep)                       # 잘못되면 기록은 그대로

    def test_failure_makes_no_record(self):
        srv, n = self.srv, len(self.srv.get("/api/records")["records"])
        self.g.set(gone=[s.CLOUD_STT_MODEL])
        srv.start(SOUND)
        self.assertEqual(srv.done("error")["error"], s.CLOUD_STT_NO_MODEL)
        self.g.set(stt_hold=5)
        srv.start(SOUND)
        end = time.time() + 20
        while not self.g.asks() and time.time() < end:
            time.sleep(0.02)
        t = time.time()
        srv.post("/api/cancel")
        srv.done("cancelled")
        self.assertLess(time.time() - t, 3)
        self.assertEqual([f["deleted"] for f in self.g.files()], [True])
        self.assertEqual(len(srv.get("/api/records")["records"]), n)

    def test_kept_recording_can_go_to_the_device(self):
        srv = self.srv
        self.g.set(day=True)
        for how, engine in (("&device=1", "whisper"), ("", "cloud")):
            srv.start(SOUND, live="1", name="녹음 1.wav")
            self.assertTrue(srv.done("error")["kept"])
            x = srv.get("/api/unfinished")["recs"][0]
            self.assertIs(x["cloud"], True)
            self.g.set()
            self.assertEqual(srv.post("/api/unfinished/resume?id=%s%s" % (x["id"], how))[0], 200)
            job = srv.done()
            self.assertEqual((srv.file(job["record_id"])["engine"], job["engine_note"]), (engine, ""))
            self.g.set(day=True)
        srv.start(SOUND, live="1", name="녹음 2.wav")
        srv.done("error")
        srv.post("/api/cloud/key", {"key": ""})
        x = srv.get("/api/unfinished")["recs"][0]
        self.assertEqual((x.get("cloud"), x["cloud_gone"]), (None, True))
        self.assertEqual(srv.post("/api/unfinished/resume?id=" + x["id"])[0], 200)      # 키를 지웠으면 기기 안에서. 되풀이해서 막히지 않는다
        job = srv.done()
        self.assertEqual((srv.file(job["record_id"])["engine"], job["engine_note"]), ("whisper", "클라우드 AI의 키를 지워서 ‘정확하게’로 받아써요."))

    def test_turned_off_halfway(self):
        srv = self.srv
        self.g.set(stt_hold=8)
        srv.start(SOUND, auto="none")
        end = time.time() + 20
        while not self.g.asks() and time.time() < end:
            time.sleep(0.02)
        srv.down()
        srv.up()
        self.assertIsNone(srv.get("/api/state")["job"])             # 스스로 다시 보내지 않는다
        x = srv.get("/api/unfinished")["jobs"][0]
        self.assertIs(x["cloud"], True)
        self.g.set()
        srv.post("/api/unfinished/resume?id=" + x["id"])
        self.assertEqual(srv.file(srv.done()["record_id"])["engine"], "cloud")

    def test_zz_key_leaks_nowhere(self):
        srv = self.srv
        srv.start(SOUND, auto="none")
        rid = srv.done()["record_id"]
        self.g.set(key="another-key-000000")
        srv.start(SOUND)
        srv.done("error")
        self.assertFalse(any(KEY in x for x in srv.sent))
        log = (srv.dir / "Sorigul" / "runtime" / "log.txt").read_text(encoding="utf-8")
        self.assertIn("cloud transcription done", log)
        self.assertFalse(KEY in log or "upload_id" in log)
        self.assertFalse(KEY in (srv.records / (rid + ".json")).read_text(encoding="utf-8"))


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=1).result
    shutil.rmtree(TMP, ignore_errors=True)
    bad = len(result.failures) + len(result.errors)
    print("RESULT: %d passed, %d failed" % (result.testsRun - bad, bad))
    sys.exit(1 if bad else 0)
