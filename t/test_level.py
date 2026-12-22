# -*- coding: utf-8 -*-
"""작은 소리 키우기 시험: 웹판(web/lib.js 를 node 로)과 설치판(sorigul.py)이 같은 소리에서 같은 결과를 내는지, 언제 키우고 언제 그대로 두는지,
선택지를 켰을 때만 받아쓰기 엔진이 키운 소리를 받는지(Whisper 자리는 가짜, Cohere 는 진짜 CohereModel 코드 + t/cohere_stub).

진짜 받아쓰기 모델은 돌리지 않는다. 소리는 모두 만들어 낸 것이다 (씨앗을 고정한 잡음과 사인파). node 가 있어야 한다.
쓰는 법: venv/bin/python -I t/test_level.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-level-"))
(TMP / "Sorigul" / "app").mkdir(parents=True)
shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / "sorigul.py", TMP / "Sorigul" / "app" / "sorigul.py")
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(TMP / "Sorigul" / "app"))
sys.path.insert(0, str(ROOT / "t" / "cohere_stub"))

import numpy as np  # noqa: E402
import sorigul as s  # noqa: E402
import transformers as tf  # noqa: E402  (가짜)

SR = 16000
NODE = r"""
const fs = require("fs"), L = require(process.argv[1]), dir = process.argv[2], names = JSON.parse(process.argv[3]);
const save = (f, y) => fs.writeFileSync(f, Buffer.from(y.buffer, y.byteOffset, y.byteLength));
const out = { LEVEL: L.LEVEL, RESCUE: L.RESCUE, quiet: {}, windows: {} };
for (const n of names) {
  const b = fs.readFileSync(dir + "/" + n + ".f32"), x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  save(dir + "/" + n + ".even", L.evenLoudness(x, 16000));
  const q = L.liftQuiet(x, 16000);
  out.quiet[n] = q ? q.gain : null;
  if (q) save(dir + "/" + n + ".quiet", q.samples);
  out.windows[n] = L.planWindows(x).map(w => [w.start, w.end]);
}
console.log(JSON.stringify(out));
"""


def noise(sec, amp, seed):
    return (np.random.default_rng(seed).standard_normal(int(sec * SR)) * amp).astype(np.float32)


def tone(sec, amp, hz=220.0):
    """말처럼 켜졌다 꺼졌다 하는 소리 (0.6초 켜고 0.2초 쉼)."""
    t = np.arange(int(sec * SR)) / SR
    return (np.sin(2 * np.pi * hz * t) * amp * (t % 0.8 < 0.6)).astype(np.float32)


def meeting(sec=20.0, loud=0.3, soft=0.02, seed=1):
    """앞의 반은 큰 목소리, 뒤의 반은 멀리서 작게. 바닥 잡음이 깔려 있다."""
    half = sec / 2
    return np.concatenate([tone(half, loud), tone(half, soft)]) + noise(sec, 0.0005, seed)[:2 * int(half * SR)]


def loud_of(x, a, b):
    return float(np.sqrt(np.mean(np.square(x[int(a * SR):int(b * SR)], dtype=np.float64))))


class SameAsWeb(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        d = TMP / "sig"
        d.mkdir()
        cls.sigs = {
            "loud_quiet_noise": meeting(),
            "all_quiet": meeting(12, 0.008, 0.006, 2),
            "silence": np.zeros(10 * SR, dtype=np.float32),
            "very_short": tone(0.12, 0.3),
            "empty": np.zeros(0, dtype=np.float32),
            "odd_length": np.concatenate([meeting(9, 0.4, 0.03, 3), noise(0.0137, 0.01, 4)]),
            "clips": meeting(8, 1.4, 0.2, 5),            # 1 을 넘는 값은 자른다
            "noise_only": noise(15, 0.01, 6),
            "long": np.concatenate([meeting(40, 0.3, 0.02, 7), meeting(43.21, 0.2, 0.05, 8)]),
        }
        for k, x in cls.sigs.items():
            x.astype("<f4").tofile(d / (k + ".f32"))
        cls.js = json.loads(subprocess.run(["node", "-e", NODE, str(ROOT / "web" / "lib.js"), str(d), json.dumps(list(cls.sigs))],
                                           check=True, capture_output=True, text=True).stdout)
        cls.dir = d

    def same(self, name, kind, mine):
        web = np.fromfile(self.dir / (name + "." + kind), dtype="<f4")
        self.assertEqual((mine.dtype, len(mine)), (np.dtype("float32"), len(web)), name)
        if len(web):
            self.assertLessEqual(float(np.max(np.abs(mine.astype(np.float64) - web))), 1e-5, name)

    def test_constants(self):
        flat = lambda d: {k.replace("_", "").lower(): v for k, v in d.items()}
        self.assertEqual(flat(s.LEVEL), flat(self.js["LEVEL"]))
        self.assertEqual(flat(s.RESCUE), flat(self.js["RESCUE"]))

    def test_even_loudness(self):
        for name, x in self.sigs.items():
            before = x.copy()
            self.same(name, "even", s.even_loudness(x))
            self.assertTrue(np.array_equal(before, x), name)
        self.assertFalse(np.array_equal(s.even_loudness(self.sigs["loud_quiet_noise"]), self.sigs["loud_quiet_noise"]))

    def test_lift_quiet(self):
        lifted = []
        for name, x in self.sigs.items():
            mine = s.lift_quiet(x)
            self.assertEqual(None if mine is None else mine[1], self.js["quiet"][name], name)
            if mine is not None:
                lifted.append(name)
                self.same(name, "quiet", mine[0])
        self.assertIn("all_quiet", lifted)
        self.assertNotIn("silence", lifted)

    def test_windows(self):
        for name, x in self.sigs.items():
            self.assertEqual([list(w) for w in s.level_windows(x)], self.js["windows"][name], name)


class WhenToLift(unittest.TestCase):
    def test_quiet_talk_is_raised_loud_and_noise_stay(self):
        x = meeting()
        y, n = s.lift_audio(x, s.energy_speech)
        self.assertEqual((n, len(y)), (1, len(x)))
        self.assertGreater(loud_of(y, 12, 19), 4 * loud_of(x, 12, 19))
        self.assertAlmostEqual(loud_of(y, 1, 8), loud_of(x, 1, 8), delta=0.02)

    def test_no_clear_speech_untouched(self):
        for x in (noise(40, 0.02, 9), np.zeros(40 * SR, dtype=np.float32), noise(5, 0.0004, 1),
                  np.concatenate([noise(20, 0.001, 2), tone(1.4, 0.3) + noise(1.4, 0.001, 3), noise(5, 0.001, 4)])):    # 말이 2초가 안 됨
            y, n = s.lift_audio(x, s.energy_speech)
            self.assertIs(y, x)
            self.assertEqual(n, 0)

    def test_each_window_on_its_own(self):
        x = np.concatenate([noise(30, 0.01, 1), meeting(24, seed=2)])
        cut = s.level_windows(x)
        y, n = s.lift_audio(x, s.energy_speech)
        self.assertGreaterEqual(n, 1)
        first = cut[0][1]
        self.assertTrue(np.array_equal(y[:first], x[:first]))       # 잡음뿐인 첫 조각은 그대로

    def test_rescue(self):
        x = meeting(12, 0.012, 0.012)
        seen = []

        def deaf(clip):         # 작은 소리는 못 듣는 말소리 찾기
            seen.append(float(np.abs(clip).max()))
            return [(0.0, 9.0)] if seen[-1] > 0.05 else []
        y, n = s.lift_audio(x, deaf, rescue=True)
        self.assertEqual((n, len(seen)), (1, 2))
        self.assertGreater(loud_of(y, 0, 12), 5 * loud_of(x, 0, 12))
        self.assertIs(s.lift_audio(x, deaf, rescue=False)[0], x)
        self.assertIs(s.lift_audio(x, lambda c: [(0, 1.0)] if np.abs(c).max() < 0.05 else [(0, 2.9)], rescue=True)[0], x)       # 키워도 3초가 안 되면 그대로

    def test_cancel(self):
        with self.assertRaises(s.Cancelled):
            s.lift_audio(meeting(), s.energy_speech, cancel=lambda: True)


class Hears:
    """Whisper 자리: 받은 소리와 선택지를 적어 둔다."""
    def __init__(self):
        self.got = []

    def transcribe(self, audio, **kw):
        self.got.append((audio, kw))
        return iter([s._Seg(0.0, 3.0, " 화분은 창가에 둡니다.")]), s._FakeInfo()


class Engines(unittest.TestCase):
    def run_one(self, model, quality, level, sound, **patches):
        work = s.WORK_DIR / "a.wav"
        work.parent.mkdir(parents=True, exist_ok=True)
        work.write_bytes(b"x")
        job = s.Job("가.wav", work, "ko", quality, level=level, speakers=patches.pop("speakers", ""))
        with mock.patch.object(s, "ensure_model", lambda j, k: model), mock.patch.object(s, "decode", lambda p: sound):
            s.run_job(job)
        self.assertEqual(job.status, "done", job.error)
        return job, s.load_record(job.record_id)

    def test_whisper_off_gets_the_sound_as_is(self):
        m, x = Hears(), meeting()
        job, rec = self.run_one(m, "accurate", False, x)
        self.assertIs(m.got[0][0], x)
        self.assertNotIn("level", rec)
        v = s.record_view(rec)
        self.assertEqual((v["level"], v["level_n"], job.snapshot()["level"]), (False, 0, False))

    def test_whisper_on_gets_lifted_sound(self):
        m, x = Hears(), meeting()
        before = x.copy()
        with mock.patch.object(s, "detect_speech", side_effect=AssertionError("Whisper 길에서는 말소리 찾기 모델을 쓰지 않는다")):
            job, rec = self.run_one(m, "accurate", True, x)
        self.assertTrue(np.array_equal(m.got[0][0], s.even_loudness(x)))
        self.assertTrue(np.array_equal(x, before))
        self.assertTrue(m.got[0][1]["vad_filter"])
        v = s.record_view(rec)
        self.assertEqual((v["level"], v["level_n"], job.snapshot()["level"]), (True, 1, True))

    def test_on_but_nothing_to_lift(self):
        m, x = Hears(), noise(12, 0.01, 3)
        _, rec = self.run_one(m, "fast", True, x)
        self.assertIs(m.got[0][0], x)
        self.assertEqual((rec["level"], rec["level_n"]), (True, 0))

    def test_failure_falls_back(self):
        m, x = Hears(), meeting()
        with mock.patch.object(s, "lift_audio", side_effect=MemoryError()):
            _, rec = self.run_one(m, "accurate", True, x)
        self.assertIs(m.got[0][0], x)
        self.assertNotIn("level", rec)

    def test_speakers_hear_the_original(self):
        x, heard = meeting(), []
        with mock.patch.object(s, "diarize", lambda audio, *a: heard.append(audio) or [(0.0, 3.0, 0)]):
            self.run_one(Hears(), "accurate", True, x, speakers="2")
        self.assertIs(heard[0], x)

    def cohere(self, level, sound, detect):
        tf.reset()
        clips = []
        real = tf.CohereAsrV2Processor.apply_transcription_request

        def spy(self_, audio, *a, **k):
            clips.append(np.array(audio))
            return real(self_, audio, *a, **k)
        with mock.patch.object(tf.CohereAsrV2Processor, "apply_transcription_request", spy), mock.patch.object(s, "detect_speech", detect):
            _, rec = self.run_one(s.CohereModel(TMP / "m"), "cohere", level, sound)
        return clips, rec

    def test_cohere(self):
        x = meeting(20)
        all_of = lambda a, sr=SR: [(0.0, len(a) / SR)]
        clips, rec = self.cohere(False, x, all_of)
        self.assertTrue(np.array_equal(np.concatenate(clips), x))
        self.assertNotIn("level", rec)
        clips, rec = self.cohere(True, x, all_of)
        self.assertTrue(np.array_equal(np.concatenate(clips), s.even_loudness(x)))
        self.assertEqual((rec["level"], rec["level_n"], rec["engine"]), (True, 1, "cohere"))

    def test_cohere_rescues_a_dropped_stretch(self):
        x = meeting(20, 0.012, 0.012)
        ears = lambda a, sr=SR: [(0.0, len(a) / SR)] if np.abs(a).max() > 0.05 else []      # 작은 소리는 못 듣는다
        self.assertEqual(self.cohere(False, x, ears)[0], [])
        clips, rec = self.cohere(True, x, ears)
        self.assertEqual(len(np.concatenate(clips)), len(x))
        self.assertEqual(rec["level_n"], 1)

    def test_record_file_keeps_the_mark(self):
        _, rec = self.run_one(Hears(), "accurate", True, meeting())
        got = s.import_record(s.record_file(rec))
        self.assertEqual((got["level"], got["level_n"]), (True, 1))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
