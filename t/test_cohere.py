# -*- coding: utf-8 -*-
"""Cohere(시험용) 엔진 시험: 순수 함수 + 가짜 torch/transformers/torchaudio 로 CohereModel 흐름 확인.

진짜 모델은 돌리지 않는다. 가짜 모듈은 t/cohere_stub/ 에 있고, 이 시험에서만 sys.path 에 넣는다.
sorigul.py 는 임시 폴더에 복사해서 불러오므로 pkg/ 에 log.txt 등을 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_cohere.py   (끝에 "RESULT: n passed, m failed")
글은 모두 지어낸 문장이다.
"""
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-cohere-"))
(TMP / "Sorigul" / "app").mkdir(parents=True)
shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / "sorigul.py", TMP / "Sorigul" / "app" / "sorigul.py")
os.environ.pop("SORIGUL_FAKE", None)
sys.path.insert(0, str(TMP / "Sorigul" / "app"))
sys.path.insert(0, str(ROOT / "t" / "cohere_stub"))

import numpy as np  # noqa: E402
import sorigul as s  # noqa: E402
import torch  # noqa: E402  (가짜)
import transformers as tf  # noqa: E402  (가짜)

assert getattr(torch, "__version__", "") == "0.0-stub", "stub torch not used"


def words_of(pairs):
    return [(w, a, b) for w, a, b in pairs]


class PlanWindows(unittest.TestCase):
    def test_pad_and_merge_short_gaps(self):
        self.assertEqual(s.plan_windows([(1, 3), (3.5, 5), (10, 12)], 60), [(0.8, 5.2), (9.8, 12.2)])

    def test_no_merge_when_too_long(self):
        w = s.plan_windows([(0, 20), (20.5, 35)], 40)
        self.assertEqual(w, [(0.0, 20.2), (20.3, 35.2)])  # 이으면 30초를 넘는다

    def test_long_region_cut_at_quietest_frame(self):
        rms = np.ones(700)
        rms[250] = 0.01   # 25.0~25.1초
        w = s.plan_windows([(0, 70)], 70, rms)
        self.assertEqual(w[0], (0.0, 25.05))
        self.assertTrue(all(b - a <= 30.0 + 1e-9 for a, b in w))
        self.assertEqual(w[-1][1], 70.0)

    def test_quiet_frame_before_20s_ignored(self):
        rms = np.ones(700)
        rms[100] = 0.0    # 10초: 20초보다 앞이라 쓰지 않는다
        rms[280] = 0.5    # 28초
        w = s.plan_windows([(0, 70)], 70, rms)
        self.assertEqual(w[0], (0.0, 28.05))

    def test_hard_cut_without_levels(self):
        self.assertEqual(s.plan_windows([(0, 70)], 70), [(0.0, 30.0), (30.0, 60.0), (60.0, 70.0)])

    def test_empty_and_clamped(self):
        self.assertEqual(s.plan_windows([], 10), [])
        self.assertEqual(s.plan_windows([(0.05, 9.95)], 10), [(0.0, 10.0)])

    def test_windows_ordered_and_within_limit(self):
        regions = [(i * 7.0, i * 7.0 + 5.5) for i in range(30)]
        w = s.plan_windows(regions, 220)
        self.assertTrue(all(b - a <= 30.0 for a, b in w))
        self.assertTrue(all(w[i][1] <= w[i + 1][0] for i in range(len(w) - 1)))


class Sentences(unittest.TestCase):
    def test_punctuation_closes_sentence_and_window_shift(self):
        segs = s.cohere_segments("안녕하세요, 여러분. 오늘은 계획을 봅니다! 그리고",
                                 words_of([("안녕하세요,", 0.1, 0.6), ("여러분.", 0.7, 1.0), ("오늘은", 1.2, 1.5),
                                           ("계획을", 1.6, 1.9), ("봅니다!", 2.0, 2.4), ("그리고", 2.5, 2.8)]), 10, 40)
        self.assertEqual([x["text"] for x in segs], ["안녕하세요, 여러분.", "오늘은 계획을 봅니다!", "그리고"])
        self.assertEqual((segs[0]["start"], segs[0]["end"]), (10.1, 11.0))
        self.assertEqual((segs[1]["start"], segs[1]["end"]), (11.2, 12.4))

    def test_gap_closes_sentence(self):
        segs = s.cohere_segments("하나 둘 셋 넷", words_of([("하나", 0, 0.5), ("둘", 0.6, 1.0),
                                                       ("셋", 3.0, 3.4), ("넷", 3.5, 3.9)]), 0, 10)
        self.assertEqual([x["text"] for x in segs], ["하나 둘", "셋 넷"])

    def test_length_limit_closes_sentence(self):
        words = [("말%d" % i, i * 1.0, i * 1.0 + 0.8) for i in range(25)]
        segs = s.cohere_segments(" ".join(w for w, _, _ in words), words, 0, 30)
        self.assertGreaterEqual(len(segs), 2)
        self.assertTrue(all(x["end"] - x["start"] <= s.SENT_MAX for x in segs))
        self.assertEqual(" ".join(x["text"] for x in segs), " ".join(w for w, _, _ in words))

    def test_loose_match_nfkc_case_and_punct_only_token(self):
        # 글에는 전각 글자·대문자·문장부호만인 조각, 시각 목록에는 정규화된 낱말 (문장부호만인 낱말 없음)
        segs = s.cohere_segments("ＡＢＣ 회의 - Plan 확인.",
                                 words_of([("abc", 0.0, 0.4), ("회의", 0.5, 0.9), ("plan", 1.0, 1.3), ("확인.", 1.4, 1.8)]),
                                 100, 110)
        self.assertEqual(len(segs), 1)
        self.assertEqual(segs[0]["text"], "ＡＢＣ 회의 - Plan 확인.")
        self.assertEqual((segs[0]["start"], segs[0]["end"]), (100.0, 101.8))

    def test_token_without_timed_word_borrows_from_neighbours(self):
        segs = s.cohere_segments("하나. … 둘.", words_of([("하나.", 1.0, 1.5), ("둘.", 4.0, 4.4)]), 0, 10)
        self.assertEqual([x["text"] for x in segs], ["하나.", "…", "둘."])
        self.assertEqual((segs[1]["start"], segs[1]["end"]), (1.5, 4.0))
        starts = [x["start"] for x in segs]
        self.assertEqual(starts, sorted(starts))

    def test_spelling_difference_still_matched(self):
        segs = s.cohere_segments("가나다 라마바 사아", words_of([("가나다", 0, 1), ("라마-바", 1.2, 2), ("사아", 2.2, 3)]), 0, 5)
        self.assertEqual(len(segs), 1)
        self.assertEqual((segs[0]["start"], segs[0]["end"]), (0.0, 3.0))

    def test_no_word_times_spreads_by_characters(self):
        segs = s.cohere_segments("짧은 말. 이것은 조금 더 긴 문장이에요.", None, 10, 20)
        self.assertEqual([x["text"] for x in segs], ["짧은 말.", "이것은 조금 더 긴 문장이에요."])
        self.assertEqual(segs[0]["start"], 10.0)
        self.assertEqual(segs[-1]["end"], 20.0)
        self.assertLess(segs[0]["end"] - segs[0]["start"], segs[1]["end"] - segs[1]["start"])

    def test_text_without_spaces_uses_spread(self):
        words = [(ch, i * 0.2, i * 0.2 + 0.15) for i, ch in enumerate("今日は会議です")]
        segs = s.cohere_segments("今日は会議です。明日も。", words, 0, 4)
        self.assertEqual([x["text"] for x in segs], ["今日は会議です。", "明日も。"])

    def test_empty_text(self):
        self.assertEqual(s.cohere_segments("   ", [("a", 0, 1)], 0, 5), [])
        self.assertEqual(s.cohere_segments("", None, 0, 5), [])

    def test_times_clamped_to_window(self):
        segs = s.cohere_segments("하나 둘", words_of([("하나", -0.5, 0.5), ("둘", 0.6, 12.0)]), 5, 15)
        self.assertEqual((segs[0]["start"], segs[0]["end"]), (5.0, 15.0))


class Helpers(unittest.TestCase):
    def test_energy_speech(self):
        a = np.zeros(16000 * 5, dtype=np.float32)
        a[16000:32000] = 0.3 * np.sin(np.arange(16000) * 0.3)
        self.assertEqual(s.energy_speech(a), [(0.99, 2.01)])
        self.assertEqual(s.energy_speech(np.zeros(16000, dtype=np.float32)), [])

    def test_detect_speech_silence(self):
        self.assertEqual(s.detect_speech(np.zeros(16000 * 3, dtype=np.float32)), [])

    def test_http_denied(self):
        class Resp:
            status_code = 403

        class HfErr(Exception):
            response = Resp()

        class GatedRepoError(Exception):
            pass

        try:
            try:
                raise HfErr("forbidden")
            except HfErr as e:
                raise RuntimeError("wrapped") from e
        except RuntimeError as outer:
            self.assertTrue(s.http_denied(outer))
        self.assertTrue(s.http_denied(GatedRepoError()))
        self.assertFalse(s.http_denied(OSError("network down")))

    def test_download_error_texts(self):
        self.assertIn("로그인", s.download_error_text("cohere", True))
        self.assertIn("인터넷", s.download_error_text("cohere", False))
        self.assertEqual(s.download_error_text("accurate", False),
                         "음성 인식 모델을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.")

    def test_model_missing_per_model(self):
        d = TMP / "m-cohere"
        d.mkdir()
        self.assertEqual(s.model_missing("cohere", d),
                         ["config.json", "processor_config.json", "tokenizer.json", "model.safetensors",
                          "alignment_tokenizer/"])
        for f in ("config.json", "processor_config.json", "tokenizer.json", "model.safetensors"):
            (d / f).write_text("{}")
        (d / "alignment_tokenizer").mkdir()
        self.assertEqual(s.model_missing("cohere", d), ["alignment_tokenizer/"])
        (d / "alignment_tokenizer" / "tokenizer.json").write_text("{}")
        self.assertEqual(s.model_missing("cohere", d), [])
        w = TMP / "m-fast"
        w.mkdir()
        self.assertEqual(s.model_missing("fast", w), ["model.bin"])
        self.assertEqual(s.MODELS["fast"]["allow"], s.MODEL_FILES)
        self.assertNotIn("ignore", s.MODELS["accurate"])

    def test_cohere_installed_with_stub_modules(self):
        self.assertTrue(s.cohere_installed())


class Plumbing(unittest.TestCase):
    """진짜 CohereModel 코드를 가짜 모듈로 돌려 본다."""
    REGIONS = [(1.0, 5.0), (20.0, 24.0), (40.0, 75.0)]

    def setUp(self):
        tf.reset()
        del torch.calls["threads"][:]
        self._detect = s.detect_speech
        s.detect_speech = lambda audio, sr=16000: list(self.REGIONS)
        tf.knobs["text_for"] = lambda i, n: "창 %d 첫 문장입니다. 둘째 문장도 있어요." % (i + 1)
        self.audio = np.zeros(16000 * 80, dtype=np.float32)

    def tearDown(self):
        s.detect_speech = self._detect

    def model(self):
        return s.CohereModel(TMP / "model-dir", threads=3)

    def run_all(self, m, **kw):
        segs, info = m.transcribe(self.audio, **kw)
        return [(x.start, x.end, x.text) for x in segs], info

    def test_word_timed_path(self):
        m = self.model()
        self.assertEqual(tf.log["load"][1][2], ["dtype"])  # dtype=float32, device_map/trust_remote_code 없음
        prog = []
        segs, info = self.run_all(m, language="ko", on_progress=prog.append, vad_filter=True, beam_size=5)
        windows = s.plan_windows(self.REGIONS, 80.0, s.frame_rms(self.audio))
        self.assertEqual(len(tf.log["requests"]), len(windows))
        self.assertTrue(all(r["language"] == "ko" for r in tf.log["requests"]))
        self.assertTrue(all(g == ["audio_chunk_index", "decoder_input_ids", "output_scores", "return_alignment_logits", "return_dict_in_generate"]
                            for g in tf.log["generate"]), tf.log["generate"])
        self.assertTrue(all("num_beams" not in g for g in tf.log["generate"]))
        self.assertEqual(len(tf.log["align"]), len(windows))
        self.assertTrue(all(a["chunk_index"] == [(0, None)] for a in tf.log["align"]))
        self.assertEqual(torch.calls["threads"][-1], 3)
        self.assertEqual(len(segs), 2 * len(windows))
        for (ws, we), (a, b) in zip([w for w in windows for _ in (0, 1)], [(x[0], x[1]) for x in segs]):
            self.assertTrue(ws - 1e-6 <= a <= b <= we + 1e-6, (ws, we, a, b))
        starts = [x[0] for x in segs]
        self.assertEqual(starts, sorted(starts))
        self.assertEqual(segs[0][2], "창 1 첫 문장입니다.")
        self.assertEqual(len(prog), len(windows))
        self.assertAlmostEqual(prog[-1], windows[-1][1] / 80.0)
        self.assertEqual(info.language, "ko")

    def test_alignment_fails_then_plain_path(self):
        tf.knobs["align_raise"] = True
        m = self.model()
        segs, _ = self.run_all(m, language="ko")
        n = len(tf.log["requests"])
        self.assertEqual(len(tf.log["align"]), 1)  # 한 번 실패하면 이 작업에서는 다시 하지 않는다
        self.assertEqual(sum(1 for g in tf.log["generate"] if "return_alignment_logits" in g), 1)
        self.assertEqual(sum(1 for g in tf.log["generate"] if "return_alignment_logits" not in g), n - 1)
        # 시각 없이: 문장마다 글자 수로 나눈 시각, 창 안에 있다
        self.assertEqual(len(segs), 2 * n)
        self.assertTrue(all(d["chunk_index"] == [(0, None)] for d in tf.log["decode"] if d["chunk_index"] is not None))
        # 다음 작업에서는 다시 시도한다
        tf.knobs["align_raise"] = False
        before = len(tf.log["align"])
        self.run_all(m, language="ko")
        self.assertEqual(len(tf.log["align"]) - before, n)

    def test_generate_with_alignment_refused_then_plain(self):
        tf.knobs["gen_align_raise"] = True
        m = self.model()
        segs, _ = self.run_all(m, language="en")
        self.assertEqual(len(tf.log["align"]), 0)
        self.assertGreater(len(segs), 0)
        # 첫 창에서만: 점수와 함께 한 번, 점수 탓인지 보려고 점수 없이 한 번. 그 뒤로는 낱말 시각 없이 (점수는 그대로 받는다)
        self.assertEqual(["return_alignment_logits" in g for g in tf.log["generate"]][:3], [True, True, False])
        self.assertEqual(sum(1 for g in tf.log["generate"] if "return_alignment_logits" in g), 2)
        self.assertTrue(all("output_scores" in g for g in tf.log["generate"][2:]))

    def lps(self, m, **kw):
        return [x.avg_logprob for x in m.transcribe(self.audio, **kw)[0]]

    def test_scores_of_each_window(self):
        """창의 점수 = 고른(가장 큰) 토큰들의 로그 확률 평균. 그 창의 문장마다 같은 값을 붙인다. 모델을 한 번 더 돌리지 않는다."""
        rows = lambda i: [[3.0, 1.0, 0.0], [0.0, 0.5 * i, -float("inf")], [1000.0, -1000.0, 0.0]]
        tf.knobs["scores_for"] = rows
        want = [round(sum(max(r) - max(r) - np.log(sum(np.exp(v - max(r)) for v in r)) for r in rows(i)) / 3, 6) for i in range(9)]
        for words in (True, False):
            tf.knobs["align_raise"] = not words
            m = self.model()
            tf.log["generate"].clear()
            lps = self.lps(m, language="ko")
            n = len(lps) // 2
            self.assertEqual([round(x, 6) for x in lps[::2]], want[:n])
            self.assertEqual(lps[::2], lps[1::2])
            self.assertEqual(len(tf.log["generate"]), n)
            self.assertEqual(s.heard_lp(s._Seg(0, 1, "가", lps[0])), round(want[0], 3))

    def test_a_version_that_takes_no_scores_still_gives_words(self):
        tf.knobs["reject_scores"] = True
        m = self.model()
        self.assertEqual(set(self.lps(m, language="ko")), {None})
        n = len(tf.log["requests"])
        self.assertEqual(len(tf.log["align"]), n)            # 낱말 시각은 그대로
        self.assertEqual(sum(1 for g in tf.log["generate"] if "output_scores" in g), 1)      # 한 번 거절당하면 이 작업에서는 다시 달라고 하지 않는다

    def test_scores_that_cannot_be_read_are_left_out(self):
        for bad in (lambda i: [], lambda i: [["x"]], lambda i: [[]]):
            tf.knobs["scores_for"] = bad
            self.assertEqual(set(self.lps(self.model(), language="ko")), {None})

    def test_cancel_between_windows(self):
        m = self.model()
        ev = threading.Event()
        segs, _ = m.transcribe(self.audio, language="ko", cancel=ev, on_progress=lambda p: ev.set())
        got = []
        with self.assertRaises(s.Cancelled):
            for x in segs:
                got.append(x)
        self.assertEqual(len(tf.log["requests"]), 1)
        self.assertEqual(len(got), 2)

    def test_auto_language_is_none(self):
        m = self.model()
        segs, info = self.run_all(m, language="auto")
        self.assertTrue(tf.log["requests"] and all(r["language"] is None for r in tf.log["requests"]))
        self.assertTrue(all(a["language"] is None for a in tf.log["align"]))
        self.assertIsNone(info.language)

    def test_dtype_refused_retries_torch_dtype(self):
        tf.knobs["reject_dtype"] = True
        m = self.model()
        self.assertEqual(m.model.dtype, "float32")
        self.assertEqual([x[2] for x in tf.log["load"] if x[0] == "model"], [["dtype"], ["torch_dtype"]])

    def test_no_speech_no_segments(self):
        self.REGIONS = []
        m = self.model()
        segs, _ = self.run_all(m, language="ko")
        self.assertEqual(segs, [])
        self.assertEqual(tf.log["requests"], [])

    def test_plain_path_failure_propagates(self):
        m = self.model()
        tf.knobs["gen_align_raise"] = True
        real = m.model.generate
        m.model.generate = lambda **kw: (_ for _ in ()).throw(RuntimeError("model broke"))
        with self.assertRaises(RuntimeError):
            self.run_all(m, language="ko")
        m.model.generate = real


if __name__ == "__main__":
    runner = unittest.TextTestRunner(verbosity=2, stream=sys.stdout)
    res = runner.run(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]))
    failed = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - failed, failed))
    shutil.rmtree(str(TMP), ignore_errors=True)
    sys.exit(1 if failed else 0)
