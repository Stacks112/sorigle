# -*- coding: utf-8 -*-
"""소리글 - 녹음 파일을 글로 받아쓰고, 요약·회의록·담당자별 할 일까지 만드는 프로그램.

내 컴퓨터 안에서만 돌아가는 작은 웹 서버를 띄우고, 브라우저 창을 화면으로 씁니다.
음성 인식은 공개 모델(Whisper)을 faster-whisper 로 돌립니다.
요약·회의록·할 일은 이 컴퓨터에 설치한 무료 AI 프로그램(Ollama)에게 시킵니다.
녹음 파일과 글은 밖으로 나가지 않습니다.
"""
import hashlib
import importlib.util
import inspect
import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import unicodedata
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_NAME = "소리글"
APP_ID = "sorigul"
VERSION = "1.4.0"

APP_DIR = Path(__file__).resolve().parent
BASE_DIR = APP_DIR.parent
RUNTIME_DIR = BASE_DIR / "runtime"
WORK_DIR = RUNTIME_DIR / "work"
RESULT_DIR = BASE_DIR / "받아쓴 글"
RECORDS_DIR = BASE_DIR / "기록"
SETTINGS_PATH = RUNTIME_DIR / "settings.json"
LOG_PATH = RUNTIME_DIR / "log.txt"

DEFAULT_PORT = 47615
FAKE = os.environ.get("SORIGUL_FAKE") == "1"  # 시험용: 진짜 모델 없이 흐름만 확인

# 모델 내려받기 설정 (huggingface_hub 를 불러오기 전에 정해야 함)
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

MODEL_FILES = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]
# 모델마다: 내려받을 파일(allow), 받지 않을 파일(ignore), 다 받았는지 볼 파일(require)과 폴더(require_dirs)
MODELS = {
    "accurate": {"name": "large-v3-turbo", "repo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
                 "approx_bytes": 1_620_000_000, "engine": "whisper",
                 "allow": MODEL_FILES, "require": ["model.bin"]},
    "fast": {"name": "small", "repo": "Systran/faster-whisper-small",
             "approx_bytes": 485_000_000, "engine": "whisper",
             "allow": MODEL_FILES, "require": ["model.bin"]},
    # 시험용: Cohere 의 공개 음성 인식 모델 (Apache 2.0). 따로 설치(Cohere 엔진 설치.bat)해야 쓸 수 있다.
    "cohere": {"name": "cohere-transcribe-2.0-nano", "repo": "CohereLabs/cohere-transcribe-2.0-nano",
               "approx_bytes": 933_000_000, "engine": "cohere",
               "allow": ["*.json", "*.jinja", "*.safetensors", "alignment_tokenizer/*"],
               "ignore": ["assets/*", "tests/*"],
               "require": ["config.json", "processor_config.json", "tokenizer.json", "model.safetensors"],
               "require_dirs": ["alignment_tokenizer"]},
}
LANGS = {"ko", "en", "ja", "zh", "auto"}
MAX_UPLOAD = 8 * 1024 ** 3


# ----------------------------------------------------------------------------
# 기록(log)
# ----------------------------------------------------------------------------
_log_lock = threading.Lock()


def log(*parts):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(p) for p in parts)
    with _log_lock:
        try:
            RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
            with open(LOG_PATH, "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except Exception:
            pass


def setup_streams():
    """창 없이(pythonw) 실행하면 stdout/stderr 가 없어서, 글자를 찍는 라이브러리가 죽는다. 파일로 돌린다."""
    try:
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > 2_000_000:
            LOG_PATH.unlink()
    except Exception:
        pass
    if sys.stdout is None or sys.stderr is None:
        try:
            stream = open(LOG_PATH, "a", encoding="utf-8", buffering=1)
        except Exception:
            stream = open(os.devnull, "w", encoding="utf-8")
        if sys.stdout is None:
            sys.stdout = stream
        if sys.stderr is None:
            sys.stderr = stream


# ----------------------------------------------------------------------------
# 글 모양 만들기
# ----------------------------------------------------------------------------
def fmt_srt_time(t):
    ms = max(0, int(round(t * 1000)))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, (ms % 3600000) // 60000, (ms % 60000) // 1000, ms % 1000)


def build_paragraphs(segments, gap=2.0, soft_len=300, hard_len=600):
    """짧은 조각들을 문단으로 묶는다. 말이 2초 이상 끊기거나, 문단이 길어지거나, 말한 사람이 바뀌면 새 문단."""
    paras = []
    cur = None
    for s in segments:
        text = (s.get("text") or "").strip()
        if not text:
            continue
        spk = s.get("spk") if isinstance(s.get("spk"), int) else None
        if cur is None:
            cur = {"start": s["start"], "end": s["end"], "texts": [text], "spk": spk}
            continue
        length = sum(len(t) for t in cur["texts"])
        last = cur["texts"][-1]
        ends_sentence = last[-1] in ".?!。？！…"
        if (spk != cur["spk"]) or (s["start"] - cur["end"] >= gap) or (length >= soft_len and ends_sentence) \
                or length >= hard_len:
            paras.append(cur)
            cur = {"start": s["start"], "end": s["end"], "texts": [text], "spk": spk}
        else:
            cur["texts"].append(text)
            cur["end"] = s["end"]
    if cur:
        paras.append(cur)
    return paras


def fmt_stamp(t):
    """스크립트 시각 표시: 한 시간 전까지는 mm:ss, 그 뒤로는 h:mm:ss."""
    t = max(0, int(t))
    if t >= 3600:
        return "%d:%02d:%02d" % (t // 3600, (t % 3600) // 60, t % 60)
    return "%02d:%02d" % (t // 60, t % 60)


STAMP_RE = re.compile(r"\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]")


def spk_name(n, names=None):
    """말한 사람 n 의 이름. 사용자가 바꾼 이름이 있으면 그것, 없으면 '참석자 n'."""
    name = (names or {}).get(str(n))
    return name if isinstance(name, str) and name else SPK_LABEL % n


def to_text(segments, timestamps=False, names=None):
    out = []
    for p in build_paragraphs(segments):
        body = " ".join(p["texts"])
        if p.get("spk"):
            body = spk_name(p["spk"], names) + ": " + body   # 말한 사람 (1.4.0)
        out.append(("[%s] %s" % (fmt_stamp(p["start"]), body)) if timestamps else body)
    return "\n\n".join(out) + ("\n" if out else "")


def to_srt(segments, names=None):
    out = []
    n = 0
    for s in segments:
        text = (s.get("text") or "").strip()
        if not text:
            continue
        n += 1
        if isinstance(s.get("spk"), int):
            text = spk_name(s["spk"], names) + ": " + text
        out.append("%d\n%s --> %s\n%s\n" % (n, fmt_srt_time(s["start"]), fmt_srt_time(s["end"]), text))
    return "\n".join(out)


def safe_stem(name):
    stem = Path(name or "녹음").stem
    stem = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", stem).strip(" .")
    return stem[:80] or "녹음"


def unique_path(folder, stem, suffix):
    p = folder / (stem + suffix)
    i = 2
    while p.exists():
        p = folder / ("%s (%d)%s" % (stem, i, suffix))
        i += 1
    return p


# ----------------------------------------------------------------------------
# 모델 (내려받기 + 불러오기)
# ----------------------------------------------------------------------------
def _is_ascii(p):
    try:
        str(p).encode("ascii")
        return True
    except UnicodeEncodeError:
        return False


def _writable(p):
    try:
        p.mkdir(parents=True, exist_ok=True)
        probe = p / (".probe-" + uuid.uuid4().hex)
        probe.write_text("ok", encoding="ascii")
        probe.unlink()
        return True
    except Exception:
        return False


_model_root = None


def model_root():
    """모델을 둘 폴더. 윈도우에서 경로에 한글이 있으면 모델을 못 읽는 경우가 있어 영문 경로를 먼저 찾는다."""
    global _model_root
    if _model_root is not None:
        return _model_root
    cands = [RUNTIME_DIR / "models"]
    if os.name == "nt":
        pd = os.environ.get("ProgramData")
        if pd:
            cands.append(Path(pd) / "Sorigul" / "models")
        drive = os.environ.get("SystemDrive", "C:")
        cands.append(Path(drive + "\\") / "Sorigul-models")
    for c in cands:
        if _is_ascii(c) and _writable(c):
            _model_root = c
            break
    else:
        cands[0].mkdir(parents=True, exist_ok=True)
        _model_root = cands[0]
    log("model root:", _model_root)
    return _model_root


def model_dir(key):
    return model_root() / MODELS[key]["name"]


def model_ready(key):
    return (model_dir(key) / ".complete").exists()


def dir_size(p):
    total = 0
    try:
        for root, _dirs, files in os.walk(p):
            for f in files:
                try:
                    total += os.path.getsize(os.path.join(root, f))
                except OSError:
                    pass
    except OSError:
        pass
    return total


def model_missing(key, d=None):
    """다 받았는지 볼 파일·폴더 가운데 없는 것들 (빈 목록이면 다 있음)."""
    m = MODELS[key]
    d = Path(d) if d is not None else model_dir(key)
    missing = [f for f in m.get("require", []) if not (d / f).is_file()]
    for sub in m.get("require_dirs", []):
        p = d / sub
        if not p.is_dir() or not any(x.is_file() for x in p.rglob("*")):
            missing.append(sub + "/")
    return missing


def http_denied(err):
    """내려받기가 거절됐는지(401/403, 로그인이나 동의가 필요한 저장소, 없는 저장소)."""
    seen = set()
    while err is not None and id(err) not in seen:
        seen.add(id(err))
        if type(err).__name__ in ("GatedRepoError", "RepositoryNotFoundError"):
            return True
        resp = getattr(err, "response", None)
        if getattr(resp, "status_code", None) in (401, 403):
            return True
        err = err.__cause__ or err.__context__
    return False


def download_error_text(key, denied):
    if MODELS[key]["engine"] == "cohere":
        if denied:
            return ("Cohere 모델을 내려받을 수 없어요. 모델을 올려 둔 곳에서 로그인이나 이용 동의를 요구하고 있어요. "
                    "지금은 ‘정확하게’나 ‘빠르게’로 받아써 주세요.")
        return "Cohere 모델을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요."
    if denied:
        return "음성 인식 모델을 내려받을 수 없어요. 모델을 올려 둔 곳에서 내려받기를 거절했어요. 다른 방식으로 받아써 주세요."
    return "음성 인식 모델을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요."


class DownloadThread(threading.Thread):
    def __init__(self, key):
        super().__init__(daemon=True)
        self.key = key
        self.total = MODELS[key]["approx_bytes"]
        self.error = None
        self.denied = False

    def run(self):
        key = self.key
        d = model_dir(key)
        m = MODELS[key]
        allow = m.get("allow") or MODEL_FILES
        ignore = m.get("ignore") or []
        try:
            d.mkdir(parents=True, exist_ok=True)
            if FAKE:
                for _ in range(6):
                    time.sleep(0.25)
                    with open(d / "model.bin", "ab") as f:
                        f.write(b"0" * (self.total // 6))
                (d / ".complete").write_text("ok", encoding="ascii")
                return
            import fnmatch
            import huggingface_hub
            repo = m["repo"]
            try:
                info = huggingface_hub.HfApi().model_info(repo, files_metadata=True, timeout=15)
                size = 0
                for sib in info.siblings or []:
                    name = sib.rfilename
                    if any(fnmatch.fnmatch(name, pat) for pat in allow) and \
                            not any(fnmatch.fnmatch(name, pat) for pat in ignore):
                        size += int(getattr(sib, "size", 0) or 0)
                if size > 0:
                    self.total = size
            except Exception as e:
                log("model size lookup failed:", repr(e))
            log("download start:", repo, "->", d)
            kw = {"allow_patterns": allow}
            if ignore:
                kw["ignore_patterns"] = ignore
            huggingface_hub.snapshot_download(repo, local_dir=str(d), **kw)
            missing = model_missing(key, d)
            if missing:
                raise RuntimeError("내려받지 못한 파일: " + ", ".join(missing))
            (d / ".complete").write_text("ok", encoding="ascii")
            log("download done:", repo)
        except Exception as e:
            log("download failed:", traceback.format_exc())
            self.denied = http_denied(e)
            self.error = e


_downloads = {}
_dl_lock = threading.Lock()
_loaded = {"key": None, "model": None}
_load_lock = threading.Lock()


class Cancelled(Exception):
    pass


class UserError(Exception):
    """사용자에게 그대로 보여 줄 수 있는 설명이 담긴 오류."""


def cpu_threads():
    n = os.cpu_count() or 4
    return max(1, min(8, max(4, n // 2), n))


class _FakeSeg:
    def __init__(self, start, end, text):
        self.start, self.end, self.text = start, end, text


class _FakeInfo:
    language = "ko"


class FakeModel:
    def transcribe(self, audio, **kw):
        dur = len(audio) / 16000.0

        def gen():
            t, i = 0.0, 0
            while t < dur:
                time.sleep(0.15)
                e = min(dur, t + 3.0)
                yield _FakeSeg(t, e, " 시험 문장 %d번입니다." % (i + 1))
                t = e + (2.5 if i % 3 == 2 else 0.2)
                i += 1
        return gen(), _FakeInfo()


_hotwords_ok = None


def whisper_takes_hotwords():
    """설치된 faster-whisper 가 hotwords(단어장)를 받는지 한 번만 확인한다."""
    global _hotwords_ok
    if _hotwords_ok is None:
        try:
            from faster_whisper import WhisperModel
            _hotwords_ok = "hotwords" in inspect.signature(WhisperModel.transcribe).parameters
        except Exception:
            log("hotwords check failed:", traceback.format_exc())
            _hotwords_ok = False
        log("whisper hotwords:", _hotwords_ok)
    return _hotwords_ok


def ensure_model(job, key):
    """모델이 없으면 내려받고(진행 상황을 job 에 적음), 메모리에 올려서 돌려준다."""
    d = model_dir(key)
    cohere = MODELS[key]["engine"] == "cohere"
    if cohere and not cohere_installed():
        raise UserError(COHERE_MISSING)
    if not model_ready(key):
        with _dl_lock:
            t = _downloads.get(key)
            if t is None or not t.is_alive():
                t = DownloadThread(key)
                _downloads[key] = t
                t.start()
        job.set(status="downloading")
        while t.is_alive():
            if job.cancel.is_set():
                raise Cancelled()
            job.set(dl_done=dir_size(d), dl_total=t.total)
            time.sleep(0.5)
        if t.error is not None:
            raise UserError(download_error_text(key, t.denied))
    if job.cancel.is_set():
        raise Cancelled()
    with _load_lock:
        if _loaded["key"] == key and _loaded["model"] is not None:
            return _loaded["model"]
        job.set(status="loading")
        _loaded["model"] = None  # 다른 모델을 올리기 전에 먼저 비운다
        _loaded["key"] = None
        if FAKE:
            model = FakeModel()
        elif cohere:
            model = load_cohere(d)
        else:
            from faster_whisper import WhisperModel
            try:
                model = WhisperModel(str(d), device="cpu", compute_type="int8", cpu_threads=cpu_threads())
            except Exception:
                log("model load failed:", traceback.format_exc())
                try:
                    (d / ".complete").unlink()  # 파일이 깨졌을 수 있으니 다음에 다시 확인하게 한다
                except OSError:
                    pass
                raise UserError("음성 인식 모델을 불러오지 못했어요. 다시 시도하면 모델 파일을 다시 확인해요.")
        _loaded["key"] = key
        _loaded["model"] = model
        return model


# ----------------------------------------------------------------------------
# 시험용 엔진: Cohere Transcribe (transformers + torch, CPU)
# 따로 설치해야 쓸 수 있다 (Cohere 엔진 설치.bat -> setup-cohere.ps1 -> requirements-cohere.txt).
# 서버를 띄울 때는 torch 를 불러오지 않는다. 설치됐는지는 find_spec 으로만 본다.
# ----------------------------------------------------------------------------
SR = 16000
COHERE_MISSING = ("Cohere(시험용) 엔진이 아직 설치되지 않았어요. 소리글을 닫고, 소리글 폴더에 있는 "
                  "‘Cohere 엔진 설치’를 두 번 눌러 설치한 뒤 다시 열어 주세요.")
COHERE_WINDOW = 30.0      # 모델에 한 번에 넣는 소리 길이(초)의 최대
COHERE_PAD = 0.2          # 말소리 구간 앞뒤로 더 넣는 여유(초)
COHERE_MERGE_GAP = 1.5    # 이보다 짧게 쉬면 한 창에 이어서 넣는다(초)
COHERE_CUT_FROM = 20.0    # 30초보다 긴 말소리는 20~30초 사이의 가장 조용한 곳에서 자른다
SENT_GAP = 1.2            # 낱말 사이가 이보다 벌어지면 문장을 나눈다(초)
SENT_MAX = 15.0           # 한 문장 조각의 최대 길이(초)
_END_PUNCT = tuple(".?!…。？！．")
_cohere_avail = None


def cohere_installed():
    """Cohere 엔진에 필요한 부품(torch, transformers)이 깔려 있는지. 불러오지는 않는다."""
    global _cohere_avail
    if FAKE:
        return os.environ.get("SORIGUL_FAKE_COHERE") == "1"
    if _cohere_avail is None:
        try:
            _cohere_avail = all(importlib.util.find_spec(m) is not None for m in ("torch", "transformers"))
        except Exception:
            log("cohere check failed:", traceback.format_exc())
            _cohere_avail = False
        log("cohere engine installed:", _cohere_avail)
    return _cohere_avail


def engines_view():
    return {"cohere": {"installed": cohere_installed()}}


def load_cohere(d):
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
    except Exception:
        log("cohere import failed:", traceback.format_exc())
        raise UserError(COHERE_MISSING)
    try:
        return CohereModel(d, threads=cpu_threads())
    except MemoryError:
        raise
    except Exception:
        log("cohere model load failed:", traceback.format_exc())
        try:
            (Path(d) / ".complete").unlink()  # 파일이 깨졌을 수 있으니 다음에 다시 확인하게 한다
        except OSError:
            pass
        raise UserError("Cohere 모델을 불러오지 못했어요. 다시 시도하면 모델 파일을 다시 확인해요. "
                        "계속 안 되면 ‘정확하게’로 받아써 주세요.")


def frame_rms(audio, frame=0.1, sr=SR):
    """frame 초마다의 소리 크기(RMS). 마지막의 모자란 조각은 뺀다."""
    import numpy as np
    a = np.asarray(audio, dtype=np.float32)
    n = int(round(sr * frame))
    m = len(a) // n
    if m <= 0:
        return np.zeros(0, dtype=np.float32)
    x = a[:m * n].reshape(m, n)
    return np.sqrt(np.mean(x * x, axis=1))


def energy_speech(audio, sr=SR, frame=0.03, min_gap=0.3, min_len=0.2):
    """Silero VAD 를 못 쓸 때의 간단한 말소리 찾기: 조용한 바탕보다 충분히 큰 곳. [(시작, 끝), ...] 초."""
    import numpy as np
    rms = frame_rms(audio, frame, sr)
    if len(rms) == 0 or float(rms.max()) < 1e-4:
        return []
    db = 20 * np.log10(np.maximum(rms, 1e-6))
    floor = float(np.percentile(db, 10))
    thr = max(floor + 12.0, -55.0)
    if float(db.max()) < thr:
        return []
    out = []
    start = None
    for i, on in enumerate(db >= thr):
        if on and start is None:
            start = i
        elif not on and start is not None:
            out.append([start * frame, i * frame])
            start = None
    if start is not None:
        out.append([start * frame, len(db) * frame])
    merged = []
    for s, e in out:
        if merged and s - merged[-1][1] < min_gap:
            merged[-1][1] = e
        else:
            merged.append([s, e])
    return [(round(s, 3), round(e, 3)) for s, e in merged if e - s >= min_len]


def detect_speech(audio, sr=SR):
    """말소리 구간 [(시작, 끝), ...] 초. faster-whisper 안의 Silero VAD, 안 되면 소리 크기로 찾는다."""
    try:
        from faster_whisper.vad import VadOptions, get_speech_timestamps
        opts = VadOptions(min_speech_duration_ms=200, min_silence_duration_ms=500, speech_pad_ms=100)
        ts = get_speech_timestamps(audio, opts, sampling_rate=sr)
        return [(t["start"] / sr, t["end"] / sr) for t in ts]
    except Exception:
        log("silero vad failed, energy detector instead:", traceback.format_exc())
        return energy_speech(audio, sr)


def _quiet_cut(rms, frame, lo, hi):
    """lo~hi 초 사이에서 가장 조용한 frame 의 가운데(초). 찾을 수 없으면 None."""
    if rms is None:
        return None
    first = int(-(-lo // frame))           # lo 이후에 시작하는 첫 칸
    last = int(hi // frame) - 1            # hi 전에 끝나는 마지막 칸
    last = min(last, len(rms) - 1)
    if first > last:
        return None
    best = min(range(first, last + 1), key=lambda i: (float(rms[i]), i))
    return (best + 0.5) * frame


def plan_windows(regions, duration, rms=None, frame=0.1, max_len=COHERE_WINDOW, pad=COHERE_PAD,
                 merge_gap=COHERE_MERGE_GAP, cut_from=COHERE_CUT_FROM):
    """말소리 구간들을 모델에 넣을 창 [(시작, 끝), ...] 으로 묶는다. 창 하나는 max_len 초를 넘지 않는다.
    앞뒤로 pad 초를 더하고, merge_gap 초보다 짧게 쉰 이웃 구간은 창이 max_len 을 넘지 않는 한 잇는다.
    max_len 보다 긴 구간 하나는 cut_from~max_len 초 사이의 가장 조용한 frame 에서 자른다(없으면 max_len 에서)."""
    pieces = []
    for s, e in sorted((float(a), float(b)) for a, b in regions):
        s, e = max(0.0, s - pad), min(float(duration), e + pad)
        if e <= s:
            continue
        if pieces and s <= pieces[-1][1]:
            pieces[-1][1] = max(pieces[-1][1], e)
        else:
            pieces.append([s, e])
    split = []
    for s, e in pieces:
        while e - s > max_len:
            cut = _quiet_cut(rms, frame, s + cut_from, s + max_len)
            if cut is None or not (s < cut <= s + max_len):
                cut = s + max_len
            split.append((s, cut))
            s = cut
        split.append((s, e))
    windows = []
    for s, e in split:
        if windows and s - windows[-1][1] < merge_gap and e - windows[-1][0] <= max_len:
            windows[-1] = (windows[-1][0], e)
        else:
            windows.append((s, e))
    return [(round(s, 3), round(e, 3)) for s, e in windows if e - s > 0.01]


def _loose(text):
    """낱말을 느슨하게 맞춰 보기 위한 모양: NFKC + casefold, 글자와 숫자만."""
    t = unicodedata.normalize("NFKC", text or "").casefold()
    return "".join(ch for ch in t if ch.isalnum())


def match_word_times(tokens, words):
    """띄어쓰기로 자른 글 조각마다 맞는 낱말 시각 (시작, 끝) 또는 None.
    words = [(낱말, 시작, 끝), ...] (문장부호만인 낱말은 없음). 순서대로, 느슨하게 맞춘다."""
    keys = [_loose(w[0]) for w in words]
    out, j = [], 0
    for i, tok in enumerate(tokens):
        k = _loose(tok)
        if not k or j >= len(words):
            out.append(None)
            continue
        hit = None
        for step in range(4):  # 몇 낱말 건너뛴 곳에서 맞는지
            if j + step < len(words) and keys[j + step] == k:
                hit = j + step
                break
        if hit is None:
            # 글자가 조금 다르게 적힌 같은 낱말: 서로 포함하거나, 다음 조각이 다음 낱말과 맞거나, 마지막 조각
            nxt = _loose(tokens[i + 1]) if i + 1 < len(tokens) else None
            if (keys[j] and (k in keys[j] or keys[j] in k)) or nxt is None or \
                    (j + 1 < len(words) and nxt == keys[j + 1]):
                hit = j
        if hit is None:
            out.append(None)
            continue
        out.append((float(words[hit][1]), float(words[hit][2])))
        j = hit + 1
    return out


_SENT_SPLIT_RE = re.compile(r"(?<=[.?!…。？！．])\s*")


def spread_sentences(text, start, end):
    """낱말 시각이 없을 때: 문장으로 나눠 글자 수에 비례해 start~end 에 나눠 놓는다."""
    parts = [p.strip() for p in _SENT_SPLIT_RE.split(text or "") if p and p.strip()]
    total = sum(len(p) for p in parts)
    out, t = [], float(start)
    span = max(0.0, float(end) - float(start))
    for p in parts:
        e = t + span * len(p) / total
        out.append({"start": round(t, 2), "end": round(e, 2), "text": p})
        t = e
    if out:
        out[-1]["end"] = round(float(end), 2)
    return out


def cohere_segments(text, words, win_start, win_end):
    """창 하나의 받아쓴 글과 낱말 시각으로 문장 조각 [{"start","end","text"}, ...] 을 만든다.
    words: [(낱말, 시작, 끝), ...] 창 안에서의 초, 또는 None/빈 목록(시각 없음)."""
    text = (text or "").strip()
    if not text:
        return []
    win_start, win_end = float(win_start), float(win_end)
    tokens = text.split()
    # 시각이 없거나, 띄어 쓰지 않는 글(중국어·일본어: 낱말이 토큰마다라 조각과 맞지 않음)
    if not words or len(tokens) * 3 < len(words):
        return spread_sentences(text, win_start, win_end)
    times = match_word_times(tokens, words)
    if not any(times):
        return spread_sentences(text, win_start, win_end)
    groups = []
    cur = {"tokens": [], "first": None, "last": None}

    def close():
        nonlocal cur
        if cur["tokens"]:
            groups.append(cur)
        cur = {"tokens": [], "first": None, "last": None}

    for tok, tm in zip(tokens, times):
        if tm is not None and cur["first"] is not None:
            if tm[0] - cur["last"] > SENT_GAP or tm[1] - cur["first"] > SENT_MAX:
                close()
        cur["tokens"].append(tok)
        if tm is not None:
            if cur["first"] is None:
                cur["first"] = tm[0]
            cur["last"] = max(tm[1], cur["last"] if cur["last"] is not None else tm[1])
        if tok.endswith(_END_PUNCT):
            close()
    close()
    length = win_end - win_start
    out = []
    for i, g in enumerate(groups):
        s, e = g["first"], g["last"]
        if s is None:  # 시각이 하나도 없는 조각은 이웃에게서 빌린다
            s = out[-1]["_e"] if out else 0.0
            nxt = next((h["first"] for h in groups[i + 1:] if h["first"] is not None), None)
            e = nxt if nxt is not None else length
        s = min(max(0.0, s), length)
        e = min(max(0.0, e), length)
        if out:
            s = max(s, out[-1]["_s"])
        e = max(e, s)
        out.append({"_s": s, "_e": e, "text": " ".join(g["tokens"])})
    return [{"start": round(win_start + o["_s"], 2), "end": round(win_start + o["_e"], 2), "text": o["text"]}
            for o in out if o["text"].strip()]


_Seg = _FakeSeg  # 조각 모양: .start .end .text


class _CohereInfo:
    def __init__(self, language):
        self.language = language


def _is_set(cancel):
    if cancel is None:
        return False
    if hasattr(cancel, "is_set"):
        return cancel.is_set()
    return bool(cancel())


class CohereModel:
    """Cohere Transcribe 를 faster-whisper 와 같은 모양으로 쓰게 하는 껍데기.
    transcribe() 는 (조각들, info) 를 돌려주고, 조각마다 .start .end .text 가 있다."""

    def __init__(self, path, threads=None):
        import torch
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor
        self.torch = torch
        self.threads = threads
        if threads:
            torch.set_num_threads(threads)
        self.processor = AutoProcessor.from_pretrained(str(path))
        try:
            model = AutoModelForSpeechSeq2Seq.from_pretrained(str(path), dtype=torch.float32)
        except (TypeError, ValueError):
            log("cohere: from_pretrained(dtype=) refused, retry with torch_dtype:", traceback.format_exc())
            model = AutoModelForSpeechSeq2Seq.from_pretrained(str(path), torch_dtype=torch.float32)
        if hasattr(model, "eval"):
            model.eval()
        self.model = model
        try:
            self.align_ok = importlib.util.find_spec("torchaudio") is not None
        except Exception:
            self.align_ok = False
        log("cohere model loaded:", path, "threads", threads, "torchaudio", self.align_ok)

    def transcribe(self, audio, language=None, cancel=None, on_progress=None, **ignored):
        lang = None if language in (None, "", "auto") else language
        return self._run(audio, lang, cancel, on_progress), _CohereInfo(lang)

    def _window(self, clip, lang, state):
        """창 하나: (글, 낱말 시각 목록 또는 None, alignment_error)."""
        torch = self.torch
        proc, model = self.processor, self.model
        with torch.inference_mode():
            inputs = proc.apply_transcription_request(clip, language=lang).to(model.device, dtype=model.dtype)
            out = None
            if state["words"]:
                try:
                    out = model.generate(**inputs, return_alignment_logits=True)
                    texts = proc.decode(out.sequences, skip_special_tokens=True)
                    ts = proc.align_word_timestamps(texts, out.alignment_logits, inputs["attention_mask"],
                                                    language=lang, audio_chunk_index=inputs["audio_chunk_index"])
                    r = ts[0] if isinstance(ts, list) else ts
                    words = [(c["text"], float(c["timestamp"][0]), float(c["timestamp"][1]))
                             for c in r.get("chunks") or []]
                    return r.get("text") or "", words, r.get("alignment_error")
                except Exception:
                    log("cohere: word timing failed, off for the rest of this job:", traceback.format_exc())
                    state["words"] = False
            if out is not None and getattr(out, "sequences", None) is not None:
                seqs = out.sequences
            else:
                plain = model.generate(**inputs)
                seqs = getattr(plain, "sequences", plain)
            text = proc.decode(seqs, skip_special_tokens=True, audio_chunk_index=inputs["audio_chunk_index"])
            if isinstance(text, (list, tuple)):
                text = text[0] if text else ""
            return text or "", None, None

    def _run(self, audio, lang, cancel, on_progress):
        import numpy as np
        if self.threads:
            self.torch.set_num_threads(self.threads)
        audio = np.asarray(audio, dtype=np.float32)
        duration = len(audio) / float(SR)
        state = {"words": self.align_ok}
        stats = {"windows": 0, "done": 0, "model_s": 0.0, "align_errors": 0}
        t_job = time.time()
        try:
            regions = detect_speech(audio)
            windows = plan_windows(regions, duration, frame_rms(audio))
            stats["windows"] = len(windows)
            log("cohere: %d speech regions -> %d windows (%.0fs audio, lang %s)"
                % (len(regions), len(windows), duration, lang or "auto"))
            for ws, we in windows:
                if _is_set(cancel):
                    raise Cancelled()
                clip = audio[int(ws * SR):int(we * SR)]
                t0 = time.time()
                text, words, err = self._window(clip, lang, state)
                stats["model_s"] += time.time() - t0
                stats["done"] += 1
                if err:
                    stats["align_errors"] += 1
                    log("cohere: alignment_error at %.1fs: %s" % (ws, err))
                for seg in cohere_segments(text, words, ws, we):
                    yield _Seg(seg["start"], seg["end"], seg["text"])
                if on_progress is not None:
                    on_progress(we / duration if duration > 0 else 1.0)
                if _is_set(cancel):
                    raise Cancelled()
        finally:
            log("cohere job: windows %d (done %d), model %.1fs, total %.1fs, word timing %s, alignment errors %d"
                % (stats["windows"], stats["done"], stats["model_s"], time.time() - t_job,
                   "on" if state["words"] else "off", stats["align_errors"]))


def selfcheck_cohere():
    """Cohere 엔진 부품 확인. 글자는 영어(ASCII)로만 찍고, 자세한 내용은 log.txt 에 남긴다.
    받아쓰기가 될 것 같으면 0, 아니면 1."""
    ok, words = True, False
    torch = None
    try:
        import torch
        print("torch", torch.__version__)
    except Exception:
        log("selfcheck-cohere torch:", traceback.format_exc())
        print("torch MISSING")
        ok = False
    try:
        import transformers
        print("transformers", transformers.__version__)
        getattr(transformers, "CohereAsrV2ForConditionalGeneration")
        getattr(transformers, "CohereAsrV2Processor")
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor  # noqa: F401
        print("cohere classes OK")
    except Exception:
        log("selfcheck-cohere transformers:", traceback.format_exc())
        print("transformers or cohere classes MISSING")
        ok = False
    try:
        import torchaudio
        print("torchaudio", torchaudio.__version__)
        if torch is None:
            raise RuntimeError("no torch")
        from torchaudio.functional import forced_align
        g = torch.Generator().manual_seed(0)
        lp = torch.randn(1, 12, 5, generator=g).log_softmax(-1)
        forced_align(lp, torch.tensor([[1, 2, 3]]), blank=0)
        words = True
    except Exception:
        log("selfcheck-cohere torchaudio:", traceback.format_exc())
        print("torchaudio forced_align NOT WORKING")
    print("TRANSCRIBE", "OK" if ok else "NO")
    print("WORD_TIMING", "OK" if (ok and words) else "NO")
    return 0 if ok else 1


# ----------------------------------------------------------------------------
# 받아쓰기 작업
# ----------------------------------------------------------------------------
class Job:
    def __init__(self, filename, path, lang, quality, folder="", memo="", vocab=False, auto="none",
                 hotwords="", speakers=""):
        self.id = uuid.uuid4().hex
        self.speakers = speakers  # 말한 사람 나누기: "" (안 함), "auto", "2".."8"
        self.spk_progress = 0.0
        self.spk_count = 0
        self.spk_error = ""
        self.filename = filename
        self.path = path
        self.lang = lang
        self.quality = quality
        self.folder = folder      # 새 기록을 넣을 폴더 ("" = 폴더 없음)
        self.memo = memo          # 새 기록에 붙일 메모
        self.vocab = vocab        # 단어장 쓰기
        self.auto = auto          # 받아쓴 뒤 자동으로: none, summary, all
        self.hotwords = hotwords  # 단어장 낱말을 띄어 쓴 줄 (Whisper hotwords)
        self.auto_started = False
        self.status = "preparing"  # preparing, downloading, loading, decoding, transcribing, speakers, done, error, cancelled
        self.progress = 0.0
        self.segments = []
        self.duration = 0.0
        self.error = ""
        self.result_file = ""
        self.record_id = ""
        self.dl_done = 0
        self.dl_total = 0
        self.created = time.time()
        self.t_start = None  # 받아쓰기(인식)를 시작한 때
        self.t_end = None
        self.cancel = threading.Event()
        self.lock = threading.Lock()

    def set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    @property
    def active(self):
        return self.status not in ("done", "error", "cancelled")

    def snapshot(self, since=0):
        with self.lock:
            now = time.time()
            elapsed = ((self.t_end or now) - self.t_start) if self.t_start else 0.0
            eta = None
            if self.status == "transcribing" and self.progress > 0.02 and elapsed > 3:
                eta = elapsed / self.progress * (1.0 - self.progress)
            view = {
                "id": self.id, "filename": self.filename, "status": self.status,
                "progress": round(self.progress, 4), "duration": round(self.duration, 1),
                "elapsed": round(elapsed, 1), "eta": None if eta is None else round(eta),
                "error": self.error, "result_file": self.result_file, "record_id": self.record_id,
                "dl_done": self.dl_done, "dl_total": self.dl_total,
                "n_segments": len(self.segments), "segments": self.segments[since:],
                "quality": self.quality, "lang": self.lang,
                "folder": self.folder, "vocab": bool(self.vocab), "auto": self.auto,
                "auto_started": self.auto_started,
                "speakers": self.speakers, "spk_progress": round(self.spk_progress, 3),
                "spk_count": self.spk_count, "spk_error": self.spk_error,
            }
            if FAKE:
                view["hotwords"] = self.hotwords
            return view


_state_lock = threading.Lock()
_current = None  # 지금(또는 마지막) 작업


def decode(path):
    from faster_whisper.audio import decode_audio
    try:
        return decode_audio(str(path), sampling_rate=16000)
    except Exception as first:
        log("decode by path failed, retry with file object:", repr(first))
        with open(path, "rb") as f:
            return decode_audio(f, sampling_rate=16000)


def run_job(job):
    try:
        model = ensure_model(job, job.quality)
        if job.cancel.is_set():
            raise Cancelled()

        job.set(status="decoding")
        try:
            audio = decode(job.path)
        except Exception:
            log("decode failed:", traceback.format_exc())
            raise UserError("이 파일에서 소리를 읽지 못했어요. 녹음 파일(m4a, mp3, wav 등)이 맞는지 확인해 주세요.")
        duration = len(audio) / 16000.0
        if duration < 0.2:
            raise UserError("파일에 소리가 들어 있지 않아요.")
        job.set(duration=duration, status="transcribing", t_start=time.time())
        if job.cancel.is_set():
            raise Cancelled()

        language = None if job.lang == "auto" else job.lang
        if MODELS[job.quality]["engine"] == "cohere":
            # 시험용 엔진: 말소리 찾기와 30초 창 나누기는 엔진 안에서 한다. 단어장(hotwords)은 없다.
            def on_progress(p):
                with job.lock:
                    job.progress = max(job.progress, min(0.999, float(p)))
            segments, _info = model.transcribe(audio, language=language, cancel=job.cancel, on_progress=on_progress)
        else:
            opts = dict(language=language, beam_size=5, condition_on_previous_text=False)
            if job.hotwords and (FAKE or whisper_takes_hotwords()):
                opts["hotwords"] = job.hotwords
            try:
                segments, _info = model.transcribe(audio, vad_filter=True, **opts)
            except Exception:
                # 말소리 구간 찾기(VAD)가 안 되는 PC에서는 그 기능 없이 진행한다
                log("transcribe with VAD failed, retry without:", traceback.format_exc())
                segments, _info = model.transcribe(audio, vad_filter=False, **opts)

        for seg in segments:
            if job.cancel.is_set():
                raise Cancelled()
            item = {"start": round(float(seg.start), 2), "end": round(float(seg.end), 2), "text": seg.text}
            with job.lock:
                job.segments.append(item)
                job.progress = max(job.progress, min(0.999, float(seg.end) / duration))

        if job.speakers and job.segments:
            # 말한 사람 나누기: 안 되더라도 받아쓴 글은 그대로 남긴다
            job.set(status="speakers")
            try:
                def on_spk(x):
                    with job.lock:
                        job.spk_progress = max(job.spk_progress, min(0.999, float(x)))
                turns = diarize(audio, job.speakers, job.cancel, on_spk)
                with job.lock:
                    job.spk_count = assign_speakers(job.segments, turns, merge_small=job.speakers == "auto")
                    job.spk_progress = 1.0
            except Cancelled:
                raise
            except Exception:
                log("speakers failed, keeping the plain transcript:", traceback.format_exc())
                job.set(spk_error="말한 사람은 나누지 못했어요. 글은 그대로 받아썼어요.")
        del audio

        RESULT_DIR.mkdir(parents=True, exist_ok=True)
        out = unique_path(RESULT_DIR, safe_stem(job.filename) + "_받아쓰기", ".txt")
        out.write_text(to_text(job.segments), encoding="utf-8-sig")
        rec = new_record(job)
        auto_ai(job, rec)  # '받아쓴 뒤 자동으로' - 끝났다고 알리기 전에 AI 일을 걸어 둔다
        job.set(progress=1.0, status="done", t_end=time.time(), result_file=out.name, record_id=rec["id"])
        log("job done:", job.filename, job.quality, "%.0fs audio" % duration, "in %.0fs" % (job.t_end - job.t_start))
    except Cancelled:
        job.set(status="cancelled", t_end=time.time())
        log("job cancelled:", job.filename)
    except UserError as e:
        job.set(status="error", error=str(e), t_end=time.time())
    except MemoryError:
        job.set(status="error", t_end=time.time(),
                error="컴퓨터 메모리가 모자라요. 다른 프로그램을 닫거나 '빠르게'로 다시 해 보세요.")
    except Exception:
        log("job failed:", traceback.format_exc())
        job.set(status="error", t_end=time.time(),
                error="받아쓰는 중에 문제가 생겼어요. 다시 시도해 주세요. (자세한 내용: runtime 폴더의 log.txt)")
    finally:
        try:
            os.remove(job.path)
        except OSError:
            pass


# ----------------------------------------------------------------------------
# 기록 보관 (받아쓴 글, 스크립트, 요약, 회의록, 할 일을 파일 하나에 모아 둔다)
# ----------------------------------------------------------------------------
REC_ID_RE = re.compile(r"^\d{8}-\d{6}-[0-9a-f]{6}$")
DOC_KINDS = ("summary", "minutes", "tasks")
DOC_NAMES = {"summary": "요약", "minutes": "회의록", "tasks": "할 일"}
_rec_lock = threading.RLock()


def rec_path(rid):
    if not REC_ID_RE.match(rid or ""):
        raise KeyError(rid)
    return RECORDS_DIR / (rid + ".json")


def load_record(rid):
    p = rec_path(rid)
    with _rec_lock:
        try:
            with open(p, "r", encoding="utf-8") as f:
                rec = json.load(f)
        except FileNotFoundError:
            raise KeyError(rid)
    rec.setdefault("docs", {})
    rec.setdefault("segments", [])
    rec_defaults(rec)
    return rec


def rec_defaults(rec):
    """1.1.0 때 만든 기록에는 없는 칸을 기본값으로 채운다."""
    if not isinstance(rec.get("folder"), str):
        rec["folder"] = ""
    if not isinstance(rec.get("star"), bool):
        rec["star"] = False
    if not isinstance(rec.get("memo"), str):
        rec["memo"] = ""
    if not isinstance(rec.get("audio"), str):
        rec["audio"] = ""
    return rec


def save_record(rec):
    p = rec_path(rec["id"])
    rec["updated"] = time.time()
    with _rec_lock:
        RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(rec, f, ensure_ascii=False)
        os.replace(tmp, p)


def update_record(rid, change):
    with _rec_lock:
        rec = load_record(rid)
        change(rec)
        save_record(rec)
        return rec


AUDIO_EXT_RE = re.compile(r"^[a-z0-9]{1,5}$")
AUDIO_TYPES = {
    "mp3": "audio/mpeg", "m4a": "audio/mp4", "mp4": "audio/mp4", "aac": "audio/aac", "wav": "audio/wav",
    "ogg": "audio/ogg", "oga": "audio/ogg", "opus": "audio/ogg", "webm": "audio/webm", "flac": "audio/flac",
}


def audio_ext(filename):
    ext = Path(filename or "").suffix[1:].lower()
    return ext if AUDIO_EXT_RE.match(ext) else "bin"


def audio_path(rec):
    """기록에 딸린 녹음 파일 경로. 이름이 이상하거나 기록/ 밖을 가리키면 None."""
    name = rec.get("audio") or ""
    if not isinstance(name, str) or not name:
        return None
    stem, dot, ext = name.partition(".")
    if stem != rec.get("id") or not dot or not AUDIO_EXT_RE.match(ext) or not REC_ID_RE.match(stem):
        return None
    base = RECORDS_DIR.resolve()
    p = (RECORDS_DIR / name).resolve()
    if p.parent != base:
        return None
    return p


def move_file(src, dst):
    """파일을 옮긴다. 윈도우에서 바로 옮기지 못하면 복사한 뒤 원래 파일을 지운다."""
    try:
        os.replace(src, dst)
        return
    except OSError:
        log("move failed, copy instead:", traceback.format_exc())
    try:
        shutil.copyfile(src, dst)
    except Exception:
        try:
            os.remove(dst)
        except OSError:
            pass
        raise
    try:
        os.remove(src)
    except OSError:
        log("work file left behind:", src)


def keep_audio(job, rid):
    """설정이 켜져 있으면 받아쓴 녹음 파일을 기록/ 으로 옮긴다. 옮긴 파일 이름(없으면 "")."""
    if not get_settings()["keep_audio"]:
        return ""
    name = "%s.%s" % (rid, audio_ext(job.filename))
    try:
        RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        move_file(job.path, RECORDS_DIR / name)
        return name
    except Exception:
        log("keep audio failed:", traceback.format_exc())
        return ""


def new_record(job):
    rid = time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
    with _meta_lock:
        folder = job.folder if job.folder in load_folders() else ""
    rec = {
        "id": rid, "title": safe_stem(job.filename), "filename": job.filename,
        "created": time.time(), "date": time.strftime("%Y-%m-%d"), "people": "",
        "duration": round(job.duration, 1), "lang": job.lang, "quality": job.quality,
        "engine": MODELS.get(job.quality, {}).get("engine", ""),
        "segments": list(job.segments), "script": to_text(job.segments, timestamps=True),
        "docs": {}, "folder": folder, "star": False, "memo": job.memo or "",
        "audio": keep_audio(job, rid),
    }
    save_record(rec)
    return rec


def script_preview(script, n=90):
    text = STAMP_RE.sub(" ", script or "")
    text = re.sub(r"\s+", " ", text).strip()
    return text[:n]


def record_brief(rec):
    rec_defaults(rec)
    p = audio_path(rec)
    return {
        "id": rec["id"], "title": rec.get("title") or "녹음", "created": rec.get("created", 0),
        "date": rec.get("date", ""), "duration": rec.get("duration", 0),
        "has": {k: bool(((rec.get("docs") or {}).get(k) or {}).get("text")) for k in DOC_KINDS},
        "folder": rec["folder"], "star": rec["star"], "has_audio": bool(p and p.is_file()),
        "preview": script_preview(rec.get("script")), "filename": rec.get("filename") or "",
    }


def record_files():
    """기록/ 안에서 기록 파일(<id>.json)만 고른다. 폴더 목록, 단어장, 녹음 파일은 뺀다."""
    try:
        return [p for p in RECORDS_DIR.iterdir() if p.suffix == ".json" and REC_ID_RE.match(p.stem)]
    except OSError:
        return []


def list_records():
    out = []
    with _rec_lock:
        for p in record_files():
            try:
                with open(p, "r", encoding="utf-8") as f:
                    rec = json.load(f)
                if not isinstance(rec, dict) or rec.get("id") != p.stem:
                    raise ValueError("bad record")
                out.append(record_brief(rec))
            except Exception:
                log("record unreadable:", p.name)
    out.sort(key=lambda r: r["created"], reverse=True)
    return out


def record_view(rec):
    """화면에 보낼 모양. 조각(segments)과 AI 메모는 크기만 크고 화면에 필요 없어서 뺀다."""
    rec_defaults(rec)
    v = {k: rec.get(k) for k in ("id", "title", "filename", "created", "date", "people", "duration", "script")}
    v["docs"] = {k: (rec.get("docs") or {}).get(k) or {"text": ""} for k in DOC_KINDS}
    v["has_segments"] = bool(rec.get("segments"))
    v["speakers"] = speaker_count(rec.get("segments"))   # 말한 사람 수 (0 = 나누지 않은 기록)
    v["speaker_names"] = speaker_names(rec)                # 번호 순서대로의 이름 (바꾼 이름이 있으면 그것)
    # 문장 단위로 따라 읽기: 조각마다 [시작, 끝, 띄어쓰기를 뺀 글자 수] 만 보낸다 (글은 script 에 있다)
    v["times"] = [[round(float(s.get("start") or 0), 2), round(float(s.get("end") or 0), 2),
                   len(re.sub(r"\s", "", s.get("text") or ""))]
                  for s in rec.get("segments") or [] if (s.get("text") or "").strip()]
    v["folder"] = rec["folder"]
    v["star"] = rec["star"]
    v["memo"] = rec["memo"]
    p = audio_path(rec)
    v["has_audio"] = bool(p and p.is_file())
    # 어느 엔진으로 받아썼는지 (1.3.0 부터 적는다. 예전 기록은 "")
    v["engine"] = rec.get("engine") if isinstance(rec.get("engine"), str) else ""
    v["quality"] = rec.get("quality") if isinstance(rec.get("quality"), str) else ""
    return v


def delete_audio(rec):
    p = audio_path(rec)
    if p is not None:
        try:
            os.remove(p)
        except FileNotFoundError:
            pass
        except OSError:
            log("audio delete failed:", traceback.format_exc())


# ----------------------------------------------------------------------------
# 폴더와 단어장 (기록/ 안에 두어서 프로그램을 다시 깔아도 남는다)
# ----------------------------------------------------------------------------
FOLDERS_PATH = RECORDS_DIR / "_folders.json"
VOCAB_PATH = RECORDS_DIR / "_vocab.json"
MAX_FOLDERS = 30
FOLDER_MAX_LEN = 30
MAX_WORDS = 50
WORD_MIN_LEN, WORD_MAX_LEN = 2, 24
CTRL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")
_meta_lock = threading.RLock()  # 순서: _meta_lock 다음에 _rec_lock


def _read_list(path, key):
    try:
        with open(path, "r", encoding="utf-8") as f:
            d = json.load(f)
        items = d.get(key) if isinstance(d, dict) else None
        if isinstance(items, list):
            return [x for x in items if isinstance(x, str)]
    except FileNotFoundError:
        pass
    except Exception:
        log("unreadable:", path.name, traceback.format_exc())
    return []


def _write_list(path, key, items):
    RECORDS_DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({key: items}, f, ensure_ascii=False)
    os.replace(tmp, path)


def load_folders():
    return _read_list(FOLDERS_PATH, "folders")


def clean_folder_name(name):
    if not isinstance(name, str):
        raise UserError("폴더 목록이 올바르지 않아요.")
    name = name.strip()
    if not name:
        raise UserError("폴더 이름을 적어 주세요.")
    if len(name) > FOLDER_MAX_LEN:
        raise UserError("폴더 이름은 30자까지 쓸 수 있어요.")
    if CTRL_RE.search(name):
        raise UserError("폴더 이름에 쓸 수 없는 글자가 있어요.")
    return name


def clean_folders(items):
    if not isinstance(items, list):
        raise UserError("폴더 목록이 올바르지 않아요.")
    out, seen = [], set()
    for item in items:
        name = clean_folder_name(item)
        if name.casefold() in seen:
            raise UserError("같은 이름의 폴더가 이미 있어요.")
        seen.add(name.casefold())
        out.append(name)
    if len(out) > MAX_FOLDERS:
        raise UserError("폴더는 30개까지 만들 수 있어요.")
    return out


def _move_records(mapping):
    """기록들의 폴더를 바꾼다. mapping(옛 이름 -> 새 이름)에 없는 폴더는 그대로."""
    with _rec_lock:
        for p in record_files():
            try:
                rec = load_record(p.stem)
            except Exception:
                continue
            if rec["folder"] in mapping:
                rec["folder"] = mapping[rec["folder"]]
                save_record(rec)


def save_folders(items):
    with _meta_lock:
        names = clean_folders(items)
        _write_list(FOLDERS_PATH, "folders", names)
        # 목록에서 빠진 폴더에 있던 기록은 '폴더 없음'으로
        with _rec_lock:
            for p in record_files():
                try:
                    rec = load_record(p.stem)
                except Exception:
                    continue
                if rec["folder"] and rec["folder"] not in names:
                    rec["folder"] = ""
                    save_record(rec)
        return names


def rename_folder(old, new):
    with _meta_lock:
        names = load_folders()
        if not isinstance(old, str) or not isinstance(new, str):
            raise UserError("폴더 목록이 올바르지 않아요.")
        old = old.strip()
        if old not in names:
            raise UserError("그런 폴더가 없어요.")
        new = clean_folder_name(new)
        if new == old:
            return names
        if any(n.casefold() == new.casefold() for n in names if n != old):
            raise UserError("같은 이름의 폴더가 이미 있어요.")
        names = [new if n == old else n for n in names]
        _write_list(FOLDERS_PATH, "folders", names)
        _move_records({old: new})
        return names


def load_vocab():
    return _read_list(VOCAB_PATH, "words")


def clean_vocab(items):
    if not isinstance(items, list):
        raise UserError("단어 목록이 올바르지 않아요.")
    out, seen = [], set()
    for item in items:
        if not isinstance(item, str):
            raise UserError("단어 목록이 올바르지 않아요.")
        word = item.strip()
        if not word:
            continue
        shown = word[:30]
        if CTRL_RE.search(word):
            raise UserError("'%s' — 단어에 쓸 수 없는 글자가 있어요." % CTRL_RE.sub("", shown))
        if not (WORD_MIN_LEN <= len(word) <= WORD_MAX_LEN):
            raise UserError("'%s' — 단어는 2자에서 24자 사이로 적어 주세요." % shown)
        if word.casefold() in seen:
            raise UserError("'%s' — 이미 단어장에 있는 단어예요." % shown)
        seen.add(word.casefold())
        out.append(word)
    if len(out) > MAX_WORDS:
        raise UserError("단어장에는 50개까지 넣을 수 있어요.")
    return out


def save_vocab(items):
    with _meta_lock:
        words = clean_vocab(items)
        _write_list(VOCAB_PATH, "words", words)
        return words


_settings_lock = threading.RLock()
THEMES = ("dark", "light")
MINUTES_STYLE_MAX = 6000    # 예전 회의록 보기로 넣어 둘 수 있는 글자 수
MINUTES_STYLE_USE = 1000    # 그 가운데 AI에게 보여 주는 뼈대의 글자 수


def style_skeleton(text, limit=MINUTES_STYLE_USE):
    """예전 회의록에서 짜임새와 말투만 남긴 뼈대를 만든다.
    짧은 줄(제목, 소제목, 짧은 항목)은 그대로 두고, 긴 줄은 앞머리와 끝맺음만 남긴다.
    내용이 덜 들어가므로 AI가 예전 회의의 내용을 옮겨 쓸 일도 줄고, AI가 한 번에 읽을 수 있는 양도 아낀다."""
    out, total, blank = [], 0, True
    for raw in str(text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = CTRL_RE.sub("", raw).rstrip()
        if not line.strip():
            if not blank:
                out.append("")
            blank = True
            continue
        blank = False
        if len(line) > 40:
            line = line[:18].rstrip() + " … " + line[-14:].lstrip()
        if total + len(line) > limit:
            break
        out.append(line)
        total += len(line) + 1
    return "\n".join(out).strip()


def get_settings():
    """화면 설정. 저장된 값이 없거나 이상하면 기본값."""
    d = load_settings()
    theme = d.get("theme") if d.get("theme") in THEMES else "light"  # 1.3.1 부터 밝은 화면이 기본
    keep = d.get("keep_audio") if isinstance(d.get("keep_audio"), bool) else True
    style = d.get("minutes_style") if isinstance(d.get("minutes_style"), str) else ""
    return {"theme": theme, "keep_audio": keep, "minutes_style": style[:MINUTES_STYLE_MAX]}


def update_settings(change):
    """설정 파일의 다른 값(AI 모델 등)은 그대로 두고 일부만 바꾼다."""
    with _settings_lock:
        d = load_settings()
        d.update(change)
        save_settings(d)


def load_settings():
    try:
        with open(SETTINGS_PATH, "r", encoding="utf-8") as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def save_settings(d):
    try:
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        tmp = SETTINGS_PATH.with_name(SETTINGS_PATH.name + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, SETTINGS_PATH)
    except Exception:
        log("settings save failed:", traceback.format_exc())


# ----------------------------------------------------------------------------
# 이 컴퓨터 안의 AI (Ollama) - 요약, 회의록, 할 일
# ----------------------------------------------------------------------------
OLLAMA_URL = os.environ.get("SORIGUL_OLLAMA", "http://127.0.0.1:11434")
OLLAMA_PAGE = "https://ollama.com/download"
AI_MODELS = [
    {"tag": "gemma3:4b", "name": "기본", "gb": 3.4, "ram": 8,
     "note": "메모리 8GB 이상인 PC에 맞아요"},
    {"tag": "gemma3:12b", "name": "더 꼼꼼하게", "gb": 8.2, "ram": 16,
     "note": "메모리 16GB 이상인 PC에 맞아요. 더 느리지만 더 잘 정리해요"},
]
AI_NUM_CTX = 8192       # AI가 한 번에 읽을 수 있는 양(토큰)
AI_DIRECT_MAX = 4000    # 이 글자 수까지는 받아쓴 글을 통째로 읽힌다
AI_CHUNK = 3500         # 더 길면 이만큼씩 잘라 메모를 뽑은 뒤, 메모로 문서를 만든다
AI_NOTES_MAX = 4500     # 메모가 이보다 길면 한 번 더 줄인다

AI_SYSTEM = (
    "당신은 회의나 통화 녹음을 받아쓴 글을 정리하는 한국어 비서입니다. "
    "받아쓴 글에 있는 내용만 쓰고, 없는 내용은 지어내지 않습니다. "
    "음성 인식이 잘못 알아들은 낱말은 문맥에 맞게 바로잡아 읽습니다. "
    "답은 한국어로 쓰고, 인사말이나 머리말, 맺음말 없이 요청한 형식만 씁니다."
)


def _ollama_addr():
    u = urllib.parse.urlsplit(OLLAMA_URL)
    return u.hostname or "127.0.0.1", u.port or 11434


def ollama_get(path, timeout=3.0):
    host, port = _ollama_addr()
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.request("GET", path)
        resp = conn.getresponse()
        data = resp.read()
        if resp.status != 200:
            raise RuntimeError("ollama %s -> %d" % (path, resp.status))
        return json.loads(data.decode("utf-8"))
    finally:
        conn.close()


def find_ollama_exe():
    exe = shutil.which("ollama")
    if exe:
        return exe
    if os.name == "nt":
        for env, sub in (("LocalAppData", ("Programs", "Ollama", "ollama.exe")),
                         ("ProgramFiles", ("Ollama", "ollama.exe"))):
            base = os.environ.get(env)
            if base:
                p = Path(base).joinpath(*sub)
                if p.exists():
                    return str(p)
    return None


def total_ram_gb():
    try:
        if os.name == "nt":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            st = MEMORYSTATUSEX()
            st.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
                return round(st.ullTotalPhys / 1024 ** 3, 1)
            return None
        return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024 ** 3, 1)
    except Exception:
        return None


_ai_status = {"running": False, "installed": False, "version": "", "models": [], "checked": 0.0}
_ai_status_lock = threading.Lock()
_ai_wanted = 0.0   # 화면이 AI 상태를 마지막으로 물어본 때
_ram_gb = None


def refresh_ai_status():
    st = {"running": False, "installed": False, "version": "", "models": []}
    try:
        st["version"] = str(ollama_get("/api/version").get("version", ""))
        st["running"] = True
        tags = ollama_get("/api/tags")
        st["models"] = sorted(str(m.get("name") or m.get("model") or "") for m in tags.get("models", []))
    except Exception:
        pass
    st["installed"] = st["running"] or bool(find_ollama_exe())
    st["checked"] = time.time()
    with _ai_status_lock:
        _ai_status.update(st)
    return st


def ai_status_loop():
    """윈도우에서는 꺼진 포트에 붙어 보는 데 2초쯤 걸려서, 화면 요청과 따로 뒤에서 확인한다."""
    while True:
        try:
            if time.time() - _ai_wanted < 20:
                refresh_ai_status()
        except Exception:
            log("ai status failed:", traceback.format_exc())
        time.sleep(3)


def ai_status_view():
    global _ai_wanted
    _ai_wanted = time.time()
    with _ai_status_lock:
        st = dict(_ai_status)
    have = set(st["models"])
    settings = load_settings()
    choices = []
    for m in AI_MODELS:
        choices.append(dict(m, ready=model_present(m["tag"], have), recommended=True))
    for name in st["models"]:
        if not any(same_model(name, m["tag"]) for m in AI_MODELS):
            choices.append({"tag": name, "name": name, "gb": None, "ram": None, "note": "", "ready": True,
                            "recommended": False})
    chosen = settings.get("ai_model") or ""
    if not any(c["tag"] == chosen for c in choices):
        chosen = default_ai_model(have)
    return {"running": st["running"], "installed": st["installed"], "version": st["version"],
            "choices": choices, "chosen": chosen, "ram_gb": _ram_gb, "known": st["checked"] > 0,
            "install": _ai_install.snapshot() if _ai_install else None,
            "can_install": IS_WINDOWS or bool(FAKE_INSTALL)}


def same_model(a, b):
    def norm(x):
        x = (x or "").strip().lower()
        return x if ":" in x else x + ":latest"
    return norm(a) == norm(b)


def model_present(tag, have):
    return any(same_model(tag, h) for h in have)


def default_ai_model(have):
    for m in reversed(AI_MODELS):  # 좋은 모델이 이미 있으면 그걸 쓴다
        if model_present(m["tag"], have):
            return m["tag"]
    if _ram_gb is not None and _ram_gb >= 30:
        return AI_MODELS[1]["tag"]
    return AI_MODELS[0]["tag"]


def start_ollama():
    """설치돼 있는데 꺼져 있으면 켠다. 켜졌으면 True."""
    if refresh_ai_status()["running"]:
        return True
    exe = find_ollama_exe()
    if not exe:
        return False
    try:
        flags = 0x08000000 if os.name == "nt" else 0  # 검은 창 없이
        subprocess.Popen([exe, "serve"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, creationflags=flags)
    except Exception:
        log("ollama start failed:", traceback.format_exc())
        return False
    for _ in range(30):
        time.sleep(0.5)
        if refresh_ai_status()["running"]:
            return True
    return False


# ----------------------------------------------------------------------------
# AI 프로그램(Ollama) 단추 하나로 설치하기
#   공식 설치 파일을 내려받고 → 서명을 확인하고 → 창 없이 설치하고 → 켜고 → 기본 AI 모델까지 받아 둔다.
#   사용자가 화면에서 '설치하기' 단추를 눌렀을 때만 돈다. 안 되면 화면이 설치 페이지를 여는 길을 안내한다.
# ----------------------------------------------------------------------------
OLLAMA_SETUP_URLS = [u for u in (os.environ.get("SORIGUL_OLLAMA_SETUP_URL") or "").split("|") if u] or [
    "https://ollama.com/download/OllamaSetup.exe",
    "https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe",
]
OLLAMA_SETUP_ARGS = ["/SP-", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]  # 설치 창과 물음 없이
OLLAMA_SETUP_MIN_BYTES = int(os.environ.get("SORIGUL_OLLAMA_SETUP_MIN", str(50 * 1024 * 1024)))
OLLAMA_SETUP_FREE_GB = 8      # 설치 파일 + 프로그램 + 기본 AI 모델이 들어갈 자리
OLLAMA_SIGNER = "ollama"      # 설치 파일 서명에 들어 있어야 하는 이름
FAKE_INSTALL = os.environ.get("SORIGUL_FAKE_INSTALL", "")  # 시험용: ok / fail
FAKE_INSTALL_STEP = float(os.environ.get("SORIGUL_FAKE_INSTALL_STEP", "0.15"))  # 시험용: 흉내 낸 한 걸음(초)
IS_WINDOWS = os.name == "nt"


class AiInstall:
    """status: downloading, checking, installing, starting, pulling, done, error, cancelled"""

    def __init__(self, model):
        self.id = uuid.uuid4().hex
        self.model = model
        self.status = "downloading"
        self.done = 0
        self.total = 0
        self.error = ""
        self.manual = False       # True 면 화면이 '직접 설치' 길을 권한다
        self.model_ready = False
        self.t_start = time.time()
        self.t_end = None
        self.cancel = threading.Event()
        self.lock = threading.Lock()
        self.conn = None

    def set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                if k == "pull_done":
                    k = "done"
                elif k == "pull_total":
                    k = "total"
                elif k == "status" and v == "pulling":
                    self.done = 0
                    self.total = 0
                setattr(self, k, v)

    @property
    def active(self):
        return self.status not in ("done", "error", "cancelled")

    def stop(self):
        self.cancel.set()
        conn = self.conn
        sock = getattr(conn, "sock", None) if conn is not None else None
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def snapshot(self):
        with self.lock:
            return {"id": self.id, "status": self.status, "done": self.done, "total": self.total,
                    "error": self.error, "manual": self.manual, "model": self.model,
                    "model_ready": self.model_ready,
                    "can_cancel": self.status in ("downloading", "pulling"),
                    "elapsed": round((self.t_end or time.time()) - self.t_start, 1)}


_ai_install = None


def setup_dir():
    import tempfile
    d = Path(tempfile.gettempdir()) / "sorigul-setup"
    d.mkdir(parents=True, exist_ok=True)
    return d


def free_gb(path):
    try:
        return shutil.disk_usage(str(path)).free / 1024 ** 3
    except Exception:
        return None


def download_setup(job, urls, dest):
    """설치 파일을 dest 에 받는다. 주소를 차례로 써 보고, 다 안 되면 UserError."""
    part = Path(str(dest) + ".part")
    last = ""
    for url in urls:
        if job.cancel.is_set():
            raise Cancelled()
        job.set(done=0, total=0)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Sorigul/" + VERSION})
            with urllib.request.urlopen(req, timeout=30) as resp, open(part, "wb") as f:
                total = int(resp.headers.get("Content-Length") or 0)
                job.set(total=total)
                got = 0
                while True:
                    if job.cancel.is_set():
                        raise Cancelled()
                    buf = resp.read(1024 * 256)
                    if not buf:
                        break
                    f.write(buf)
                    got += len(buf)
                    job.set(done=got)
            if total and got != total:
                raise RuntimeError("short download %d/%d" % (got, total))
            with open(part, "rb") as f:
                head = f.read(2)
            if got < OLLAMA_SETUP_MIN_BYTES or head != b"MZ":
                raise RuntimeError("not an installer: %d bytes, head %r" % (got, head))
            os.replace(str(part), str(dest))
            log("setup downloaded:", url, got)
            return got
        except Cancelled:
            try:
                part.unlink()
            except OSError:
                pass
            raise
        except Exception:
            last = traceback.format_exc()
            log("setup download failed:", url, last)
            try:
                part.unlink()
            except OSError:
                pass
    raise UserError("AI 프로그램 설치 파일을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.")


def verify_setup(path):
    """윈도우가 설치 파일의 서명을 믿는지, 서명한 곳이 Ollama 인지 확인한다. (ok, 까닭)"""
    env = dict(os.environ, SORIGUL_CHECK_FILE=str(path))
    cmd = ("$s = Get-AuthenticodeSignature -LiteralPath $env:SORIGUL_CHECK_FILE; "
           "Write-Output ([string]$s.Status); Write-Output ([string]$s.SignerCertificate.Subject)")
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", cmd], env=env,
                             stdin=subprocess.DEVNULL, capture_output=True, timeout=180,
                             creationflags=0x08000000 if os.name == "nt" else 0)
    except Exception:
        log("setup verify failed to run:", traceback.format_exc())
        return False, "check failed to run"
    lines = [x.strip() for x in out.stdout.decode("utf-8", "replace").splitlines() if x.strip()]
    status = lines[0] if lines else ""
    subject = lines[1] if len(lines) > 1 else ""
    log("setup signature:", status, "|", subject)
    if status != "Valid":
        return False, "signature " + (status or "unknown")
    if OLLAMA_SIGNER not in subject.lower():
        return False, "signer " + subject
    return True, subject


def run_setup(path):
    """설치 파일을 창 없이 돌리고 끝날 때까지 기다린다. 끝난 값(0 이면 성공)을 돌려준다."""
    proc = subprocess.Popen([str(path)] + OLLAMA_SETUP_ARGS, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc.wait(timeout=30 * 60)


def wait_ollama(job, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if job.cancel.is_set():
            raise Cancelled()
        if refresh_ai_status()["running"]:
            return True
        time.sleep(1)
    return False


MANUAL_HINT = " 아래 ‘직접 설치하기’로 설치 페이지를 열어 설치할 수도 있어요."


def ai_install_run(job):
    dest = None
    try:
        if FAKE_INSTALL:
            for i in range(1, 6):
                if job.cancel.is_set():
                    raise Cancelled()
                job.set(done=i * 200 * 1024 * 1024, total=1000 * 1024 * 1024)
                time.sleep(FAKE_INSTALL_STEP)
            if FAKE_INSTALL == "fail":
                job.set(manual=True)
                raise UserError("내려받은 설치 파일이 Ollama 에서 만든 것인지 확인하지 못해 설치하지 않았어요." + MANUAL_HINT)
            job.set(status="checking")
            time.sleep(FAKE_INSTALL_STEP)
            job.set(status="installing")
            time.sleep(FAKE_INSTALL_STEP * 2)
        else:
            if not IS_WINDOWS:
                job.set(manual=True)
                raise UserError("자동 설치는 윈도우에서만 돼요." + MANUAL_HINT)
            if find_ollama_exe() is None:
                base = os.environ.get("LocalAppData") or str(Path.home())
                free = free_gb(base)
                if free is not None and free < OLLAMA_SETUP_FREE_GB:
                    raise UserError("디스크에 남은 공간이 %.0fGB 예요. AI 프로그램과 AI 모델을 넣으려면 %dGB 쯤 있어야 해요. "
                                    "공간을 비운 뒤 다시 눌러 주세요." % (free, OLLAMA_SETUP_FREE_GB))
                dest = setup_dir() / "OllamaSetup.exe"
                download_setup(job, OLLAMA_SETUP_URLS, dest)
                job.set(status="checking")
                ok, why = verify_setup(dest)
                if not ok:
                    log("setup refused:", why)
                    job.set(manual=True)
                    raise UserError("내려받은 설치 파일이 Ollama 에서 만든 것인지 확인하지 못해 설치하지 않았어요." + MANUAL_HINT)
                if job.cancel.is_set():
                    raise Cancelled()
                job.set(status="installing")
                try:
                    code = run_setup(dest)
                except Exception:
                    log("setup run failed:", traceback.format_exc())
                    code = -1
                log("setup exit code:", code)
                if code != 0 and find_ollama_exe() is None:
                    job.set(manual=True)
                    raise UserError("AI 프로그램을 설치하지 못했어요." + MANUAL_HINT)
        job.set(status="starting")
        if not wait_ollama(job, 3 if FAKE_INSTALL else 20):
            if not start_ollama() and not wait_ollama(job, 3 if FAKE_INSTALL else 40):
                raise UserError("AI 프로그램은 설치했는데 아직 켜지지 않았어요. 잠시 뒤 ‘AI 켜기’를 눌러 주세요.")
        # 기본 AI 모델도 미리 받아 둔다. 여기서 실패해도 설치는 된 것이고, 처음 만들 때 다시 받는다.
        if not model_present(job.model, set(refresh_ai_status()["models"])):
            try:
                ai_pull(job)
            except Cancelled:
                raise
            except UserError:
                job.set(status="done", t_end=time.time(), model_ready=False)
                log("install done, model pull failed:", job.model)
                return
        refresh_ai_status()
        job.set(status="done", t_end=time.time(), model_ready=True)
        log("install done:", job.model)
    except Cancelled:
        job.set(status="cancelled", t_end=time.time())
        log("install cancelled")
    except UserError as e:
        job.set(status="error", error=str(e), t_end=time.time())
    except Exception:
        log("install failed:", traceback.format_exc())
        job.set(status="error", manual=True, t_end=time.time(),
                error="AI 프로그램을 설치하다가 문제가 생겼어요." + MANUAL_HINT)
    finally:
        if dest is not None:
            for p in (dest, Path(str(dest) + ".part")):
                try:
                    p.unlink()
                except OSError:
                    pass


class AiJob:
    def __init__(self, rid, kinds, model):
        self.id = uuid.uuid4().hex
        self.rid = rid
        self.kinds = list(kinds)
        self.model = model
        self.status = "starting"  # starting, pulling, notes, writing, done, error, cancelled
        self.kind = ""            # 지금 쓰고 있는 문서
        self.step = 0
        self.steps = 0
        self.text = ""            # 지금 쓰고 있는 글 (쓰는 대로 늘어난다)
        self.done_kinds = []
        self.error = ""
        self.pull_done = 0
        self.pull_total = 0
        self.t_start = time.time()
        self.t_end = None
        self.cancel = threading.Event()
        self.lock = threading.Lock()
        self.conn = None

    def set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    @property
    def active(self):
        return self.status not in ("done", "error", "cancelled")

    def stop(self):
        self.cancel.set()
        conn = self.conn
        sock = getattr(conn, "sock", None) if conn is not None else None
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)  # 기다리고 있는 읽기를 바로 깨운다
            except OSError:
                pass

    def snapshot(self):
        with self.lock:
            return {
                "id": self.id, "rid": self.rid, "kinds": self.kinds, "kind": self.kind, "model": self.model,
                "status": self.status, "step": self.step, "steps": self.steps, "text": self.text,
                "done_kinds": list(self.done_kinds), "error": self.error,
                "pull_done": self.pull_done, "pull_total": self.pull_total,
                "elapsed": round((self.t_end or time.time()) - self.t_start, 1),
            }


_ai_job = None


def ollama_stream(job, path, payload, on_item, timeout=3600):
    """Ollama 에 일을 시키고, 한 줄씩 오는 답을 on_item 으로 넘긴다. 그만하기를 누르면 바로 끊는다."""
    host, port = _ollama_addr()
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    job.conn = conn
    try:
        if job.cancel.is_set():
            raise Cancelled()
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        conn.request("POST", path, body=body, headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        if resp.status != 200:
            detail = resp.read(2000).decode("utf-8", "replace")
            raise RuntimeError("ollama %s -> %d %s" % (path, resp.status, detail))
        while True:
            line = resp.readline()
            if job.cancel.is_set():
                raise Cancelled()
            if not line:
                break
            line = line.strip()
            if not line:
                continue
            item = json.loads(line.decode("utf-8"))
            if item.get("error"):
                raise RuntimeError("ollama error: %s" % item["error"])
            on_item(item)
    except Cancelled:
        raise
    except Exception:
        if job.cancel.is_set():
            raise Cancelled()
        raise
    finally:
        job.conn = None
        try:
            conn.close()
        except Exception:
            pass


def ai_pull(job):
    parts = {}

    def on_item(item):
        digest = item.get("digest")
        if digest and item.get("total"):
            parts[digest] = (int(item.get("completed") or 0), int(item["total"]))
            job.set(pull_done=sum(v[0] for v in parts.values()), pull_total=sum(v[1] for v in parts.values()))

    job.set(status="pulling", pull_done=0, pull_total=0)
    log("ai pull start:", job.model)
    try:
        ollama_stream(job, "/api/pull", {"model": job.model, "name": job.model, "stream": True}, on_item,
                      timeout=600)
    except Cancelled:
        raise
    except Exception:
        log("ai pull failed:", traceback.format_exc())
        raise UserError("AI 모델을 내려받지 못했어요. 인터넷 연결과 디스크 남은 공간을 확인하고 다시 시도해 주세요.")
    if not model_present(job.model, set(refresh_ai_status()["models"])):
        raise UserError("AI 모델을 내려받지 못했어요. 다시 시도해 주세요.")
    log("ai pull done:", job.model)


def clean_ai_text(text):
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    text = text.strip()
    m = re.match(r"^```[a-zA-Z]*\n(.*)\n```$", text, flags=re.S)
    if m:
        text = m.group(1).strip()
    return text


def ai_chat(job, prompt, max_tokens, live=True):
    buf = []

    def on_item(item):
        piece = (item.get("message") or {}).get("content") or ""
        if piece:
            buf.append(piece)
            if live:
                job.set(text="".join(buf))

    payload = {
        "model": job.model, "stream": True, "keep_alive": "10m",
        "messages": [{"role": "system", "content": AI_SYSTEM}, {"role": "user", "content": prompt}],
        "options": {"num_ctx": AI_NUM_CTX, "temperature": 0.2, "num_predict": max_tokens},
    }
    try:
        ollama_stream(job, "/api/chat", payload, on_item)
    except Cancelled:
        raise
    except Exception as e:
        log("ai chat failed:", traceback.format_exc())
        msg = str(e).lower()
        if "memory" in msg:
            raise UserError("AI를 돌리기에 컴퓨터 메모리가 모자라요. 다른 프로그램을 닫고 다시 해 보세요.")
        raise UserError("AI가 글을 만드는 중에 문제가 생겼어요. 다시 시도해 주세요. (자세한 내용: runtime 폴더의 log.txt)")
    text = clean_ai_text("".join(buf))
    if not text:
        raise UserError("AI가 빈 답을 돌려줬어요. 다시 시도해 주세요.")
    return text


def split_chunks(text, size):
    chunks, cur = [], ""
    for para in re.split(r"\n\s*\n", text):
        para = para.strip()
        if not para:
            continue
        while len(para) > size:
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(para[:size])
            para = para[size:]
        if cur and len(cur) + len(para) + 2 > size:
            chunks.append(cur)
            cur = para
        else:
            cur = (cur + "\n\n" + para) if cur else para
    if cur:
        chunks.append(cur)
    return chunks


def meeting_header(rec):
    lines = ["제목: " + (rec.get("title") or "(없음)")]
    if rec.get("date"):
        lines.append("날짜: " + rec["date"])
    people = (rec.get("people") or "").strip()
    lines.append("참석자: " + (people if people else "(적혀 있지 않음. 글에 나오는 이름으로 판단)"))
    return "\n".join(lines)


STAMP_RULE = (
    "받아쓴 글의 문단 앞에는 [12:40] 이나 [1:02:03] 같은 시각 표시가 있습니다. "
    "항목마다 줄 끝에 그 내용이 나온 부분의 시각 표시를 대괄호째 붙이세요. 예: - 출시 일정을 3분기로 미룸 [12:40]\n"
    "시각 표시는 글에 실제로 있는 것만 글에 적힌 모양 그대로 쓰고, 새로 만들거나 바꾸지 마세요. "
    "어느 부분인지 알 수 없으면 시각 표시 없이 쓰세요.\n"
)


SPK_RULE = (
    "문단 앞의 '참석자 1:' 같은 표시는 그 문단을 말한 사람입니다. 목소리로 자동으로 나눈 것이라 틀릴 수도 있습니다. "
    "누가 한 말인지 적을 때는 그 표시를 쓰되, 글 안에서 이름이 분명히 드러나면 이름을 쓰세요.\n"
)


def spk_rule(rec):
    return SPK_RULE if speaker_count(rec.get("segments")) else ""


def prompt_notes(rec, chunk, i, n):
    return (
        "아래는 녹음을 받아쓴 글의 일부(%d/%d)입니다.\n%s\n\n"
        "이 부분에서 다음을 빠짐없이 뽑아 짧은 메모로 적으세요.\n"
        "- 이야기한 주제와 핵심 내용\n- 결정된 것\n"
        "- 누가 무엇을 언제까지 하기로 했는지 (이름이 나오면 이름을 그대로)\n"
        "- 숫자, 날짜, 고유한 이름\n"
        "형식: 줄마다 '- '로 시작. 글에 없는 내용은 쓰지 마세요.\n%s%s\n"
        "[받아쓴 글]\n%s" % (i, n, meeting_header(rec), STAMP_RULE, spk_rule(rec), chunk)
    )


def prompt_shrink(notes):
    return (
        "아래 메모를 절반 길이로 줄이세요. 결정된 것, 담당자와 할 일, 기한, 숫자와 이름은 빠뜨리지 마세요.\n"
        "형식: 줄마다 '- '로 시작. 줄 끝의 [12:40] 같은 시각 표시는 그대로 남기고, "
        "두 줄을 합치면 앞 줄의 시각 표시를 쓰세요.\n\n[메모]\n" + notes
    )


def prompt_doc(kind, rec, source, label, style=""):
    head = "아래는 녹음을 %s입니다.\n%s\n\n" % (
        "받아쓴 글" if label == "받아쓴 글" else "받아쓴 글에서 차례대로 뽑은 메모", meeting_header(rec))
    if label == "받아쓴 글":
        head += spk_rule(rec)
    tail = "\n\n[%s]\n%s" % (label, source)
    stamps = STAMP_RULE.replace("받아쓴 글의 문단 앞에는", "%s에는" % ("받아쓴 글의 문단 앞" if label == "받아쓴 글"
                                                              else "메모의 줄 끝"))
    if kind == "summary":
        ask = (
            "이 내용을 읽지 않은 사람이 바로 이해하도록 요약하세요. 아래 형식을 그대로 지키세요.\n"
            "소제목은 '## '로 시작하는 짧은 말(15자 안쪽)로, 내용은 '- '로 시작하는 짧은 항목으로 씁니다.\n"
            + stamps + "\n"
            "## 한눈에 보기\n- (가장 중요한 내용 2~3개) [시각]\n\n"
            "## (이야기한 주제를 나타내는 짧은 소제목)\n- (그 주제의 핵심 내용) [시각]\n"
            "(주제마다 소제목을 하나씩. 짧은 녹음은 2~5개, 한 시간이 넘는 녹음은 8개까지)\n\n"
            "## 결정된 것\n- (결정 내용) [시각] (없으면 '- 없음')\n\n"
            "## 다음에 할 일\n- (누가 무엇을) (기한: 글에 나온 날짜나 때. 나오지 않았으면 미정) [시각] (없으면 '- 없음')"
        )
    elif kind == "minutes" and style:
        # 예전 회의록의 짜임새와 말투를 따라 쓴다 (1.4.0). 보기에는 뼈대만 들어 있다.
        ask = (
            "이 내용으로 회의록을 쓰세요.\n"
            "아래 [예전 회의록 보기]는 이 사람이 전에 쓴 다른 회의의 회의록에서 뼈대만 남긴 것입니다('…'는 줄인 자리). "
            "제목과 소제목, 항목의 순서, 번호와 기호를 쓰는 방식, 문장을 끝맺는 말투를 그 보기와 똑같이 따라 쓰세요.\n"
            "보기에 나오는 이름, 날짜, 숫자, 안건, 결정은 다른 회의의 것이니 절대 옮겨 쓰지 마세요. "
            "내용은 아래 [%s]에 있는 것만 쓰고, 보기에 있는 칸인데 글에 내용이 없으면 '확인 필요'라고 쓰세요. '…'는 쓰지 마세요.\n"
            "보기에 시각 표시가 없더라도 안건, 논의, 결정, 할 일의 항목 끝에는 시각 표시를 붙이세요.\n"
            % label + stamps + "\n[예전 회의록 보기]\n" + style + "\n[예전 회의록 보기 끝]"
        )
    elif kind == "minutes":
        ask = (
            "이 내용으로 회의록을 쓰세요. 아래 형식을 그대로 지키고, 글에 없는 항목은 '확인 필요'라고 쓰세요.\n"
            "안건, 논의 내용, 결정 사항, 할 일의 항목 끝에는 시각 표시를 붙이세요.\n"
            + stamps + "\n"
            "# 회의록\n- 회의명:\n- 일시:\n- 참석자:\n\n## 안건\n1. (안건) [시각]\n\n"
            "## 논의 내용\n- (안건별로 누가 어떤 의견을 냈는지) [시각]\n\n## 결정 사항\n- (결정) [시각]\n\n"
            "## 할 일\n- 담당자 / 할 일 / 기한 [시각]\n\n## 다음 일정과 기타\n-"
        )
    else:
        ask = (
            "이 내용에서 사람들이 하기로 한 일을 모두 찾아 담당자별로 나눠 주세요.\n"
            "줄마다 정확히 이 형식으로 한 가지씩 쓰세요:\n담당자 | 할 일 | 기한 | 근거\n"
            "- 담당자: 글에 나온 이름. 누가 할지 분명하지 않으면 '미정'\n"
            "- 할 일: 무엇을 하는지 한 문장으로\n- 기한: 글에 나온 날짜나 때. 없으면 '-'\n"
            "- 근거: 그렇게 판단한 말을 짧게\n"
            "표 머리글, 번호, 다른 설명은 쓰지 말고 위 형식의 줄만 쓰세요. 할 일이 하나도 없으면 '없음'이라고만 쓰세요."
        )
    return head + ask + tail


def script_hash(script, model):
    return hashlib.sha1((model + "\n" + script).encode("utf-8")).hexdigest()


def make_notes(job, rec, script):
    chunks = split_chunks(script, AI_CHUNK)
    n = len(chunks)
    job.set(status="notes", step=0, steps=n, text="")
    notes = []
    for i, chunk in enumerate(chunks, 1):
        job.set(step=i)
        part = ai_chat(job, prompt_notes(rec, chunk, i, n), max_tokens=700, live=False)
        notes.append("(%d/%d)\n%s" % (i, n, part))
        job.set(text="\n\n".join(notes))
    text = "\n\n".join(notes)
    rounds = 0
    while len(text) > AI_NOTES_MAX and rounds < 2:
        rounds += 1
        parts = split_chunks(text, AI_CHUNK)
        job.set(step=0, steps=len(parts))
        shrunk = []
        for i, part in enumerate(parts, 1):
            job.set(step=i)
            shrunk.append(ai_chat(job, prompt_shrink(part), max_tokens=900, live=False))
        text = "\n".join(shrunk)
        job.set(text=text)
    return text


def run_ai_job(job):
    try:
        rec = load_record(job.rid)
        script = (rec.get("script") or "").strip() or to_text(rec.get("segments") or []).strip()
        if len(script) < 20:
            raise UserError("정리할 글이 너무 짧아요.")
        if not start_ollama():
            raise UserError("이 PC 안의 AI가 꺼져 있어요. AI 프로그램(Ollama)이 설치돼 있는지 확인해 주세요.")
        if not model_present(job.model, set(refresh_ai_status()["models"])):
            ai_pull(job)
        source, label = script, "받아쓴 글"
        if len(script) > AI_DIRECT_MAX:
            h = script_hash(script, job.model)
            cached = rec.get("notes") or {}
            if cached.get("hash") == h and cached.get("text"):
                notes = cached["text"]
            else:
                notes = make_notes(job, rec, script)
                update_record(job.rid, lambda r: r.__setitem__("notes", {"hash": h, "text": notes}))
            source, label = notes, "메모"
        for kind in job.kinds:
            if job.cancel.is_set():
                raise Cancelled()
            job.set(status="writing", kind=kind, text="", step=0, steps=0)
            rec = load_record(job.rid)  # 제목이나 참석자를 그사이 고쳤을 수 있다
            style = style_skeleton(get_settings()["minutes_style"]) if kind == "minutes" else ""
            text = ai_chat(job, prompt_doc(kind, rec, source, label, style), max_tokens=1800)
            doc = {"text": text, "made": time.time(), "model": job.model}
            update_record(job.rid, lambda r, k=kind, d=doc: r.setdefault("docs", {}).__setitem__(k, d))
            with job.lock:
                job.done_kinds.append(kind)
        job.set(status="done", t_end=time.time())
        log("ai job done:", job.rid, ",".join(job.kinds), job.model, "in %.0fs" % (job.t_end - job.t_start))
    except Cancelled:
        job.set(status="cancelled", t_end=time.time())
        log("ai job cancelled:", job.rid)
    except UserError as e:
        job.set(status="error", error=str(e), t_end=time.time())
    except KeyError:
        job.set(status="error", error="기록을 찾지 못했어요.", t_end=time.time())
    except Exception:
        log("ai job failed:", traceback.format_exc())
        job.set(status="error", t_end=time.time(),
                error="AI가 글을 만드는 중에 문제가 생겼어요. 다시 시도해 주세요. (자세한 내용: runtime 폴더의 log.txt)")


AUTO_KINDS = {"summary": ["summary"], "all": list(DOC_KINDS)}


def auto_ai(job, rec):
    """'받아쓴 뒤 자동으로'를 골랐고 AI가 켜져 있으면, 손으로 누른 것과 같은 AI 일을 시작한다.
    AI를 쓸 수 없으면 조용히 넘어간다."""
    global _ai_job
    kinds = AUTO_KINDS.get(job.auto)
    if not kinds:
        return
    try:
        if len((rec.get("script") or "").strip()) < 20:
            return
        st = refresh_ai_status()
        if not st["running"]:
            log("auto ai skipped: ai not running")
            return
        model = ai_status_view()["chosen"]
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9._/:-]{0,120}$", model or ""):
            return
        with _state_lock:
            if _ai_job is not None and _ai_job.active:
                return
            ai = AiJob(rec["id"], kinds, model)
            _ai_job = ai
        update_settings({"ai_model": model})
        log("auto ai job start:", rec["id"], ",".join(kinds), model)
        threading.Thread(target=run_ai_job, args=(ai,), daemon=True).start()
        job.set(auto_started=True)
    except Exception:
        log("auto ai failed:", traceback.format_exc())


# ----------------------------------------------------------------------------
# 창이 닫히면 프로그램도 끝내기
# ----------------------------------------------------------------------------
_last_seen = time.time()
_bye_at = None


def touch():
    global _last_seen, _bye_at
    _last_seen = time.time()
    _bye_at = None


def monitor():
    while True:
        time.sleep(2)
        job = _current
        if job is not None and job.active:
            continue
        ai = _ai_job
        if ai is not None and ai.active:
            continue
        inst = _ai_install
        if inst is not None and inst.active:  # 창을 닫아도 설치는 끝까지 한다
            continue
        if (_spk_install is not None and _spk_install.active) or (_spk_job is not None and _spk_job.active):
            continue
        now = time.time()
        if _bye_at is not None and now - _bye_at > 6:
            log("window closed -> exit")
            os._exit(0)
        if now - _last_seen > 30 * 60:
            log("no window for 30 min -> exit")
            os._exit(0)


# ----------------------------------------------------------------------------
# 말한 사람 나누기 (1.4.0)
# 공개 도구 sherpa-onnx (Apache 2.0) 의 화자 분리를 쓴다. 이 부품은 자기 onnxruntime 을 함께 들고 있어서
# 받아쓰기 쪽 onnxruntime 과 한 프로세스에 같이 올리지 않고, 파이썬을 따로 띄워서 돌린다 (--diarize).
# 부품과 모델(약 55MB)은 화면의 단추를 눌렀을 때에만 내려받는다. 모델 파일은 SHA-256 을 확인한다.
# ----------------------------------------------------------------------------
SPK_PIP = "sherpa-onnx==2.0.4"
_SPK_BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
SPK_FILES = [
    # 말이 누구 것인지 가르는 모델 (pyannote segmentation 3.0 을 ONNX 로 바꾼 것, MIT)
    {"url": _SPK_BASE + "speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
     "sha256": "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488", "bytes": 6958444,
     "member": "sherpa-onnx-pyannote-segmentation-3-0/model.onnx", "out": "segmentation.onnx",
     "out_sha256": "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079", "out_bytes": 5992913},
    # 목소리의 특징을 뽑는 모델 (WeSpeaker ResNet34, VoxCeleb 로 학습, CC BY 4.0)
    {"url": _SPK_BASE + "speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx",
     "sha256": "ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b", "bytes": 26530589,
     "member": "", "out": "embedding.onnx",
     "out_sha256": "ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b", "out_bytes": 26530589},
]
SPK_THRESHOLD = 0.8     # 사람 수를 스스로 정할 때의 기준 (작을수록 사람을 더 많이 나눈다)
SPK_MAX = 8             # 사람 수를 직접 정할 때의 최대
SPK_LABEL = "참석자 %d"
SPK_MISSING = "말한 사람 나누기 부품이 아직 없어요. [말한 사람 나누기 준비하기]를 먼저 눌러 주세요."
FAKE_SPK = os.environ.get("SORIGUL_FAKE_SPEAKERS", "")   # 시험용: "" (없음), "ready", "fail", "install-fail"
_spk_avail = None
_spk_fake_ready = FAKE_SPK in ("ready", "fail")


def spk_dir():
    return model_root() / "speakers"


def spk_module_installed():
    global _spk_avail
    if _spk_avail is None:
        try:
            importlib.invalidate_caches()
            _spk_avail = importlib.util.find_spec("sherpa_onnx") is not None
        except Exception:
            log("speakers check failed:", traceback.format_exc())
            _spk_avail = False
        log("speakers module installed:", _spk_avail)
    return _spk_avail


def spk_models_ready():
    d = spk_dir()
    for f in SPK_FILES:
        p = d / f["out"]
        try:
            if p.stat().st_size != f["out_bytes"]:
                return False
        except OSError:
            return False
    return True


def speakers_ready():
    if FAKE:
        return _spk_fake_ready
    return spk_module_installed() and spk_models_ready()


def runtime_python():
    """창 없이 도는 pythonw 가 아니라, 출력을 읽을 수 있는 python 을 고른다."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and (exe.parent / "python.exe").exists():
        return str(exe.parent / "python.exe")
    return str(exe)


def _no_window():
    return {"creationflags": 0x08000000} if os.name == "nt" else {}


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for buf in iter(lambda: f.read(1 << 20), b""):
            h.update(buf)
    return h.hexdigest()


class SpkInstall:
    """status: installing (부품), downloading (모델), done, error, cancelled"""

    def __init__(self):
        self.id = uuid.uuid4().hex
        self.status = "installing"
        self.done = 0
        self.total = 0
        self.error = ""
        self.t_start = time.time()
        self.t_end = None
        self.cancel = threading.Event()
        self.lock = threading.Lock()
        self.proc = None

    def set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    @property
    def active(self):
        return self.status not in ("done", "error", "cancelled")

    def stop(self):
        self.cancel.set()
        proc = self.proc
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
            except OSError:
                pass

    def snapshot(self):
        with self.lock:
            return {"id": self.id, "status": self.status, "done": self.done, "total": self.total,
                    "error": self.error, "elapsed": round((self.t_end or time.time()) - self.t_start, 1)}


_spk_install = None


def spk_download(job, f, base_done):
    """모델 파일 하나를 받아 SHA-256 을 확인하고 제자리에 둔다."""
    d = spk_dir()
    d.mkdir(parents=True, exist_ok=True)
    out = d / f["out"]
    try:
        if out.stat().st_size == f["out_bytes"] and file_sha256(out) == f["out_sha256"]:
            job.set(done=base_done + f["bytes"])
            return
    except OSError:
        pass
    part = d / (f["out"] + ".part")
    req = urllib.request.Request(f["url"], headers={"User-Agent": "Sorigul/" + VERSION})
    h = hashlib.sha256()
    got = 0
    try:
        with urllib.request.urlopen(req, timeout=30) as resp, open(part, "wb") as w:
            while True:
                if job.cancel.is_set():
                    raise Cancelled()
                buf = resp.read(1024 * 256)
                if not buf:
                    break
                got += len(buf)
                if got > f["bytes"]:
                    raise RuntimeError("download is bigger than expected")
                w.write(buf)
                h.update(buf)
                job.set(done=base_done + got)
        if got != f["bytes"] or h.hexdigest() != f["sha256"]:
            raise RuntimeError("checksum mismatch: %d bytes %s" % (got, h.hexdigest()))
        if f["member"]:
            import tarfile
            tmp = d / (f["out"] + ".tmp")
            with tarfile.open(str(part), "r:bz2") as tar:
                src = tar.extractfile(tar.getmember(f["member"]))
                if src is None:
                    raise RuntimeError("member is not a file")
                with src, open(tmp, "wb") as w:
                    shutil.copyfileobj(src, w)
            if file_sha256(tmp) != f["out_sha256"]:
                raise RuntimeError("unpacked checksum mismatch")
            os.replace(str(tmp), str(out))
        else:
            os.replace(str(part), str(out))
    finally:
        for p in (part, d / (f["out"] + ".tmp")):
            try:
                p.unlink()
            except OSError:
                pass


def spk_install_run(job):
    global _spk_avail, _spk_fake_ready
    try:
        if FAKE:
            step = FAKE_INSTALL_STEP
            time.sleep(step)
            if job.cancel.is_set():
                raise Cancelled()
            total = sum(f["bytes"] for f in SPK_FILES)
            job.set(status="downloading", total=total, done=total // 3)
            time.sleep(step)
            if job.cancel.is_set():
                raise Cancelled()
            if FAKE_SPK == "install-fail":
                raise UserError("말한 사람 나누기 부품을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.")
            job.set(done=total)
            _spk_fake_ready = True
            job.set(status="done", t_end=time.time())
            return
        if not spk_module_installed():
            cmd = [runtime_python(), "-m", "pip", "install", "--no-warn-script-location",
                   "--disable-pip-version-check", SPK_PIP]
            log("speakers: pip install", SPK_PIP)
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **_no_window())
            job.proc = proc
            out, _ = proc.communicate()
            job.proc = None
            if job.cancel.is_set():
                raise Cancelled()
            if proc.returncode != 0:
                log("speakers: pip failed:", (out or b"").decode("utf-8", "replace")[-2000:])
                raise UserError("말한 사람 나누기 부품을 설치하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.")
            _spk_avail = None
            if not spk_module_installed():
                raise UserError("말한 사람 나누기 부품을 설치했지만 찾지 못했어요. 소리글을 껐다 켠 뒤 다시 눌러 주세요.")
        job.set(status="downloading", total=sum(f["bytes"] for f in SPK_FILES), done=0)
        base = 0
        for f in SPK_FILES:
            try:
                spk_download(job, f, base)
            except Cancelled:
                raise
            except Exception:
                log("speakers: model download failed:", f["url"], traceback.format_exc())
                raise UserError("말한 사람 나누기 모델을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.")
            base += f["bytes"]
        job.set(status="done", t_end=time.time())
        log("speakers: ready")
    except Cancelled:
        job.set(status="cancelled", t_end=time.time())
        log("speakers: install cancelled")
    except UserError as e:
        job.set(status="error", error=str(e), t_end=time.time())
    except Exception:
        log("speakers: install failed:", traceback.format_exc())
        job.set(status="error", t_end=time.time(),
                error="말한 사람 나누기를 준비하지 못했어요. 다시 눌러 주세요. (자세한 내용: runtime 폴더의 log.txt)")


def parse_speakers(value):
    """'' 또는 '0' = 끔, 'auto' = 사람 수를 스스로, '2'..'8' = 정한 수. 잘못된 값은 None."""
    v = (value or "").strip().lower()
    if v in ("", "0", "off"):
        return ""
    if v == "auto":
        return "auto"
    if v.isdigit() and 2 <= int(v) <= SPK_MAX:
        return str(int(v))
    return None


def diarize(audio, speakers, cancel, on_progress=None):
    """소리(16kHz, float32)를 받아 [(시작, 끝, 화자 번호)] 를 돌려준다. 파이썬을 따로 띄워서 돌린다."""
    n = -1 if speakers == "auto" else int(speakers)
    if FAKE:
        if FAKE_SPK == "fail":
            raise RuntimeError("fake diarization failure")
        dur = len(audio) / 16000.0
        k = 2 if n < 0 else n
        turns, t, i = [], 0.0, 0
        while t < dur:
            if cancel.is_set():
                raise Cancelled()
            turns.append((round(t, 2), round(min(dur, t + 4.0), 2), i % k))
            t += 4.0
            i += 1
        if on_progress:
            on_progress(0.5)
        time.sleep(FAKE_INSTALL_STEP)
        if cancel.is_set():
            raise Cancelled()
        if on_progress:
            on_progress(1.0)
        return turns
    import numpy as np
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    stem = WORK_DIR / ("spk-" + uuid.uuid4().hex)
    wav, out = Path(str(stem) + ".npy"), Path(str(stem) + ".json")
    proc = None
    try:
        np.save(str(wav), np.asarray(audio, dtype=np.float32))
        cmd = [runtime_python(), str(Path(__file__).resolve()), "--diarize", str(wav), str(out), str(n),
               str(spk_dir()), str(cpu_threads())]
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, **_no_window())
        err_tail = []

        def eat_err():
            for line in proc.stderr:
                err_tail.append(line)
                del err_tail[:-30]
        threading.Thread(target=eat_err, daemon=True).start()

        def watch():
            while proc.poll() is None:
                if cancel.is_set():
                    try:
                        proc.terminate()
                    except OSError:
                        pass
                    return
                time.sleep(0.3)
        threading.Thread(target=watch, daemon=True).start()
        for line in proc.stdout:
            parts = line.split()
            if len(parts) == 3 and parts[0] == b"P" and on_progress:
                try:
                    a, b = int(parts[1]), int(parts[2])
                    on_progress(a / b if b > 0 else 0.0)
                except ValueError:
                    pass
        code = proc.wait()
        if cancel.is_set():
            raise Cancelled()
        if code != 0:
            raise RuntimeError("diarize exit %s: %s" % (code, b"".join(err_tail).decode("utf-8", "replace")[-1500:]))
        data = json.loads(out.read_text(encoding="utf-8"))
        return [(float(a), float(b), int(c)) for a, b, c in data]
    finally:
        if proc is not None and proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass
        for p in (wav, out):
            try:
                p.unlink()
            except OSError:
                pass


def diarize_main(argv):
    """따로 띄운 파이썬이 하는 일: sorigul.py --diarize <소리.npy> <결과.json> <사람 수|-1> <모델 폴더> <스레드 수>"""
    i = argv.index("--diarize")
    wav, out, n, mdir, threads = argv[i + 1], argv[i + 2], int(argv[i + 3]), Path(argv[i + 4]), int(argv[i + 5])
    import numpy as np
    import sherpa_onnx
    audio = np.load(wav)
    cfg = sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=str(mdir / "segmentation.onnx")),
            num_threads=threads),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(mdir / "embedding.onnx"), num_threads=threads),
        clustering=sherpa_onnx.FastClusteringConfig(num_clusters=n, threshold=SPK_THRESHOLD),
        min_duration_on=0.3, min_duration_off=0.5)
    if not cfg.validate():
        sys.stderr.write("bad diarization config\n")
        return 2
    sd = sherpa_onnx.OfflineSpeakerDiarization(cfg)
    stdout = sys.stdout.buffer

    def progress(done, total):
        stdout.write(("P %d %d\n" % (done, total)).encode("ascii"))
        stdout.flush()
        return 0
    result = sd.process(audio, callback=progress).sort_by_start_time()
    turns = [[round(float(r.start), 2), round(float(r.end), 2), int(r.speaker)] for r in result]
    with open(out, "w", encoding="utf-8") as f:
        json.dump(turns, f)
    return 0


def assign_speakers(segments, turns, merge_small=True):
    """받아쓴 조각마다 가장 많이 겹치는 화자를 붙인다 (seg['spk'] = 1, 2, ...). 사람 수를 돌려준다.
    번호는 처음 말한 차례대로 다시 매긴다. merge_small: 아주 잠깐만 나온 화자는 앞사람에게 합친다."""
    turns = sorted(turns)
    segs = [s for s in segments if (s.get("text") or "").strip()]
    for s in segments:
        s.pop("spk", None)
    if not segs or not turns:
        return 0
    raw = []
    j = 0
    for s in segs:
        a, b = float(s["start"]), float(s["end"])
        while j < len(turns) and turns[j][1] <= a:
            j += 1
        best = {}
        k = j
        while k < len(turns) and turns[k][0] < b:
            ov = min(b, turns[k][1]) - max(a, turns[k][0])
            if ov > 0:
                best[turns[k][2]] = best.get(turns[k][2], 0.0) + ov
            k += 1
        if best:
            raw.append(max(best.items(), key=lambda kv: kv[1])[0])
            continue
        # 겹치는 구간이 없으면 2초 안에서 가장 가까운 구간의 화자, 그것도 없으면 앞 조각의 화자
        near, dist = None, 2.0
        for t in turns[max(0, j - 1):j + 1]:
            d = max(t[0] - b, a - t[1], 0.0)
            if d <= dist:
                near, dist = t[2], d
        raw.append(near if near is not None else (raw[-1] if raw else None))
    first = next((x for x in raw if x is not None), None)
    if first is None:
        return 0
    raw = [first if x is None else x for x in raw]
    if merge_small:
        total = {}
        for s, x in zip(segs, raw):
            total[x] = total.get(x, 0.0) + max(0.0, float(s["end"]) - float(s["start"]))
        speech = sum(total.values())
        small = {x for x, t in total.items() if t < max(3.0, speech * 0.005)}
        if small and len(small) < len(total):
            for i, x in enumerate(raw):
                if x in small:
                    prev = next((raw[m] for m in range(i - 1, -1, -1) if raw[m] not in small), None)
                    nxt = next((raw[m] for m in range(i + 1, len(raw)) if raw[m] not in small), None)
                    raw[i] = prev if prev is not None else nxt
    order = {}
    for s, x in zip(segs, raw):
        if x not in order:
            order[x] = len(order) + 1
        s["spk"] = order[x]
    return len(order)


def speaker_count(segments):
    return len({s.get("spk") for s in segments or [] if isinstance(s.get("spk"), int)})


def speaker_ids(segments):
    return sorted({s.get("spk") for s in segments or [] if isinstance(s.get("spk"), int)})


def speaker_names(rec):
    """화면에 보낼 이름 목록: [{"n": 1, "name": "참석자 1"}, ...]"""
    names = rec.get("spk_names") if isinstance(rec.get("spk_names"), dict) else {}
    return [{"n": n, "name": spk_name(n, names)} for n in speaker_ids(rec.get("segments"))]


SPK_NAME_BAD = re.compile(r"[:\[\]\r\n\t]")


def clean_spk_name(name):
    """참석자 이름: 1~20자, 줄바꿈·쌍점·대괄호는 못 쓴다 (스크립트의 '이름: ' 표시와 시각 표시를 깨뜨리므로)."""
    name = " ".join(str(name or "").split())
    if not name or len(name) > 20 or SPK_NAME_BAD.search(name):
        return None
    return name


def rename_speaker(rid, n, name):
    """말한 사람 n 의 이름을 바꾼다. 스크립트에서는 문단 앞의 '예전 이름: ' 만 바꾸고, 사용자가 고친 글은 건드리지 않는다."""
    def change(rec):
        ids = speaker_ids(rec.get("segments"))
        if n not in ids:
            raise UserError("그 참석자를 찾지 못했어요.")
        names = dict(rec.get("spk_names")) if isinstance(rec.get("spk_names"), dict) else {}
        for other in ids:
            if other != n and spk_name(other, names) == name:
                raise UserError("이미 다른 참석자가 쓰는 이름이에요.")
        old = spk_name(n, names)
        if name == SPK_LABEL % n:
            names.pop(str(n), None)
        else:
            names[str(n)] = name
        rec["spk_names"] = names
        if old != name:
            pat = re.compile(r"(?m)^(\s*(?:%s\s?)?)%s: " % (STAMP_RE.pattern, re.escape(old)))
            rec["script"] = pat.sub(lambda m: m.group(1) + name + ": ", rec.get("script") or "")
    return update_record(rid, change)


class SpkJob:
    """이미 받아쓴 기록에 말한 사람 나누기. status: decoding, speakers, done, error, cancelled"""

    def __init__(self, rid, speakers):
        self.id = uuid.uuid4().hex
        self.rid = rid
        self.speakers = speakers
        self.status = "decoding"
        self.progress = 0.0
        self.count = 0
        self.error = ""
        self.t_start = time.time()
        self.t_end = None
        self.cancel = threading.Event()
        self.lock = threading.Lock()

    def set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    @property
    def active(self):
        return self.status not in ("done", "error", "cancelled")

    def snapshot(self):
        with self.lock:
            return {"id": self.id, "rid": self.rid, "status": self.status, "progress": round(self.progress, 3),
                    "count": self.count, "error": self.error,
                    "elapsed": round((self.t_end or time.time()) - self.t_start, 1)}


_spk_job = None


def run_spk_job(job):
    try:
        try:
            rec = load_record(job.rid)
        except KeyError:
            raise UserError("기록을 찾지 못했어요.")
        p = audio_path(rec)
        if not (p and p.is_file()):
            raise UserError("보관한 녹음 파일이 없어서 말한 사람을 나눌 수 없어요.")
        if FAKE:
            import array
            audio = array.array("f", bytes(4 * int(16000 * max(1.0, float(rec.get("duration") or 1.0)))))
        else:
            try:
                audio = decode(p)
            except Exception:
                log("speakers: decode failed:", traceback.format_exc())
                raise UserError("보관한 녹음 파일에서 소리를 읽지 못했어요.")
        if job.cancel.is_set():
            raise Cancelled()
        job.set(status="speakers")
        turns = diarize(audio, job.speakers, job.cancel, lambda x: job.set(progress=max(job.progress, min(0.999, x))))
        del audio

        def change(rec):
            segs = rec.get("segments") or []
            n = assign_speakers(segs, turns, merge_small=job.speakers == "auto")
            if n:
                rec["segments"] = segs
                rec["spk_names"] = {}      # 번호가 새로 매겨지므로 예전에 바꾼 이름은 지운다
                rec["script"] = to_text(segs, timestamps=True)
            job.count = n
        try:
            update_record(job.rid, change)
        except KeyError:
            raise UserError("기록을 찾지 못했어요.")
        if not job.count:
            raise UserError("말한 사람을 찾지 못했어요. 말소리가 너무 짧거나 작을 수 있어요.")
        job.set(progress=1.0, status="done", t_end=time.time())
        log("speakers done:", job.rid, job.count, "in %.0fs" % (job.t_end - job.t_start))
    except Cancelled:
        job.set(status="cancelled", t_end=time.time())
    except UserError as e:
        job.set(status="error", error=str(e), t_end=time.time())
    except MemoryError:
        job.set(status="error", t_end=time.time(), error="컴퓨터 메모리가 모자라요. 다른 프로그램을 닫고 다시 해 보세요.")
    except Exception:
        log("speakers failed:", traceback.format_exc())
        job.set(status="error", t_end=time.time(),
                error="말한 사람을 나누는 중에 문제가 생겼어요. 다시 시도해 주세요. (자세한 내용: runtime 폴더의 log.txt)")


def speakers_view():
    inst, job = _spk_install, _spk_job
    return {"ready": speakers_ready(), "mb": round(sum(f["bytes"] for f in SPK_FILES) / 1e6 + 21),
            "install": inst.snapshot() if inst else None, "job": job.snapshot() if job else None}


# ----------------------------------------------------------------------------
# 웹 서버
# ----------------------------------------------------------------------------
def parse_range(header, size):
    """Range 머리글 하나를 읽는다. None = 전체 보내기, "bad" = 줄 수 없는 구간(416), (시작, 끝) = 일부."""
    if not header:
        return None
    m = re.match(r"^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$", header)
    if not m:
        return None  # 여러 구간이나 모르는 모양은 무시하고 전체를 보낸다
    a, b = m.group(1), m.group(2)
    if a == "" and b == "":
        return None
    if a == "":
        n = int(b)
        if n <= 0 or size <= 0:
            return "bad"
        return (max(0, size - n), size - 1)
    start = int(a)
    if start >= size:
        return "bad"
    end = size - 1 if b == "" else min(int(b), size - 1)
    if end < start:
        return None if b != "" and int(b) < start else "bad"
    return (start, end)


class Handler(BaseHTTPRequestHandler):
    server_version = "Sorigul/" + VERSION

    def log_message(self, fmt, *args):
        pass

    # --- 도우미 ---
    def _port(self):
        return self.server.server_address[1]

    def _allowed(self, post=False):
        port = self._port()
        if self.headers.get("Host", "") not in ("127.0.0.1:%d" % port, "localhost:%d" % port):
            return False
        origin = self.headers.get("Origin")
        if origin is not None and origin not in ("http://127.0.0.1:%d" % port, "http://localhost:%d" % port):
            return False
        return True

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _query(self):
        u = urllib.parse.urlsplit(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        return u.path, q

    def _drain(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        while n > 0:
            chunk = self.rfile.read(min(n, 1 << 20))
            if not chunk:
                break
            n -= len(chunk)

    # --- GET ---
    def do_GET(self):
        global _current
        try:
            if not self._allowed():
                return self._send(403, {"error": "forbidden"})
            path, q = self._query()
            if path in ("/", "/index.html"):
                touch()
                html = (APP_DIR / "index.html").read_bytes()
                return self._send(200, html, "text/html; charset=utf-8")
            if path == "/icon.ico":
                p = APP_DIR / "icon.ico"
                if p.exists():
                    return self._send(200, p.read_bytes(), "image/x-icon")
                return self._send(404, {"error": "not found"})
            if path == "/api/ping":
                touch()
                return self._send(200, {"app": APP_ID, "version": VERSION})
            if path == "/api/state":
                touch()
                try:
                    since = max(0, int(q.get("since", "0")))
                except ValueError:
                    since = 0
                job = _current
                return self._send(200, {
                    "app": APP_ID, "version": VERSION,
                    "job": job.snapshot(since) if job else None,
                    "models": {k: model_ready(k) for k in MODELS},
                    "model_mb": {k: round(v["approx_bytes"] / 1e6) for k, v in MODELS.items()},
                    "ai": ai_status_view() if q.get("ai") == "1" else None,
                    "ai_job": _ai_job.snapshot() if _ai_job else None,
                    "engines": engines_view(),
                    "speakers": speakers_view(),
                })
            if path == "/api/records":
                touch()
                return self._send(200, {"records": list_records()})
            if path == "/api/record/audio":
                touch()
                return self._audio(q)
            if path == "/api/folders":
                touch()
                return self._send(200, {"folders": load_folders()})
            if path == "/api/vocab":
                touch()
                return self._send(200, {"words": load_vocab(), "max": MAX_WORDS})
            if path == "/api/settings":
                touch()
                return self._send(200, get_settings())
            if path in ("/api/record", "/api/record/text", "/api/record/srt"):
                touch()
                try:
                    rec = load_record(q.get("id", ""))
                except KeyError:
                    return self._send(404, {"error": "기록을 찾지 못했어요."})
                if path == "/api/record":
                    return self._send(200, record_view(rec))
                if path == "/api/record/srt":
                    return self._send(200, to_srt(rec["segments"], rec.get("spk_names")), "text/plain; charset=utf-8")
                return self._send(200, to_text(rec["segments"], timestamps=q.get("ts") == "1",
                                               names=rec.get("spk_names")), "text/plain; charset=utf-8")
            return self._send(404, {"error": "not found"})
        except (BrokenPipeError, ConnectionError):
            pass
        except Exception:
            log("GET failed:", traceback.format_exc())
            try:
                self._send(500, {"error": "server error"})
            except Exception:
                pass

    # --- POST ---
    do_HEAD = do_GET

    def do_POST(self):
        global _current, _bye_at, _ai_job, _ai_install, _spk_install, _spk_job
        try:
            if not self._allowed(post=True):
                self._drain()
                return self._send(403, {"error": "forbidden"})
            path, q = self._query()
            if path == "/api/bye":
                self._drain()
                _bye_at = time.time()
                return self._send(200, {"ok": True})
            touch()
            if path == "/api/start":
                return self._start(q)
            if path == "/api/record/save":
                return self._save_record(q)
            if path in ("/api/folders", "/api/folders/rename", "/api/vocab", "/api/settings"):
                return self._meta_post(path)
            self._drain()
            if path == "/api/record/delete":
                return self._delete_record(q)
            if path == "/api/ai/start":
                return self._ai_start(q)
            if path == "/api/ai/cancel":
                ai = _ai_job
                if ai is not None and ai.active:
                    ai.stop()
                return self._send(200, {"ok": True})
            if path == "/api/ai/reset":
                self._ai_reset()
                return self._send(200, {"ok": True})
            if path == "/api/ai/launch":
                threading.Thread(target=start_ollama, daemon=True).start()
                return self._send(200, {"ok": True})
            if path == "/api/ai/install":
                return self._ai_install()
            if path == "/api/ai/install/cancel":
                inst = _ai_install
                if inst is not None and inst.active:
                    inst.stop()
                return self._send(200, {"ok": True})
            if path == "/api/ai/install/reset":
                with _state_lock:
                    if _ai_install is not None and not _ai_install.active:
                        _ai_install = None
                return self._send(200, {"ok": True})
            if path == "/api/speakers/install":
                with _state_lock:
                    if _spk_install is not None and _spk_install.active:
                        return self._send(409, {"error": "이미 말한 사람 나누기를 준비하는 중이에요."})
                    inst = SpkInstall()
                    _spk_install = inst
                threading.Thread(target=spk_install_run, args=(inst,), daemon=True).start()
                return self._send(200, {"ok": True, "id": inst.id})
            if path == "/api/speakers/install/cancel":
                inst = _spk_install
                if inst is not None and inst.active:
                    inst.stop()
                return self._send(200, {"ok": True})
            if path == "/api/speakers/install/reset":
                with _state_lock:
                    if _spk_install is not None and not _spk_install.active:
                        _spk_install = None
                return self._send(200, {"ok": True})
            if path == "/api/record/speakers":
                return self._spk_start(q)
            if path == "/api/record/speaker-name":
                name = clean_spk_name(q.get("name", ""))
                if name is None:
                    return self._send(400, {"error": "이름은 1~20자로 적어 주세요. 쌍점(:)과 대괄호는 쓸 수 없어요."})
                try:
                    n = int(q.get("n", ""))
                except ValueError:
                    return self._send(400, {"error": "그 참석자를 찾지 못했어요."})
                try:
                    rec = rename_speaker(q.get("id", ""), n, name)
                except KeyError:
                    return self._send(404, {"error": "기록을 찾지 못했어요."})
                except UserError as e:
                    return self._send(400, {"error": str(e)})
                return self._send(200, record_view(rec))
            if path == "/api/speakers/cancel":
                sj = _spk_job
                if sj is not None and sj.active:
                    sj.cancel.set()
                return self._send(200, {"ok": True})
            if path == "/api/speakers/reset":
                with _state_lock:
                    if _spk_job is not None and not _spk_job.active:
                        _spk_job = None
                return self._send(200, {"ok": True})
            if path == "/api/ai/open-download":
                try:
                    webbrowser.open(OLLAMA_PAGE)
                except Exception:
                    log("open download page failed:", traceback.format_exc())
                return self._send(200, {"ok": True, "url": OLLAMA_PAGE})
            if path == "/api/cancel":
                job = _current
                if job is not None and job.active:
                    job.cancel.set()
                return self._send(200, {"ok": True})
            if path == "/api/reset":
                with _state_lock:
                    if _current is not None and not _current.active:
                        _current = None
                return self._send(200, {"ok": True})
            if path == "/api/open-results":
                RESULT_DIR.mkdir(parents=True, exist_ok=True)
                if hasattr(os, "startfile"):
                    os.startfile(str(RESULT_DIR))  # noqa: 윈도우 전용
                return self._send(200, {"ok": True})
            return self._send(404, {"error": "not found"})
        except (BrokenPipeError, ConnectionError):
            pass
        except Exception:
            log("POST failed:", traceback.format_exc())
            try:
                self._send(500, {"error": "server error"})
            except Exception:
                pass

    def _read_json(self, limit, error):
        """JSON 몸통을 읽는다. 크기나 모양이 이상하면 400을 보내고 None."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > limit:
            self._drain()
            self._send(400, {"error": error})
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("not an object")
        except Exception:
            self._send(400, {"error": error})
            return None
        return data

    def _meta_post(self, path):
        if path == "/api/settings":
            data = self._read_json(64 * 1024, "설정이 올바르지 않아요.")
            if data is None:
                return None
            change = {}
            if "theme" in data:
                if data["theme"] not in THEMES:
                    return self._send(400, {"error": "설정이 올바르지 않아요."})
                change["theme"] = data["theme"]
            if "keep_audio" in data:
                if not isinstance(data["keep_audio"], bool):
                    return self._send(400, {"error": "설정이 올바르지 않아요."})
                change["keep_audio"] = data["keep_audio"]
            if "minutes_style" in data:
                style = data["minutes_style"]
                if not isinstance(style, str):
                    return self._send(400, {"error": "설정이 올바르지 않아요."})
                style = style.replace("\r\n", "\n").replace("\r", "\n").strip()
                if len(style) > MINUTES_STYLE_MAX:
                    return self._send(400, {"error": "예전 회의록은 %d자까지 넣을 수 있어요. 한 번 쓴 회의록 하나만 넣어 주세요." % MINUTES_STYLE_MAX})
                change["minutes_style"] = style
            if change:
                update_settings(change)
            return self._send(200, get_settings())
        if path == "/api/vocab":
            data = self._read_json(64 * 1024, "단어 목록이 올바르지 않아요.")
            if data is None:
                return None
            try:
                words = save_vocab(data.get("words"))
            except UserError as e:
                return self._send(400, {"error": str(e)})
            return self._send(200, {"words": words, "max": MAX_WORDS})
        data = self._read_json(64 * 1024, "폴더 목록이 올바르지 않아요.")
        if data is None:
            return None
        try:
            if path == "/api/folders/rename":
                names = rename_folder(data.get("from"), data.get("to"))
            else:
                names = save_folders(data.get("folders"))
        except UserError as e:
            return self._send(400, {"error": str(e)})
        return self._send(200, {"folders": names})

    def _audio(self, q):
        """다시 듣기용 녹음 파일. Range(한 구간)를 지원하고, 파일을 조금씩 읽어 보낸다."""
        try:
            rec = load_record(q.get("id", ""))
        except KeyError:
            return self._send(404, {"error": "기록을 찾지 못했어요."})
        p = audio_path(rec)
        if p is None or not p.is_file():
            return self._send(404, {"error": "다시 들을 녹음 파일이 없어요."})
        ctype = AUDIO_TYPES.get(p.suffix[1:].lower(), "application/octet-stream")
        try:
            f = open(p, "rb")
        except OSError:
            return self._send(404, {"error": "다시 들을 녹음 파일이 없어요."})
        with f:
            size = os.fstat(f.fileno()).st_size
            rng = parse_range(self.headers.get("Range"), size)
            if rng == "bad":
                return self._send(416, {"error": "range not satisfiable"},
                                  extra={"Content-Range": "bytes */%d" % size, "Accept-Ranges": "bytes"})
            if rng is None:
                start, end, code = 0, size - 1, 200
            else:
                (start, end), code = rng, 206
            length = max(0, end - start + 1)
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            if code == 206:
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command == "HEAD":
                return None
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(remaining, 256 * 1024))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)
        return None

    def _save_record(self, q):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 20 * 1024 * 1024:
            self._drain()
            return self._send(400, {"error": "저장할 내용이 올바르지 않아요."})
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("not an object")
        except Exception:
            return self._send(400, {"error": "저장할 내용이 올바르지 않아요."})
        if "memo" in data and isinstance(data["memo"], str) and len(data["memo"]) > 20000:
            return self._send(400, {"error": "메모가 너무 길어요. 20000자까지 쓸 수 있어요."})
        if "folder" in data and not isinstance(data["folder"], str):
            return self._send(400, {"error": "그런 폴더가 없어요."})
        ai = _ai_job
        writing = set(ai.kinds) if (ai is not None and ai.active and ai.rid == q.get("id")) else set()

        def change(rec):
            if isinstance(data.get("folder"), str):
                folder = data["folder"].strip()
                if folder and folder not in load_folders():
                    raise UserError("그런 폴더가 없어요.")
                rec["folder"] = folder
            if isinstance(data.get("star"), bool):
                rec["star"] = data["star"]
            if isinstance(data.get("memo"), str):
                rec["memo"] = data["memo"]
            for key, limit in (("title", 200), ("people", 500), ("date", 40)):
                if isinstance(data.get(key), str):
                    rec[key] = data[key].strip()[:limit]
            if isinstance(data.get("script"), str):
                rec["script"] = data["script"]
            docs = data.get("docs")
            if isinstance(docs, dict):
                for kind in DOC_KINDS:
                    if isinstance(docs.get(kind), str) and kind not in writing:
                        doc = dict((rec.setdefault("docs", {}).get(kind) or {}))
                        doc["text"] = docs[kind]
                        doc["edited"] = time.time()
                        rec["docs"][kind] = doc
        try:
            with _meta_lock:  # 폴더 목록이 그사이 바뀌지 않게
                rec = update_record(q.get("id", ""), change)
        except KeyError:
            return self._send(404, {"error": "기록을 찾지 못했어요."})
        except UserError as e:
            return self._send(400, {"error": str(e)})
        return self._send(200, {"ok": True, "brief": record_brief(rec)})

    def _delete_record(self, q):
        ai = _ai_job
        if ai is not None and ai.active and ai.rid == q.get("id"):
            return self._send(409, {"error": "이 기록으로 AI가 글을 만드는 중이에요. 끝난 뒤에 지워 주세요."})
        try:
            p = rec_path(q.get("id", ""))
        except KeyError:
            return self._send(404, {"error": "기록을 찾지 못했어요."})
        with _rec_lock:
            try:
                delete_audio(load_record(p.stem))
            except KeyError:
                pass
            except Exception:
                log("record read before delete failed:", traceback.format_exc())
            try:
                os.remove(p)
            except FileNotFoundError:
                pass
        log("record deleted:", p.name)
        return self._send(200, {"ok": True})

    def _ai_install(self):
        global _ai_install
        with _state_lock:
            if _ai_install is not None and _ai_install.active:
                return self._send(409, {"error": "이미 AI 프로그램을 설치하는 중이에요."})
            st = refresh_ai_status()
            job = AiInstall(default_ai_model(set(st["models"])))
            _ai_install = job
        log("install start, model", job.model)
        threading.Thread(target=ai_install_run, args=(job,), daemon=True).start()
        return self._send(200, {"ok": True, "id": job.id})

    def _spk_start(self, q):
        global _spk_job
        rid = q.get("id", "")
        try:
            rec = load_record(rid)
        except KeyError:
            return self._send(404, {"error": "기록을 찾지 못했어요."})
        speakers = parse_speakers(q.get("n", "auto"))
        if not speakers:
            return self._send(400, {"error": "설정이 올바르지 않아요."})
        if not speakers_ready():
            return self._send(400, {"error": SPK_MISSING})
        p = audio_path(rec)
        if not (p and p.is_file()):
            return self._send(400, {"error": "보관한 녹음 파일이 없어서 말한 사람을 나눌 수 없어요."})
        if not rec.get("segments"):
            return self._send(400, {"error": "이 기록에는 받아쓴 시각이 없어서 말한 사람을 나눌 수 없어요."})
        with _state_lock:
            if _current is not None and _current.active:
                return self._send(409, {"error": "지금 녹음을 받아쓰는 중이에요. 끝난 뒤에 다시 눌러 주세요."})
            if _ai_job is not None and _ai_job.active:
                return self._send(409, {"error": "AI가 글을 만드는 중이에요. 끝난 뒤에 다시 눌러 주세요."})
            if _spk_job is not None and _spk_job.active:
                return self._send(409, {"error": "이미 말한 사람을 나누는 중이에요."})
            job = SpkJob(rid, speakers)
            _spk_job = job
        log("speakers start:", rid, speakers)
        threading.Thread(target=run_spk_job, args=(job,), daemon=True).start()
        return self._send(200, {"ok": True, "id": job.id})

    def _ai_reset(self):
        global _ai_job
        with _state_lock:
            if _ai_job is not None and not _ai_job.active:
                _ai_job = None

    def _ai_start(self, q):
        global _ai_job
        kinds = [k for k in (q.get("kinds") or "").split(",") if k in DOC_KINDS]
        kinds = [k for k in DOC_KINDS if k in kinds]
        if not kinds:
            return self._send(400, {"error": "무엇을 만들지 알 수 없어요."})
        rid = q.get("id", "")
        try:
            load_record(rid)
        except KeyError:
            return self._send(404, {"error": "기록을 찾지 못했어요."})
        model = (q.get("model") or "").strip()
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9._/:-]{0,120}$", model):
            return self._send(400, {"error": "AI 모델 이름이 올바르지 않아요."})
        with _state_lock:
            if _current is not None and _current.active:
                return self._send(409, {"error": "지금 녹음을 받아쓰는 중이에요. 끝난 뒤에 다시 눌러 주세요."})
            if _ai_job is not None and _ai_job.active:
                return self._send(409, {"error": "AI가 이미 다른 글을 만드는 중이에요."})
            if _spk_job is not None and _spk_job.active:
                return self._send(409, {"error": "말한 사람을 나누는 중이에요. 끝난 뒤에 다시 눌러 주세요."})
            job = AiJob(rid, kinds, model)
            _ai_job = job
        update_settings({"ai_model": model})
        log("ai job start:", rid, ",".join(kinds), model)
        threading.Thread(target=run_ai_job, args=(job,), daemon=True).start()
        return self._send(200, {"ok": True, "id": job.id})

    def _start(self, q):
        global _current
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return self._send(400, {"error": "빈 파일이에요."})
        if length > MAX_UPLOAD:
            self._drain()
            return self._send(413, {"error": "파일이 너무 커요 (8GB까지)."})
        lang = q.get("lang", "ko")
        quality = q.get("quality", "accurate")
        if lang not in LANGS or quality not in MODELS:
            self._drain()
            return self._send(400, {"error": "설정이 올바르지 않아요."})
        name = (q.get("name") or "녹음")[:200]
        folder = (q.get("folder") or "").strip()
        vocab = q.get("vocab", "0")
        auto = q.get("auto", "none")
        memo = q.get("memo") or ""
        speakers = parse_speakers(q.get("speakers", ""))
        if vocab not in ("0", "1") or auto not in ("none", "summary", "all") or speakers is None:
            self._drain()
            return self._send(400, {"error": "설정이 올바르지 않아요."})
        if speakers and not speakers_ready():
            self._drain()
            return self._send(400, {"error": SPK_MISSING})
        if len(memo) > 5000:
            self._drain()
            return self._send(400, {"error": "메모가 너무 길어요. 5000자까지 쓸 수 있어요."})
        if folder and folder not in load_folders():
            self._drain()
            return self._send(400, {"error": "그런 폴더가 없어요."})
        if MODELS[quality]["engine"] == "cohere":
            if not cohere_installed():
                self._drain()
                return self._send(400, {"error": COHERE_MISSING})
            vocab = "0"  # 이 엔진은 단어장을 쓰지 못한다
        hotwords = " ".join(load_vocab()) if vocab == "1" else ""
        with _state_lock:
            if _current is not None and _current.active:
                busy = True
            elif _ai_job is not None and _ai_job.active:
                busy = True
            elif _spk_job is not None and _spk_job.active:
                busy = True
            else:
                busy = False
                ext = re.sub(r"[^A-Za-z0-9]", "", Path(name).suffix)[:8]
                WORK_DIR.mkdir(parents=True, exist_ok=True)
                tmp = WORK_DIR / (uuid.uuid4().hex + ("." + ext if ext else ""))
                job = Job(name, tmp, lang, quality, folder=folder, memo=memo, vocab=vocab == "1",
                          auto=auto, hotwords=hotwords, speakers=speakers)
                _current = job
        if busy:
            self._drain()
            if _ai_job is not None and _ai_job.active:
                return self._send(409, {"error": "AI가 글을 만드는 중이에요. 끝난 뒤에 받아쓰기를 시작해 주세요."})
            if _spk_job is not None and _spk_job.active:
                return self._send(409, {"error": "말한 사람을 나누는 중이에요. 끝난 뒤에 받아쓰기를 시작해 주세요."})
            return self._send(409, {"error": "지금 다른 파일을 받아쓰는 중이에요."})
        try:
            remaining = length
            with open(tmp, "wb") as f:
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, 1 << 20))
                    if not chunk:
                        raise ConnectionError("upload interrupted")
                    f.write(chunk)
                    remaining -= len(chunk)
        except Exception:
            log("upload failed:", traceback.format_exc())
            job.set(status="error", error="파일을 여는 중에 문제가 생겼어요. 다시 시도해 주세요.")
            try:
                os.remove(tmp)
            except OSError:
                pass
            return self._send(500, {"error": job.error})
        log("job start:", name, "%d bytes" % length, lang, quality, "auto=" + auto,
            "vocab=%d" % len(hotwords.split()) if hotwords else "")
        threading.Thread(target=run_job, args=(job,), daemon=True).start()
        return self._send(200, {"ok": True, "id": job.id})


# ----------------------------------------------------------------------------
# 시작
# ----------------------------------------------------------------------------
class Server(ThreadingHTTPServer):
    # 윈도우에서는 주소 재사용을 켜면 같은 포트에 두 번 열려 버리므로 끈다
    allow_reuse_address = os.name != "nt"
    daemon_threads = True


def find_edge():
    for env in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
        base = os.environ.get(env)
        if base:
            p = Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe"
            if p.exists():
                return str(p)
    return None


def open_window(url):
    if os.name == "nt":
        edge = find_edge()
        if edge:
            try:
                subprocess.Popen([edge, "--app=" + url, "--window-size=1040,880"])
                return
            except Exception:
                log("edge launch failed:", traceback.format_exc())
    try:
        webbrowser.open(url)
    except Exception:
        log("browser open failed:", traceback.format_exc())


def already_running(port):
    try:
        req = urllib.request.Request("http://127.0.0.1:%d/api/ping" % port)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=1.5) as r:
            return json.loads(r.read().decode("utf-8")).get("app") == APP_ID
    except Exception:
        return False


def clean_work_dir():
    try:
        WORK_DIR.mkdir(parents=True, exist_ok=True)
        for p in WORK_DIR.iterdir():
            if p.is_file():
                try:
                    p.unlink()
                except OSError:
                    pass
    except Exception:
        pass


def selfcheck():
    import av
    import ctranslate2
    import faster_whisper
    import onnxruntime
    print("faster-whisper", faster_whisper.__version__)
    print("ctranslate2", ctranslate2.__version__)
    print("av", av.__version__)
    print("onnxruntime", onnxruntime.__version__)
    print("OK")


def main(argv):
    if "--diarize" in argv:
        try:
            return diarize_main(argv)
        except Exception:
            sys.stderr.write(traceback.format_exc())
            return 1
    if "--selfcheck-cohere" in argv:
        try:
            return selfcheck_cohere()
        except Exception:
            log("selfcheck-cohere failed:", traceback.format_exc())
            print("TRANSCRIBE NO")
            print("WORD_TIMING NO")
            return 1
    if "--selfcheck" in argv:
        selfcheck()
        return 0
    setup_streams()
    no_browser = "--no-browser" in argv
    port = DEFAULT_PORT
    if "--port" in argv:
        port = int(argv[argv.index("--port") + 1])

    server = None
    for p in range(port, port + 20):
        if already_running(p):
            # 이미 켜져 있으면 그 창을 다시 띄우고 끝낸다
            if not no_browser:
                open_window("http://127.0.0.1:%d/" % p)
            return 0
        try:
            server = Server(("127.0.0.1", p), Handler)
            port = p
            break
        except OSError:
            continue
    if server is None:
        log("no free port")
        return 1
    server.daemon_threads = True

    global _ram_gb
    _ram_gb = total_ram_gb()
    log("start", VERSION, "port", port, "fake" if FAKE else "", "ram", _ram_gb)
    clean_work_dir()
    threading.Thread(target=monitor, daemon=True).start()
    threading.Thread(target=ai_status_loop, daemon=True).start()

    def warm():
        try:
            if not FAKE:
                import faster_whisper  # noqa: 첫 받아쓰기가 빨리 시작되도록 미리 불러 둔다
            model_root()
        except Exception:
            log("warm-up failed:", traceback.format_exc())
    threading.Thread(target=warm, daemon=True).start()

    if not no_browser:
        open_window("http://127.0.0.1:%d/" % port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
