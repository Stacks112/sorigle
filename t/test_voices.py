# -*- coding: utf-8 -*-
"""목소리 기억하기 시험: 기억한 목소리 저장소(더하기, 평균으로 고치기, 한도, 지우기, 모두 지우기, 스위치),
견주기(기준값, 앞선 정도, 한 사람에 한 이름·한 이름에 한 사람, 모델이 다르면 견주지 않음, 스위치를 끄면 안 함),
기록의 표시와 되돌리기, API 응답에 목소리 벡터가 나가지 않는지, 설치판의 벡터 뽑기(가짜 sherpa_onnx).

이름과 벡터는 모두 지어낸 것이다. 진짜 모델은 쓰지 않는다 (SORIGUL_FAKE=1, SORIGUL_FAKE_SPEAKERS=ready).
sorigul.py 는 임시 폴더에 복사해서 쓰므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_voices.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import math
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import types
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-voices-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
os.environ.pop("SORIGUL_FAKE_SPEAKERS", None)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

AUDIO = (ROOT / "t" / "녹음_테스트.m4a").read_bytes()
M = "test/v1"


def vec(*parts, dim=8):
    """지어낸 벡터: 앞자리부터 parts 를 넣고 나머지는 0."""
    v = [0.0] * dim
    for i, x in enumerate(parts):
        v[i] = float(x)
    return v


def unit(*parts, dim=8):
    return s.unit_vec(vec(*parts, dim=dim))


def near(base, angle_cos):
    """base 축(0번)에서 코사인 angle_cos 만큼 기운 길이 1 벡터 (1번 축 쪽으로)."""
    return s.unit_vec(vec(angle_cos, math.sqrt(max(0.0, 1 - angle_cos ** 2))))


def reset_store():
    s.forget_all_voices()
    s.update_settings({"voice_match": True})


def seg(a, b, text, spk=None):
    d = {"start": a, "end": b, "text": text}
    if spk is not None:
        d["spk"] = spk
    return d


def new_record(segs, voices=None, names=None, auto=None):
    rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
    rec = {"id": rid, "title": "t", "filename": "a.m4a", "created": time.time(), "duration": 30,
           "segments": segs, "docs": {}, "spk_names": names or {}}
    if voices is not None:
        rec["spk_voices"] = voices
    if auto is not None:
        rec["spk_auto"] = auto
    rec["script"] = s.to_text(segs, timestamps=True, names=rec["spk_names"])
    s.save_record(rec)
    return rid


SEGS = [seg(0, 3, "오늘은 꽃집 이야기를 해요.", 1), seg(4, 7, "네, 화분부터 볼게요.", 2), seg(8, 11, "좋아요.", 1)]


# ---------------------------------------------------------------- 저장소
class Store(unittest.TestCase):
    def setUp(self):
        reset_store()

    def test_add_list_has_no_vectors(self):
        s.remember_voice("한빛나", unit(1), M)
        v = s.voices_view()
        self.assertEqual([x["name"] for x in v["voices"]], ["한빛나"])
        self.assertEqual(v["max"], s.VOICE_MAX)
        self.assertTrue(v["on"])
        self.assertEqual(set(v["voices"][0]), {"name", "updated", "count"})
        self.assertEqual(v["voices"][0]["count"], 1)

    def test_update_is_running_average_renormalized(self):
        s.remember_voice("한빛나", unit(1, 0), M, "20261201-100000-aaaaaa")
        s.remember_voice("한빛나", unit(0, 1), M, "20261202-100000-bbbbbb")
        x = [y for y in s.load_voices() if y["name"] == "한빛나"][0]
        self.assertEqual(x["count"], 2)
        self.assertAlmostEqual(x["vec"][0], 1 / math.sqrt(2), places=5)
        self.assertAlmostEqual(x["vec"][1], 1 / math.sqrt(2), places=5)
        self.assertAlmostEqual(sum(a * a for a in x["vec"]), 1.0, places=5)
        s.remember_voice("한빛나", unit(1, 0), M, "20261203-100000-cccccc")   # (2·평균 + 새것) / 3
        x = [y for y in s.load_voices() if y["name"] == "한빛나"][0]
        self.assertEqual(x["count"], 3)
        want = s.unit_vec([2 / math.sqrt(2) + 1, 2 / math.sqrt(2)])
        self.assertAlmostEqual(x["vec"][0], want[0], places=5)
        # 같은 녹음을 두 번 더하지는 않는다
        s.remember_voice("한빛나", unit(0, 1), M, "20261203-100000-cccccc")
        self.assertEqual([y for y in s.load_voices() if y["name"] == "한빛나"][0]["count"], 3)

    def test_cap(self):
        for i in range(s.VOICE_MAX):
            s.remember_voice("사람%d" % i, unit(1, i), M)
        with self.assertRaises(s.UserError) as cm:
            s.remember_voice("한 명 더", unit(1), M)
        self.assertIn("%d명까지" % s.VOICE_MAX, str(cm.exception))
        s.remember_voice("사람3", unit(0, 1), M)       # 이미 있는 이름은 한도와 상관없이 고친다
        self.assertEqual(len(s.voices_view()["voices"]), s.VOICE_MAX)

    def test_delete_clear_switch(self):
        s.remember_voice("한빛나", unit(1), M)
        s.remember_voice("도윤슬", unit(0, 1), M)
        s.forget_voice("한빛나")
        self.assertEqual([x["name"] for x in s.voices_view()["voices"]], ["도윤슬"])
        with self.assertRaises(s.UserError):
            s.forget_voice("없는 사람")
        s.update_settings({"voice_match": False})
        self.assertFalse(s.voices_view()["on"])
        self.assertFalse(s.voice_match_on())
        s.update_settings({"voice_match": True})
        s.forget_all_voices()
        self.assertEqual(s.voices_view()["voices"], [])

    def test_bad_input_and_broken_file(self):
        with self.assertRaises(s.UserError):
            s.remember_voice("이름:", unit(1), M)
        with self.assertRaises(s.UserError):
            s.remember_voice("한빛나", [0, 0, 0], M)
        s.VOICES_PATH.write_text('{"voices": [{"name": "한빛나", "model": "m", "vec": [1, "x"]}, 5, {"name": "도윤슬", "model": "m", "vec": [0, 2]}]}',
                                 encoding="utf-8")
        self.assertEqual([(x["name"], x["vec"]) for x in s.load_voices()], [("도윤슬", [0.0, 1.0])])
        s.VOICES_PATH.write_text("not json", encoding="utf-8")
        self.assertEqual(s.load_voices(), [])


# ---------------------------------------------------------------- 견주기
class Match(unittest.TestCase):
    def items(self, *pairs, model=M):
        return [{"name": n, "model": model, "vec": v} for n, v in pairs]

    def test_threshold(self):
        items = self.items(("한빛나", unit(1)))
        self.assertEqual(s.match_voices({1: near(None, 0.65)}, M, items, on=True)[1][0], "한빛나")
        self.assertEqual(s.match_voices({1: near(None, 0.55)}, M, items, on=True), {})
        self.assertGreater(s.VOICE_MATCH_MIN, 1 - 0.55)       # 웹판 묶음 기준(거리 0.55)보다 엄격
        self.assertGreater(s.VOICE_MATCH_MIN, 1 - s.SPK_THRESHOLD)   # 설치판 묶음 기준(거리 0.8)보다 엄격

    def test_margin(self):
        a, b = unit(1, 0, 0), s.unit_vec(vec(0.95, 0.31, 0))
        items = self.items(("한빛나", a), ("도윤슬", b))
        self.assertEqual(s.match_voices({1: unit(1, 0.1, 0)}, M, items, on=True), {})   # 둘 다 비슷하게 닮았다
        items = self.items(("한빛나", unit(1, 0, 0)), ("도윤슬", unit(0, 1, 0)))
        self.assertEqual(s.match_voices({1: unit(1, 0.1, 0)}, M, items, on=True)[1][0], "한빛나")

    def test_one_name_one_speaker(self):
        items = self.items(("한빛나", unit(1)))
        # 두 참석자가 같은 이름을 고르고 차이가 작으면 아무에게도 붙이지 않는다
        self.assertEqual(s.match_voices({1: near(None, 0.9), 2: near(None, 0.88)}, M, items, on=True), {})
        # 차이가 크면 더 닮은 쪽 하나에만
        got = s.match_voices({1: near(None, 0.7), 2: near(None, 0.95)}, M, items, on=True)
        self.assertEqual(list(got), [2])

    def test_one_name_per_speaker(self):
        items = self.items(("한빛나", unit(1, 0, 0)), ("도윤슬", unit(0, 0, 1)))
        got = s.match_voices({1: unit(1, 0, 0), 2: unit(0, 0, 1)}, M, items, on=True)
        self.assertEqual({n: v[0] for n, v in got.items()}, {1: "한빛나", 2: "도윤슬"})

    def test_model_separation_and_switch(self):
        items = self.items(("한빛나", unit(1)), model="other/v1")
        self.assertEqual(s.match_voices({1: unit(1)}, M, items, on=True), {})
        items = self.items(("한빛나", unit(1, dim=8)))
        self.assertEqual(s.match_voices({1: unit(1, dim=4)}, M, items, on=True), {})   # 길이가 다르면 견주지 않는다
        self.assertEqual(s.match_voices({1: unit(1)}, M, self.items(("한빛나", unit(1))), on=False), {})
        reset_store()
        s.remember_voice("한빛나", unit(1), M)
        s.update_settings({"voice_match": False})
        self.assertEqual(s.match_voices({1: unit(1)}, M), {})
        s.update_settings({"voice_match": True})
        self.assertEqual(s.match_voices({1: unit(1)}, M)[1][0], "한빛나")
        reset_store()


# ---------------------------------------------------------------- 화자 번호와 벡터 잇기
class Labels(unittest.TestCase):
    def test_assign_fills_labels(self):
        segs = [seg(0, 3, "가."), seg(4, 7, "나."), seg(8, 11, "다.")]
        labels = {}
        n = s.assign_speakers(segs, [(0, 3.5, 7), (4, 7.5, 3), (8, 11, 7)], merge_small=False, labels=labels)
        self.assertEqual(n, 2)
        self.assertEqual(labels, {1: 7, 2: 3})

    def test_voice_map_dict_and_list(self):
        t = s.with_voices([(0, 1, 0)], {"7": vec(3, 4), "3": vec(0, 2)}, M)
        got = s.speaker_voice_map(t, {1: 7, 2: 3})
        self.assertEqual(got["model"], M)
        self.assertEqual(got["vecs"]["1"][:2], [0.6, 0.8])
        t = s.with_voices([(0, 1, 0)], [vec(1), None, vec(0, 5)], M)   # 웹판: 번호가 자리인 목록
        self.assertEqual(sorted(s.speaker_voice_map(t, {1: 2, 2: 1, 3: 0})["vecs"]), ["1", "3"])
        self.assertIsNone(s.speaker_voice_map([(0, 1, 0)], {1: 0}))   # 벡터가 없는 구간 목록
        self.assertIsNone(s.speaker_voice_map(s.with_voices([], {"0": vec(1)}, ""), {1: 0}))   # 모델 이름이 없으면 버린다


# ---------------------------------------------------------------- 기록의 표시와 되돌리기
class RecordMarks(unittest.TestCase):
    def setUp(self):
        reset_store()

    def test_apply_undo_rename(self):
        s.remember_voice("한빛나", unit(0, 1), M)
        voices = {"model": M, "vecs": {"1": unit(1), "2": unit(0, 1)}}
        rid = new_record([dict(x) for x in SEGS], voices)
        rec = s.load_record(rid)
        self.assertEqual(s.apply_voice_names(rec), 1)
        self.assertEqual((rec["spk_names"], rec["spk_auto"]), ({"2": "한빛나"}, {"2": "한빛나"}))
        rec["script"] = s.to_text(rec["segments"], timestamps=True, names=rec["spk_names"])
        s.save_record(rec)
        view = s.record_view(s.load_record(rid))
        self.assertEqual(view["speaker_auto"], [{"n": 2, "name": "한빛나"}])
        self.assertEqual(view["speaker_voices"], [1, 2])
        self.assertIn("] 한빛나: ", view["script"])
        # 되돌리기: 그 기록에서만 '참석자 2'
        rec = s.unvoice_speaker(rid, 2)
        view = s.record_view(rec)
        self.assertEqual((view["speaker_auto"], view["speaker_names"][1]), ([], {"n": 2, "name": "참석자 2"}))
        self.assertIn("] 참석자 2: ", view["script"])
        self.assertNotIn("한빛나", view["script"])
        with self.assertRaises(s.UserError):
            s.unvoice_speaker(rid, 2)
        self.assertEqual([x["name"] for x in s.voices_view()["voices"]], ["한빛나"])   # 기억한 목소리는 그대로

    def test_manual_rename_clears_auto_mark(self):
        rid = new_record([dict(x) for x in SEGS], {"model": M, "vecs": {"2": unit(1)}}, {"2": "한빛나"}, {"2": "한빛나"})
        self.assertEqual(s.record_view(s.load_record(rid))["speaker_auto"], [{"n": 2, "name": "한빛나"}])
        rec = s.rename_speaker(rid, 2, "도윤슬")
        self.assertEqual(s.record_view(rec)["speaker_auto"], [])

    def test_merge_merges_vectors(self):
        rid = new_record([dict(x) for x in SEGS], {"model": M, "vecs": {"1": unit(1, 0), "2": unit(0, 1)}}, {"1": "도윤슬"})
        rec = s.rename_speaker(rid, 2, "도윤슬", merge=True)
        model, vecs = s.record_voice_vecs(rec)
        self.assertEqual(sorted(vecs), [1])
        self.assertAlmostEqual(vecs[1][0], 1 / math.sqrt(2), places=5)

    def test_name_already_used_is_skipped_and_errors_are_contained(self):
        s.remember_voice("한빛나", unit(1), M)
        rid = new_record([dict(x) for x in SEGS], {"model": M, "vecs": {"1": unit(1)}}, {"2": "한빛나"})
        rec = s.load_record(rid)
        self.assertEqual(s.apply_voice_names(rec), 0)                # 2번이 이미 그 이름을 쓴다
        rec["spk_voices"] = {"model": M, "vecs": "broken"}
        self.assertEqual(s.apply_voice_names(rec), 0)

    def test_old_record_has_no_voices(self):
        rid = new_record([dict(x) for x in SEGS])
        view = s.record_view(s.load_record(rid))
        self.assertEqual((view["speaker_voices"], view["speaker_auto"]), ([], []))
        rec = s.rename_speaker(rid, 2, "도윤슬")
        with self.assertRaises(s.UserError) as cm:
            s.remember_speaker_voice(rid, 2)
        self.assertIn("목소리 정보가 없어서", str(cm.exception))


# ---------------------------------------------------------------- 설치판: 참석자마다 벡터 뽑기 (가짜 sherpa_onnx)
class FakeStream:
    def __init__(self):
        self.samples = []

    def accept_waveform(self, sr, samples):
        self.sr = sr
        self.samples.extend(list(samples))

    def input_finished(self):
        self.done = True


class FakeExtractor:
    """소리 값의 평균으로 벡터를 만드는 가짜: 화자마다 다른 값으로 채운 소리는 다른 방향이 된다."""
    calls = 0

    def __init__(self, config=None):
        self.config = config

    def create_stream(self):
        return FakeStream()

    def is_ready(self, st):
        return len(st.samples) >= 8000

    def compute(self, st):
        FakeExtractor.calls += 1
        m = sum(st.samples) / len(st.samples)
        return [m, 1.0 - m, 0.0, 0.0]


class Embeddings(unittest.TestCase):
    def test_longest_turns_first_and_short_turns_skipped(self):
        sr = 16000
        audio = [0.0] * (sr * 60)
        for i in range(sr * 20, sr * 40):
            audio[i] = 1.0                     # 화자 1 의 소리
        turns = [[0.0, 20.0, 0], [20.0, 40.0, 1], [40.0, 40.5, 2]]
        FakeExtractor.calls = 0
        got = s.speaker_embeddings(FakeExtractor(), audio, turns)
        self.assertEqual(sorted(got), ["0", "1"])      # 0.5초만 말한 화자 2 는 뺀다
        self.assertAlmostEqual(got["0"][1], 1.0, places=5)
        self.assertAlmostEqual(got["1"][0], 1.0, places=5)
        self.assertEqual(FakeExtractor.calls, 4)       # 20초 구간은 15초씩 잘려 화자마다 두 번(15 + 5)

    def fake_sherpa(self, fail_embed=False):
        mod = types.ModuleType("sherpa_onnx")

        class Cfg:
            def __init__(self, *a, **k):
                self.k = k

            def validate(self):
                return True

        for name in ("OfflineSpeakerDiarizationConfig", "OfflineSpeakerSegmentationModelConfig",
                     "OfflineSpeakerSegmentationPyannoteModelConfig", "SpeakerEmbeddingExtractorConfig", "FastClusteringConfig"):
            setattr(mod, name, Cfg)

        class R:
            def __init__(self, a, b, w):
                self.start, self.end, self.speaker = a, b, w

        class Result(list):
            def sort_by_start_time(self):
                return sorted(self, key=lambda r: r.start)

        class Diar:
            def __init__(self, cfg):
                pass

            def process(self, audio, callback=None):
                if callback:
                    callback(1, 1)
                return Result([R(2.0, 4.0, 1), R(0.0, 2.0, 0)])

        mod.OfflineSpeakerDiarization = Diar

        class Ext(FakeExtractor):
            def __init__(self, cfg):
                if fail_embed:
                    raise RuntimeError("no model")
        mod.SpeakerEmbeddingExtractor = Ext
        return mod

    def run_main(self, fail_embed):
        import numpy as np
        d = Path(tempfile.mkdtemp(dir=TMP))
        audio = np.zeros(16000 * 4, dtype=np.float32)
        audio[16000 * 2:] = 0.5
        np.save(str(d / "a.npy"), audio)
        old = sys.modules.get("sherpa_onnx")
        sys.modules["sherpa_onnx"] = self.fake_sherpa(fail_embed)
        try:
            out = io_out = d / "o.json"
            stdout = sys.stdout
            sys.stdout = types.SimpleNamespace(buffer=open(os.devnull, "wb"))
            try:
                code = s.diarize_main(["x", "--diarize", str(d / "a.npy"), str(out), "-1", str(d), "1"])
            finally:
                sys.stdout.buffer.close()
                sys.stdout = stdout
            return code, json.loads(io_out.read_text(encoding="utf-8"))
        finally:
            if old is None:
                sys.modules.pop("sherpa_onnx", None)
            else:
                sys.modules["sherpa_onnx"] = old

    def test_diarize_main_with_fake_sherpa(self):
        code, data = self.run_main(False)
        self.assertEqual(code, 0)
        self.assertEqual(data["turns"], [[0.0, 2.0, 0], [2.0, 4.0, 1]])
        self.assertEqual(data["model"], s.VOICE_MODEL)
        self.assertEqual(sorted(data["voices"]), ["0", "1"])

    def test_diarize_main_keeps_turns_when_voices_fail(self):
        code, data = self.run_main(True)
        self.assertEqual((code, data), (0, [[0.0, 2.0, 0], [2.0, 4.0, 1]]))


# ---------------------------------------------------------------- API
def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_FAKE_INSTALL_STEP="0.05", SORIGUL_FAKE_SPEAKERS="ready",
                   SORIGUL_OLLAMA="http://127.0.0.1:%d" % free_port())
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                      "--port", str(self.port)], env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                self.get("/api/ping")
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.out.close()

    def call(self, method, path, body=None, raw=False):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        if method == "POST" and data is None:
            data = b""
        req = urllib.request.Request(self.base + path, data=data, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                text = r.read().decode("utf-8")
                return r.status, (text if raw else json.loads(text))
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8")
            return e.code, (text if raw else json.loads(text))

    def get(self, path, raw=False):
        return self.call("GET", path, raw=raw)[1]

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def wait(self, pick, want, seconds=30):
        last = None
        end = time.time() + seconds
        while time.time() < end:
            last = pick(self.get("/api/state"))
            if last in want:
                return last
            time.sleep(0.1)
        raise AssertionError("timeout: wanted %r, last %r" % (want, last))

    def transcribe(self):
        code, j = self.post("/api/start?name=" + urllib.parse.quote("회의.m4a") + "&lang=ko&quality=fast&auto=none&speakers=auto", AUDIO)
        assert code == 200, j
        self.wait(lambda st: st["job"] and st["job"]["status"], ("done", "error", "cancelled"), 60)
        job = self.get("/api/state")["job"]
        self.post("/api/reset")
        return job


def no_vectors(test, text):
    """응답 글에 벡터(숫자 목록)가 없는지: 가짜 벡터의 값(약 0.049, 0.98)이 나오면 안 된다."""
    test.assertNotIn("spk_voices", text)
    test.assertNotIn('"vec', text)
    test.assertNotIn("0.0490", text)
    test.assertNotIn("0.9816", text)


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_flow(self):
        srv, q = self.srv, urllib.parse.quote
        self.assertEqual(srv.get("/api/voices"), {"voices": [], "max": s.VOICE_MAX, "on": True})
        job = srv.transcribe()
        rid = job["record_id"]
        rec = srv.get("/api/record?id=" + rid)
        self.assertEqual((rec["speakers"], rec["speaker_voices"], rec["speaker_auto"]), (2, [1, 2], []))
        on_disk = json.loads((srv.dir / "Sorigul" / "기록" / (rid + ".json")).read_text(encoding="utf-8"))
        self.assertEqual(sorted(on_disk["spk_voices"]["vecs"]), ["1", "2"])
        self.assertEqual(on_disk["spk_voices"]["model"], s.VOICE_FAKE_MODEL)

        # 이름만 바꾸면 기억하지 않는다
        code, j = srv.post("/api/record/speaker-name?id=%s&n=1&name=%s" % (rid, q("도윤슬")))
        self.assertEqual((code, "voice_saved" in j), (200, False))
        self.assertEqual(srv.get("/api/voices")["voices"], [])
        # 기억하기
        code, j = srv.post("/api/record/speaker-name?id=%s&n=2&name=%s&remember=1" % (rid, q("한빛나")))
        self.assertEqual((code, j["voice_saved"]), (200, "한빛나"))
        no_vectors(self, json.dumps(j))
        v = srv.get("/api/voices")
        self.assertEqual([(x["name"], x["count"]) for x in v["voices"]], [("한빛나", 1)])
        no_vectors(self, srv.get("/api/voices", raw=True))

        # 다음 녹음: 목소리로 알아본다
        rid2 = srv.transcribe()["record_id"]
        rec2 = srv.get("/api/record?id=" + rid2)
        self.assertEqual(rec2["speaker_names"], [{"n": 1, "name": "참석자 1"}, {"n": 2, "name": "한빛나"}])
        self.assertEqual(rec2["speaker_auto"], [{"n": 2, "name": "한빛나"}])
        self.assertIn("] 한빛나: ", rec2["script"])
        for path in ("/api/record?id=", "/api/record/text?ts=1&id=", "/api/record/srt?id="):
            no_vectors(self, srv.get(path + rid2, raw=True))
        no_vectors(self, srv.get("/api/records", raw=True))
        no_vectors(self, (srv.dir / "server.out").read_text(encoding="utf-8"))
        files = list((srv.dir / "Sorigul" / "받아쓴 글").glob("*.txt"))
        self.assertTrue(any("한빛나: " in p.read_text(encoding="utf-8-sig") for p in files))
        for p in files:
            no_vectors(self, p.read_text(encoding="utf-8-sig"))

        # 되돌리기
        code, j = srv.post("/api/record/speaker-unvoice?id=%s&n=2" % rid2)
        self.assertEqual((code, j["speaker_auto"], j["speaker_names"][1]["name"]), (200, [], "참석자 2"))
        code, j = srv.post("/api/record/speaker-unvoice?id=%s&n=2" % rid2)
        self.assertEqual((code, j["error"]), (400, "되돌릴 이름이 없어요."))
        self.assertEqual(srv.post("/api/record/speaker-unvoice?id=%s&n=x" % rid2)[0], 400)
        self.assertEqual(srv.post("/api/record/speaker-unvoice?id=20200101-000000-abcdef&n=2")[0], 404)

        # 같은 이름을 다시 기억하면 평균에 더해진다 (다른 녹음)
        code, j = srv.post("/api/record/speaker-name?id=%s&n=2&name=%s&remember=1" % (rid2, q("한빛나")))
        self.assertEqual(j["voice_saved"], "한빛나")
        self.assertEqual(srv.get("/api/voices")["voices"][0]["count"], 2)

        # 이미 받아쓴 기록을 다시 나눌 때도 알아본다
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=2" % rid)[0], 200)
        srv.wait(lambda st: st["speakers"]["job"] and st["speakers"]["job"]["status"], ("done", "error"))
        srv.post("/api/speakers/reset")
        rec = srv.get("/api/record?id=" + rid)
        self.assertEqual(rec["speaker_auto"], [{"n": 2, "name": "한빛나"}])

        # 스위치를 끄면 알아보지 않는다
        self.assertEqual(srv.post("/api/voices/switch?on=x")[0], 400)
        code, j = srv.post("/api/voices/switch?on=0")
        self.assertEqual((code, j["on"]), (200, False))
        self.assertEqual(srv.get("/api/record?id=" + srv.transcribe()["record_id"])["speaker_auto"], [])
        self.assertEqual(srv.post("/api/voices/switch?on=1")[1]["on"], True)

        # 지우기: 기록에 적힌 이름은 그대로
        code, j = srv.post("/api/voices/delete?name=" + q("없는 사람"))
        self.assertEqual(code, 400)
        code, j = srv.post("/api/voices/delete?name=" + q("한빛나"))
        self.assertEqual((code, j["voices"]), (200, []))
        self.assertEqual(srv.get("/api/record?id=" + rid)["speaker_names"][1]["name"], "한빛나")
        rid4 = srv.transcribe()["record_id"]
        self.assertEqual(srv.get("/api/record?id=" + rid4)["speaker_auto"], [])
        srv.post("/api/record/speaker-name?id=%s&n=1&name=%s&remember=1" % (rid4, q("도윤슬")))
        self.assertEqual(len(srv.get("/api/voices")["voices"]), 1)
        self.assertEqual(srv.post("/api/voices/clear")[1]["voices"], [])

        # 기본 이름은 기억하지 않는다 (이름은 바뀌고 voice_error 로 알린다)
        code, j = srv.post("/api/record/speaker-name?id=%s&n=2&name=%s&remember=1" % (rid4, q("참석자 2")))
        self.assertEqual(code, 200)
        self.assertIn("기본 이름은 기억하지 않아요", j["voice_error"])
        # 설정 응답의 모양은 그대로 (스위치는 /api/voices 에서)
        self.assertNotIn("voice_match", srv.get("/api/settings"))


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=1, stream=sys.stdout).run(suite)
    bad = len(result.failures) + len(result.errors)
    print("RESULT: %d passed, %d failed" % (result.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
