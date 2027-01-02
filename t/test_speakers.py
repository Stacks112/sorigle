# -*- coding: utf-8 -*-
"""말한 사람 나누기(1.4.0, 1.4.1 에서 다듬기·나누기·합치기)와 회의록 말투 따라 쓰기 시험.

진짜 화자 분리 부품과 모델은 받지도 돌리지도 않는다 (SORIGUL_FAKE=1, SORIGUL_FAKE_SPEAKERS).
- 낱개 시험: 조각에 화자 붙이기, 문단·글·자막의 표시, 이름 바꾸기, 모델 내려받기(이 PC 안의 가짜 서버), 회의록 보기 뼈대와 프롬프트
- API 시험: 준비(설치) 흐름, 받아쓰기와 함께 나누기, 이미 받아쓴 기록 나누기, 실패했을 때 글은 그대로 남는지
sorigul.py 는 임시 폴더에 복사해서 쓰므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_speakers.py   (끝에 "RESULT: n passed, m failed")
"""
import hashlib
import http.server
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-speakers-"))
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


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


def seg(a, b, text="말"):
    return {"start": a, "end": b, "text": text}


# ---------------------------------------------------------------- 낱개 시험
class Assign(unittest.TestCase):
    def test_parse(self):
        self.assertEqual([s.parse_speakers(v) for v in ("", "0", "off", "auto", "AUTO", "2", "8", " 3 ")],
                         ["", "", "", "auto", "auto", "2", "8", "3"])
        self.assertEqual([s.parse_speakers(v) for v in ("1", "9", "x", "2.5", "-2")], [None] * 5)

    def test_majority_overlap_and_first_come_numbering(self):
        segs = [seg(0, 4), seg(4, 8), seg(8, 12), seg(12, 16)]
        turns = [(0, 3.5, 7), (3.5, 9.0, 2), (9.0, 16, 7)]
        n = s.assign_speakers(segs, turns, merge_small=False)
        self.assertEqual(n, 2)
        self.assertEqual([x["spk"] for x in segs], [1, 2, 1, 1])   # 7 이 먼저 말했으니 1번

    def test_no_overlap_uses_nearest_or_previous(self):
        segs = [seg(0, 2), seg(3, 4), seg(30, 31)]
        turns = [(0, 2, 0), (4.5, 6, 1)]
        s.assign_speakers(segs, turns, merge_small=False)
        self.assertEqual([x["spk"] for x in segs], [1, 2, 2])       # 가운데는 0.5초 뒤의 화자, 끝은 앞 조각의 화자

    def test_small_cluster_is_merged_only_when_asked(self):
        segs = [seg(0, 60), seg(60, 61), seg(61, 120), seg(120, 200)]
        turns = [(0, 60, 0), (60, 61, 5), (61, 120, 0), (120, 200, 1)]
        self.assertEqual(s.assign_speakers(segs, turns, merge_small=True), 2)
        self.assertEqual([x["spk"] for x in segs], [1, 1, 1, 2])
        self.assertEqual(s.assign_speakers(segs, turns, merge_small=False), 3)

    def test_nothing_to_assign_clears_old_labels(self):
        segs = [dict(seg(0, 2), spk=3), dict(seg(2, 4, "  "), spk=1)]
        self.assertEqual(s.assign_speakers(segs, []), 0)
        self.assertTrue(all("spk" not in x for x in segs))
        self.assertEqual(s.speaker_count(segs), 0)


class Split(unittest.TestCase):
    """한 조각에 두 사람 말이 들어 있을 때 문장 사이에서 나누기 (1.4.1). 글은 지어낸 것."""

    def test_question_and_answer_in_one_piece_are_split(self):
        segs = [seg(0, 10, "이번 주 일정은 어떻게 되나요? 금요일까지 마무리하겠습니다.")]
        n = s.assign_speakers(segs, [(0, 4.6, "a"), (4.8, 10, "b")])
        self.assertEqual(n, 2)
        self.assertEqual([(x["text"], x["spk"]) for x in segs],
                         [("이번 주 일정은 어떻게 되나요?", 1), ("금요일까지 마무리하겠습니다.", 2)])
        self.assertEqual((segs[0]["start"], segs[1]["end"]), (0, 10))
        self.assertAlmostEqual(segs[0]["end"], segs[1]["start"])
        self.assertTrue(4 < segs[0]["end"] < 6)

    def test_three_sentences_keep_same_speaker_together(self):
        segs = [seg(0, 12, "첫 문장입니다. 둘째 문장도 제가 합니다. 그건 제가 답하겠습니다.")]
        s.assign_speakers(segs, [(0, 8, "a"), (8, 12, "b")], merge_small=False)
        self.assertEqual([x["spk"] for x in segs], [1, 2])
        self.assertEqual(segs[0]["text"], "첫 문장입니다. 둘째 문장도 제가 합니다.")

    def test_left_alone_when_second_voice_is_brief_or_one_sentence(self):
        for segs, turns in (
            ([seg(0, 10, "첫 문장입니다. 둘째 문장입니다.")], [(0, 9.5, "a"), (9.5, 10, "b")]),      # 0.5초뿐
            ([seg(0, 10, "문장 부호가 하나뿐인 긴 말입니다")], [(0, 5, "a"), (5, 10, "b")]),          # 나눌 자리가 없다
            ([seg(0, 1.2, "네. 맞아요.")], [(0, 0.6, "a"), (0.6, 1.2, "b")]),                          # 너무 짧은 조각
            ([seg(0, 10, "첫 문장입니다. 둘째 문장입니다.")], [(0, 10, "a")]),
        ):
            before = [dict(x) for x in segs]
            s.split_mixed_segments(segs, sorted(turns))
            self.assertEqual(segs, before)

    def test_keeps_other_fields_and_bad_pieces(self):
        segs = [dict(seg(0, 10, "묻는 말입니까? 답하는 말입니다."), words=[1]), {"text": "시각이 없는 조각"}]
        s.split_mixed_segments(segs, [(0, 5, "a"), (5, 10, "b")])
        self.assertEqual(len(segs), 3)
        self.assertEqual(segs[0]["words"], [1])
        self.assertEqual(segs[2], {"text": "시각이 없는 조각"})


class Smooth(unittest.TestCase):
    """문장 도중에 잠깐 다른 사람으로 갈린 조각 다듬기 (1.4.1). 글은 지어낸 것."""

    def run_on(self, texts, raw, times=None):
        if times is None:
            times, at = [], 0.0
            for text in texts:
                d = 1.5 if len(text) < 15 else 3.8
                times.append((at, at + d))
                at += d + 0.2
        segs = [seg(a, b, t) for (a, b), t in zip(times, texts)]
        return s.smooth_speakers(segs, list(raw))

    def test_tail_of_a_sentence_goes_back_to_the_same_speaker(self):
        out = self.run_on(["먼저 말씀드리면 이 방식은.", "질문을 던져서 답을 끌어내는", "방식이고요.", "그래서 다음으로 넘어가겠습니다.",
                           "네 알겠습니다."], ["a", "a", "b", "a", "a"])
        self.assertEqual(out, ["a"] * 5)

    def test_piece_that_runs_on_into_the_next_goes_back(self):
        out = self.run_on(["첫 문장입니다.", "그래서 제가", "말씀드린 대로 진행하겠습니다.", "좋습니다.", "네."],
                          ["a", "b", "a", "a", "a"])
        self.assertEqual(out, ["a"] * 5)

    def test_real_short_answers_stay(self):
        # 앞 문장이 끝난 뒤의 짧은 대답, 긴 말, 서로 다른 두 사람 사이, 한참 뒤에 나온 말은 그대로 둔다
        keep = ["a", "b", "a", "a"]
        self.assertEqual(self.run_on(["질문이 있습니까?", "네 있습니다.", "말씀하세요.", "감사합니다."], keep), keep)
        long_text = "이건 서른 자가 훌쩍 넘어가는 꽤 긴 말이라서 잠깐 갈린 조각으로 보지 않습니다"
        self.assertEqual(self.run_on(["먼저 말씀드리면", long_text, "그렇습니다.", "네."], keep), keep)
        self.assertEqual(self.run_on(["먼저 말씀드리면", "방식이고요.", "그렇군요.", "네."], ["a", "b", "c", "c"]), ["a", "b", "c", "c"])
        far = [(0, 3.8), (9, 10), (15, 18), (19, 20)]
        self.assertEqual(self.run_on(["먼저 말씀드리면", "방식이고요.", "그렇군요.", "네."], keep, far), keep)

    def test_text_without_punctuation_is_left_alone(self):
        raw = ["a", "a", "b", "a", "a"]
        self.assertEqual(self.run_on(["가 나 다", "라 마 바", "사 아", "자 차 카", "타 파 하"], raw), raw)

    def test_assign_uses_it(self):
        segs = [seg(0, 4, "먼저 말씀드리면 이 방식은."), seg(4, 8, "질문을 던져서 답을 끌어내는"), seg(8.1, 9, "방식이고요."),
                seg(9.2, 13, "그래서 다음으로 넘어가겠습니다."), seg(13.5, 20, "그 다음은 제가 이어서 설명하겠습니다.")]
        n = s.assign_speakers(segs, [(0, 8, "a"), (8, 9.1, "x"), (9.1, 13, "a"), (13.4, 20, "b")], merge_small=False)
        self.assertEqual((n, [x["spk"] for x in segs]), (2, [1, 1, 1, 1, 2]))


class Text(unittest.TestCase):
    SEGS = [dict(seg(0, 2, "안녕하세요."), spk=1), dict(seg(2.2, 4, "반갑습니다."), spk=1),
            dict(seg(4.1, 6, "네, 시작할게요."), spk=2), dict(seg(70, 72, "다음 안건입니다."), spk=1)]

    def test_paragraph_breaks_on_speaker_change(self):
        paras = s.build_paragraphs(self.SEGS)
        self.assertEqual([(p["spk"], len(p["texts"])) for p in paras], [(1, 2), (2, 1), (1, 1)])

    def test_text_and_srt_carry_labels(self):
        self.assertEqual(s.to_text(self.SEGS, timestamps=True),
                         "[00:00] 참석자 1: 안녕하세요. 반갑습니다.\n\n[00:04] 참석자 2: 네, 시작할게요.\n\n"
                         "[01:10] 참석자 1: 다음 안건입니다.\n")
        self.assertTrue(s.to_text(self.SEGS).startswith("참석자 1: 안녕하세요."))
        self.assertIn("\n참석자 2: 네, 시작할게요.\n", s.to_srt(self.SEGS))

    def test_names_replace_default_labels(self):
        names = {"2": "박준호"}
        self.assertIn("[00:04] 박준호: 네", s.to_text(self.SEGS, True, names))
        self.assertIn("[00:00] 참석자 1: ", s.to_text(self.SEGS, True, names))
        self.assertIn("\n박준호: 네, 시작할게요.\n", s.to_srt(self.SEGS, names))

    def test_no_labels_without_speakers(self):
        plain = [seg(0, 2, "안녕하세요."), seg(2.2, 4, "반갑습니다.")]
        self.assertEqual(s.to_text(plain, True), "[00:00] 안녕하세요. 반갑습니다.\n")
        self.assertNotIn("참석자", s.to_srt(plain))

    def test_clean_name(self):
        self.assertEqual(s.clean_spk_name("  김  민지 "), "김 민지")
        self.assertEqual(s.clean_spk_name("김\n민지"), "김 민지")      # 줄바꿈은 빈칸 하나로
        for bad in ("", "   ", "가" * 21, "김:민지", "[김]", "김]"):
            self.assertIsNone(s.clean_spk_name(bad), bad)


class Rename(unittest.TestCase):
    def setUp(self):
        self.rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
        segs = [dict(x) for x in Text.SEGS]
        script = s.to_text(segs, True).replace("반갑습니다.", "반갑습니다. 참석자 1: 이라고 적힌 말")   # 사용자가 고친 글
        s.save_record({"id": self.rid, "title": "t", "filename": "a.m4a", "created": time.time(), "duration": 72,
                       "segments": segs, "script": script, "docs": {}})

    def test_rename_changes_only_paragraph_prefix(self):
        rec = s.rename_speaker(self.rid, 1, "김민지")
        self.assertEqual(rec["spk_names"], {"1": "김민지"})
        lines = [x for x in rec["script"].split("\n") if x]
        self.assertTrue(lines[0].startswith("[00:00] 김민지: 안녕하세요."))
        self.assertIn("참석자 1: 이라고 적힌 말", lines[0])            # 문단 안의 글은 그대로
        self.assertTrue(lines[1].startswith("[00:04] 참석자 2: "))
        self.assertTrue(lines[2].startswith("[01:10] 김민지: "))
        view = s.record_view(s.load_record(self.rid))
        self.assertEqual(view["speakers"], 2)
        self.assertEqual(view["speaker_names"], [{"n": 1, "name": "김민지"}, {"n": 2, "name": "참석자 2"}])

    def test_rename_twice_and_back_to_default(self):
        s.rename_speaker(self.rid, 2, "박준호")
        rec = s.rename_speaker(self.rid, 2, "박 대리")
        self.assertIn("[00:04] 박 대리: ", rec["script"])
        rec = s.rename_speaker(self.rid, 2, "참석자 2")
        self.assertEqual(rec["spk_names"], {})
        self.assertIn("[00:04] 참석자 2: ", rec["script"])

    def test_refuses_duplicate_and_unknown(self):
        with self.assertRaises(s.UserError):
            s.rename_speaker(self.rid, 2, "참석자 1")
        s.rename_speaker(self.rid, 1, "김민지")
        with self.assertRaises(s.SameSpeakerName):
            s.rename_speaker(self.rid, 2, "김민지")
        with self.assertRaises(s.UserError):
            s.rename_speaker(self.rid, 5, "누구")

    def test_same_name_with_merge_makes_one_speaker(self):
        s.rename_speaker(self.rid, 1, "김민지")
        rec = s.rename_speaker(self.rid, 2, "김민지", merge=True)
        self.assertEqual({x["spk"] for x in rec["segments"]}, {1})
        self.assertEqual(rec["spk_names"], {"1": "김민지"})
        lines = [x for x in rec["script"].split("\n") if x]
        self.assertTrue(all("] 김민지: " in x for x in lines), lines)
        self.assertIn("참석자 1: 이라고 적힌 말", lines[0])            # 문단 안의 글은 그대로
        view = s.record_view(s.load_record(self.rid))
        self.assertEqual((view["speakers"], view["speaker_names"]), (1, [{"n": 1, "name": "김민지"}]))

    def test_merge_into_default_label_keeps_the_other_number(self):
        rec = s.rename_speaker(self.rid, 1, "참석자 2", merge=True)
        self.assertEqual({x["spk"] for x in rec["segments"]}, {2})
        self.assertEqual(rec["spk_names"], {})
        self.assertNotIn("참석자 1: 안녕", rec["script"])
        self.assertTrue(rec["script"].startswith("[00:00] 참석자 2: 안녕하세요."))
        with self.assertRaises(KeyError):
            s.rename_speaker("20200101-000000-aaaaaa", 1, "누구")


class Download(unittest.TestCase):
    """spk_download: 크기와 SHA-256 이 맞을 때만 제자리에 두고, 묶음에서는 정해 둔 파일 하나만 꺼낸다."""

    @classmethod
    def setUpClass(cls):
        cls.www = TMP / "www"
        cls.www.mkdir(exist_ok=True)
        cls.model = b"ONNX" + bytes(range(256)) * 40
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:bz2") as tar:
            for name, data in (("pack/readme.txt", b"hello"), ("pack/model.onnx", cls.model)):
                info = tarfile.TarInfo(name)
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
        cls.pack = buf.getvalue()
        (cls.www / "pack.tar.bz2").write_bytes(cls.pack)
        (cls.www / "plain.onnx").write_bytes(cls.model)
        cls.hits = []

        class H(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                cls.hits.append(self.path)
                return super().do_GET()
        cls.port = free_port()
        cls.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", cls.port), lambda *a, **k: H(*a, directory=str(cls.www), **k))
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    def setUp(self):
        self.dir = TMP / ("spk-%d" % int.from_bytes(os.urandom(6), "big"))
        self.keep = s.spk_dir
        s.spk_dir = lambda: self.dir
        self.job = s.SpkInstall()
        sha = lambda b: hashlib.sha256(b).hexdigest()  # noqa: E731
        base = "http://127.0.0.1:%d/" % self.port
        self.packed = {"url": base + "pack.tar.bz2", "sha256": sha(self.pack), "bytes": len(self.pack),
                       "member": "pack/model.onnx", "out": "segmentation.onnx",
                       "out_sha256": sha(self.model), "out_bytes": len(self.model)}
        self.plain = {"url": base + "plain.onnx", "sha256": sha(self.model), "bytes": len(self.model),
                      "member": "", "out": "embedding.onnx", "out_sha256": sha(self.model), "out_bytes": len(self.model)}

    def tearDown(self):
        s.spk_dir = self.keep

    def names(self):
        return sorted(p.name for p in self.dir.iterdir()) if self.dir.exists() else []

    def test_packed_and_plain_land_in_place(self):
        s.spk_download(self.job, self.packed, 0)
        s.spk_download(self.job, self.plain, self.packed["bytes"])
        self.assertEqual(self.names(), ["embedding.onnx", "segmentation.onnx"])
        self.assertEqual((self.dir / "segmentation.onnx").read_bytes(), self.model)
        self.assertEqual(self.job.done, self.packed["bytes"] + self.plain["bytes"])

    def test_second_time_does_not_download_again(self):
        s.spk_download(self.job, self.plain, 0)
        n = len(self.hits)
        s.spk_download(self.job, self.plain, 0)
        self.assertEqual(len(self.hits), n)

    def test_wrong_hash_or_size_leaves_nothing(self):
        for change in ({"sha256": "0" * 64}, {"bytes": len(self.model) - 1}, {"bytes": len(self.model) + 1}):
            with self.assertRaises(RuntimeError):
                s.spk_download(self.job, dict(self.plain, **change), 0)
            self.assertEqual(self.names(), [], change)
        with self.assertRaises(RuntimeError):
            s.spk_download(self.job, dict(self.packed, out_sha256="1" * 64), 0)
        self.assertEqual(self.names(), [])
        with self.assertRaises(KeyError):
            s.spk_download(self.job, dict(self.packed, member="pack/none.onnx"), 0)
        self.assertEqual(self.names(), [])

    def test_cancel_leaves_nothing(self):
        self.job.cancel.set()
        with self.assertRaises(s.Cancelled):
            s.spk_download(self.job, self.plain, 0)
        self.assertEqual(self.names(), [])

    def test_real_list_is_pinned(self):
        self.assertEqual([f["out"] for f in s.SPK_FILES], ["segmentation.onnx", "embedding.onnx"])
        for f in s.SPK_FILES:
            self.assertTrue(f["url"].startswith("https://github.com/k2-fsa/sherpa-onnx/releases/download/"))
            self.assertEqual((len(f["sha256"]), len(f["out_sha256"])), (64, 64))
        self.assertEqual(s.SPK_PIP, "sherpa-onnx==2.0.4")
        self.assertFalse(s.speakers_ready())


class Style(unittest.TestCase):
    SAMPLE = ("주간 영업 회의 결과\n\n1. 일시: 2026년 3월 2일\n2. 참석: 김민지, 박준호\n\n"
              "3. 안건\n 가. 지난주 견적 현황을 영업 1팀에서 보고하였고 대형 건 두 개가 다음 달로 미뤄졌음을 공유함.\n"
              " 나. 신규 거래처 방문 일정은 박준호 대리가 정리하여 금요일까지 팀 전체에 공지하기로 함.\n\n4. 결정\n 가. 견적서 양식 통일함.\n")

    def test_skeleton_keeps_short_lines_and_trims_long_ones(self):
        sk = s.style_skeleton(self.SAMPLE)
        lines = sk.split("\n")
        self.assertEqual(lines[0], "주간 영업 회의 결과")
        self.assertIn("3. 안건", lines)
        long_line = next(x for x in lines if x.startswith(" 가. 지난주"))
        self.assertIn(" … ", long_line)
        self.assertTrue(long_line.endswith("공유함."))
        self.assertNotIn("대형 건 두 개", sk)                # 가운데 내용은 빠진다
        self.assertLessEqual(max(len(x) for x in lines), 40)

    def test_skeleton_respects_limit(self):
        sk = s.style_skeleton("\n".join("%d. 항목입니다" % i for i in range(500)))
        self.assertLessEqual(len(sk), s.MINUTES_STYLE_USE)
        self.assertEqual(s.style_skeleton(""), "")

    def test_minutes_prompt_follows_sample_only_when_given(self):
        rec = {"title": "회의", "segments": []}
        sk = s.style_skeleton(self.SAMPLE)
        with_style = s.prompt_doc("minutes", rec, "[00:00] 글", "받아쓴 글", sk)
        self.assertIn("[예전 회의록 보기]\n" + sk + "\n[예전 회의록 보기 끝]", with_style)
        self.assertNotIn("# 회의록", with_style)
        self.assertIn("절대 옮겨 쓰지 마세요", with_style)
        # 1.4.1: 글이 앞에, 부탁이 뒤에 온다 (문서를 잇달아 만들 때 앞부분이 같도록)
        self.assertIn("[받아쓴 글]\n[00:00] 글\n[받아쓴 글 끝]", with_style)
        self.assertLess(with_style.index("[받아쓴 글 끝]"), with_style.index("[예전 회의록 보기]"))
        self.assertTrue(with_style.endswith("[예전 회의록 보기 끝]"))
        heads = {k: s.prompt_doc(k, rec, "[00:00] 글", "받아쓴 글").split("[받아쓴 글 끝]")[0] for k in s.DOC_KINDS}
        self.assertEqual(len(set(heads.values())), 1)        # 세 문서의 앞부분이 글자 하나까지 같다
        plain = s.prompt_doc("minutes", rec, "[00:00] 글", "받아쓴 글")
        self.assertIn("# 회의록", plain)
        self.assertNotIn("예전 회의록", plain)
        self.assertNotIn("예전 회의록", s.prompt_doc("summary", rec, "글", "받아쓴 글", sk))

    def test_speaker_rule_only_for_speaker_records(self):
        with_spk = {"title": "회의", "segments": [dict(seg(0, 1), spk=1)]}
        without = {"title": "회의", "segments": [seg(0, 1)]}
        self.assertIn("말한 사람입니다", s.prompt_doc("summary", with_spk, "글", "받아쓴 글"))
        self.assertIn("말한 사람입니다", s.prompt_notes(with_spk, "글", 1, 2))
        self.assertNotIn("말한 사람입니다", s.prompt_doc("summary", without, "글", "받아쓴 글"))
        self.assertNotIn("말한 사람입니다", s.prompt_doc("summary", with_spk, "메모", "메모"))


# ---------------------------------------------------------------- API 시험 (서버를 따로 띄운다)
class Server:
    def __init__(self, fake_speakers, ollama=False):
        self.dir = TMP / ("srv-%s-%d" % (fake_speakers or "none", int.from_bytes(os.urandom(6), "big")))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_FAKE_INSTALL_STEP="0.5")
        self.stub = None
        if ollama:
            oport = free_port()
            self.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(oport), "gemma3:4b"],
                                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            env["SORIGUL_OLLAMA"] = "http://127.0.0.1:%d" % oport
        else:
            env["SORIGUL_OLLAMA"] = "http://127.0.0.1:%d" % free_port()
        if fake_speakers:
            env["SORIGUL_FAKE_SPEAKERS"] = fake_speakers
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
        for p in (self.proc, self.stub):
            if p is not None:
                p.terminate()
                try:
                    p.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    p.kill()
        self.out.close()

    def call(self, method, path, body=None, raw=False):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        if method == "POST" and data is None:
            data = b""
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if body is not None and not isinstance(body, bytes):
            req.add_header("Content-Type", "application/json")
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

    def transcribe(self, extra=""):
        code, j = self.post("/api/start?name=" + urllib.parse.quote("회의.m4a") + "&lang=ko&quality=fast&auto=none" + extra, AUDIO)
        if code != 200:
            return code, j
        self.wait(lambda st: st["job"] and st["job"]["status"], ("done", "error", "cancelled"), 60)
        job = self.get("/api/state")["job"]
        self.post("/api/reset")
        return 200, job


class Api(unittest.TestCase):
    """부품이 없는 PC에서 시작: 준비 → 받아쓰기와 함께 나누기 → 이름 바꾸기 → 다시 나누기."""

    @classmethod
    def setUpClass(cls):
        cls.srv = Server("", ollama=True)

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_flow(self):
        srv = self.srv
        st = srv.get("/api/state")
        self.assertEqual(st["version"], "1.7.0")
        self.assertEqual((st["speakers"]["ready"], st["speakers"]["install"], st["speakers"]["job"]), (False, None, None))
        self.assertTrue(40 <= st["speakers"]["mb"] <= 80)

        # 부품이 없으면 시작하지 않고 까닭을 말한다. 잘못된 값은 400.
        code, j = srv.transcribe("&speakers=auto")
        self.assertEqual((code, j["error"]), (400, s.SPK_MISSING))
        code, j = srv.transcribe("&speakers=9")
        self.assertEqual((code, j["error"]), (400, "설정이 올바르지 않아요."))

        # 나누지 않은 기록 하나 (나중에 '이미 받아쓴 기록 나누기'에 쓴다)
        code, job = srv.transcribe()
        self.assertEqual((job["status"], job["speakers"], job["spk_count"]), ("done", "", 0))
        plain = job["record_id"]
        rec = srv.get("/api/record?id=" + plain)
        self.assertEqual((rec["speakers"], rec["speaker_names"]), (0, []))
        self.assertNotIn("참석자", rec["script"])
        code, j = srv.post("/api/record/speakers?id=%s&n=auto" % plain)
        self.assertEqual((code, j["error"]), (400, s.SPK_MISSING))

        # 준비하기: 한 번 누르면 설치 → 내려받기 → 끝. 도중에 또 누르면 409.
        self.assertEqual(srv.post("/api/speakers/install")[0], 200)
        code, j = srv.post("/api/speakers/install")
        self.assertEqual((code, j["error"]), (409, "이미 말한 사람 나누기를 준비하는 중이에요."))
        seen = set()
        end = time.time() + 20
        while time.time() < end:
            inst = srv.get("/api/state")["speakers"]["install"]
            seen.add(inst["status"])
            if inst["status"] == "done":
                break
            time.sleep(0.05)
        self.assertEqual(seen, {"installing", "downloading", "done"})
        self.assertTrue(srv.get("/api/state")["speakers"]["ready"])
        srv.post("/api/speakers/install/reset")
        self.assertIsNone(srv.get("/api/state")["speakers"]["install"])

        # 받아쓰기와 함께 나누기
        code, job = srv.transcribe("&speakers=auto")
        self.assertEqual((job["status"], job["speakers"], job["spk_error"]), ("done", "auto", ""))
        self.assertEqual(job["spk_count"], 2)
        rid = job["record_id"]
        rec = srv.get("/api/record?id=" + rid)
        self.assertEqual(rec["speakers"], 2)
        self.assertEqual(rec["speaker_names"], [{"n": 1, "name": "참석자 1"}, {"n": 2, "name": "참석자 2"}])
        paras = [x for x in rec["script"].split("\n") if x]
        self.assertTrue(paras[0].startswith("[00:00] 참석자 1: "), paras[0])
        self.assertTrue(any("] 참석자 2: " in x for x in paras))
        self.assertTrue(all("] 참석자 " in x for x in paras))
        self.assertTrue(srv.get("/api/record/text?id=%s&ts=0" % rid, raw=True).startswith("참석자 1: "))
        self.assertIn("\n참석자 2: ", srv.get("/api/record/srt?id=" + rid, raw=True))
        files = list((srv.dir / "Sorigul" / "받아쓴 글").glob("*.txt"))
        self.assertTrue(any("참석자 2: " in p.read_text(encoding="utf-8-sig") for p in files))

        # 이름 바꾸기
        q = urllib.parse.quote
        code, j = srv.post("/api/record/speaker-name?id=%s&n=2&name=%s" % (rid, q("박준호")))
        self.assertEqual(code, 200)
        self.assertEqual(j["speaker_names"][1], {"n": 2, "name": "박준호"})
        self.assertIn("] 박준호: ", j["script"])
        self.assertNotIn("참석자 2", j["script"])
        self.assertIn("\n박준호: ", srv.get("/api/record/srt?id=" + rid, raw=True))
        self.assertIn("박준호: ", srv.get("/api/record/text?id=%s&ts=1" % rid, raw=True))
        for bad, want in ((q("박:준호"), 400), ("", 400), (q("가" * 21), 400), (q("박준호"), 200)):
            self.assertEqual(srv.post("/api/record/speaker-name?id=%s&n=2&name=%s" % (rid, bad))[0], want, bad)
        code, j = srv.post("/api/record/speaker-name?id=%s&n=1&name=%s" % (rid, q("박준호")))
        self.assertEqual((code, j.get("same_name")), (409, "박준호"))     # 1.4.1: 같은 이름이면 합칠지 물어보게 409
        self.assertIn("이미 다른 참석자의 이름", j["error"])
        self.assertEqual(srv.get("/api/record?id=" + rid)["speakers"], 2)
        self.assertEqual(srv.post("/api/record/speaker-name?id=%s&n=7&name=x" % rid)[0], 400)
        self.assertEqual(srv.post("/api/record/speaker-name?id=%s&n=x&name=x" % rid)[0], 400)
        self.assertEqual(srv.post("/api/record/speaker-name?id=20200101-000000-aaaaaa&n=1&name=x")[0], 404)

        # 같은 이름으로 합치기 (1.4.1): 따로 기록을 하나 만들어 합쳐 본다
        code, job2 = srv.transcribe("&speakers=auto")
        mid = job2["record_id"]
        code, j = srv.post("/api/record/speaker-name?id=%s&n=2&name=%s" % (mid, q("참석자 1")))
        self.assertEqual((code, j.get("same_name")), (409, "참석자 1"))
        code, j = srv.post("/api/record/speaker-name?id=%s&n=2&name=%s&merge=1" % (mid, q("참석자 1")))
        self.assertEqual((code, j["speakers"], j["speaker_names"]), (200, 1, [{"n": 1, "name": "참석자 1"}]))
        self.assertNotIn("참석자 2", j["script"])
        self.assertNotIn("\n참석자 2: ", srv.get("/api/record/srt?id=" + mid, raw=True))

        # 이미 받아쓴 기록 나누기 (세 명으로 정해서). 도는 동안에는 새 받아쓰기와 AI 일을 받지 않는다.
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=1" % plain)[0], 400)
        self.assertEqual(srv.post("/api/record/speakers?id=20200101-000000-aaaaaa&n=2")[0], 404)
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=3" % plain)[0], 200)
        code, j = srv.post("/api/record/speakers?id=%s&n=3" % plain)
        self.assertEqual((code, j["error"]), (409, "이미 말한 사람을 나누는 중이에요."))
        code, j = srv.post("/api/start?name=a.m4a&lang=ko&quality=fast&auto=none", AUDIO)
        self.assertEqual(code, 409)
        self.assertIn("말한 사람을 나누는 중", j["error"])
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % plain)[0], 409)
        srv.wait(lambda st: st["speakers"]["job"]["status"], ("done",))
        sj = srv.get("/api/state")["speakers"]["job"]
        self.assertEqual((sj["rid"], sj["progress"]), (plain, 1.0))
        self.assertIn(sj["count"], (2, 3))     # 시험 녹음이 짧아서 세 번째 사람 차례가 조각 하나를 다 차지하지 못할 수 있다
        srv.post("/api/speakers/reset")
        self.assertIsNone(srv.get("/api/state")["speakers"]["job"])
        rec = srv.get("/api/record?id=" + plain)
        self.assertEqual(rec["speakers"], sj["count"])
        self.assertTrue(rec["script"].startswith("[00:00] 참석자 1: "))

        # 다시 나누면 바꿔 둔 이름은 지워진다
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=2" % rid)[0], 200)
        srv.wait(lambda st: st["speakers"]["job"]["status"], ("done",))
        srv.post("/api/speakers/reset")
        rec = srv.get("/api/record?id=" + rid)
        self.assertEqual([x["name"] for x in rec["speaker_names"]], ["참석자 1", "참석자 2"])
        self.assertNotIn("박준호", rec["script"])

        # 도중에 그만두면 스크립트는 그대로
        before = srv.get("/api/record?id=" + rid)["script"]
        srv.post("/api/record/speaker-name?id=%s&n=1&name=%s" % (rid, q("김민지")))
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=auto" % rid)[0], 200)
        srv.post("/api/speakers/cancel")
        srv.wait(lambda st: st["speakers"]["job"]["status"], ("cancelled",))
        srv.post("/api/speakers/reset")
        self.assertEqual(srv.get("/api/record?id=" + rid)["script"], before.replace("참석자 1: ", "김민지: "))

        # 녹음을 보관하지 않은 기록은 나눌 수 없다
        srv.post("/api/settings", {"keep_audio": False})
        code, job = srv.transcribe()
        code, j = srv.post("/api/record/speakers?id=%s&n=auto" % job["record_id"])
        self.assertEqual(code, 400)
        self.assertIn("보관한 녹음 파일이 없어서", j["error"])
        srv.post("/api/settings", {"keep_audio": True})

        # 회의록 말투: 설정에 넣어 두면 회의록 프롬프트가 보기를 따라 쓰는 길로 간다 (가짜 AI가 다른 답을 준다)
        self.assertEqual(srv.get("/api/settings")["minutes_style"], "")
        code, j = srv.post("/api/settings", {"minutes_style": "  주간 회의 결과\r\n\r\n1. 안건\r\n 가. 견적\r\n  "})
        self.assertEqual((code, j["minutes_style"]), (200, "주간 회의 결과\n\n1. 안건\n 가. 견적"))
        self.assertEqual(srv.post("/api/settings", {"minutes_style": "가" * 6001})[0], 400)
        self.assertEqual(srv.post("/api/settings", {"minutes_style": 5})[0], 400)
        self.assertEqual(srv.post("/api/settings", {"theme": "dark"})[1]["minutes_style"], "주간 회의 결과\n\n1. 안건\n 가. 견적")
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=minutes&model=gemma3:4b" % rid)[0], 200)
        srv.wait(lambda st: st["ai_job"] and st["ai_job"]["status"], ("done", "error"), 60)
        self.assertEqual(srv.get("/api/state")["ai_job"]["status"], "done")
        srv.post("/api/ai/reset")
        self.assertTrue(srv.get("/api/record?id=" + rid)["docs"]["minutes"]["text"].startswith("주간 회의 결과"))
        srv.post("/api/settings", {"minutes_style": ""})
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=minutes&model=gemma3:4b" % rid)[0], 200)
        srv.wait(lambda st: st["ai_job"] and st["ai_job"]["status"], ("done", "error"), 60)
        srv.post("/api/ai/reset")
        self.assertTrue(srv.get("/api/record?id=" + rid)["docs"]["minutes"]["text"].startswith("# 회의록"))


class ApiFail(unittest.TestCase):
    def test_diarize_failure_keeps_transcript(self):
        srv = Server("fail")
        try:
            self.assertTrue(srv.get("/api/state")["speakers"]["ready"])
            code, job = srv.transcribe("&speakers=2")
            self.assertEqual((job["status"], job["spk_count"]), ("done", 0))
            self.assertEqual(job["spk_error"], "말한 사람은 나누지 못했어요. 글은 그대로 받아썼어요.")
            rec = srv.get("/api/record?id=" + job["record_id"])
            self.assertEqual(rec["speakers"], 0)
            self.assertTrue(rec["script"].startswith("[00:00] 시험 문장"))
            before = rec["script"]
            self.assertEqual(srv.post("/api/record/speakers?id=%s&n=auto" % job["record_id"])[0], 200)
            srv.wait(lambda st: st["speakers"]["job"]["status"], ("error",))
            self.assertIn("문제가 생겼어요", srv.get("/api/state")["speakers"]["job"]["error"])
            self.assertEqual(srv.get("/api/record?id=" + job["record_id"])["script"], before)
        finally:
            srv.stop()

    def test_install_failure_and_cancel(self):
        srv = Server("install-fail")
        try:
            self.assertEqual(srv.post("/api/speakers/install")[0], 200)
            srv.wait(lambda st: st["speakers"]["install"]["status"], ("error",))
            st = srv.get("/api/state")["speakers"]
            self.assertFalse(st["ready"])
            self.assertIn("내려받지 못했어요", st["install"]["error"])
            self.assertEqual(srv.post("/api/speakers/install")[0], 200)       # 실패한 뒤에는 다시 누를 수 있다
            srv.post("/api/speakers/install/cancel")
            srv.wait(lambda st: st["speakers"]["install"]["status"], ("cancelled",))
            self.assertFalse(srv.get("/api/state")["speakers"]["ready"])
        finally:
            srv.stop()


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=1, stream=sys.stdout).run(suite)
    bad = len(result.failures) + len(result.errors)
    print("RESULT: %d passed, %d failed" % (result.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
