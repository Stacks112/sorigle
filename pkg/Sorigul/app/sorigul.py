# -*- coding: utf-8 -*-
"""소리글 - 녹음 파일을 글로 받아쓰고, 요약·회의록·담당자별 할 일까지 만드는 프로그램.

내 컴퓨터 안에서만 돌아가는 작은 웹 서버를 띄우고, 브라우저 창을 화면으로 씁니다.
음성 인식은 공개 모델(Whisper)을 faster-whisper 로 돌립니다.
요약·회의록·할 일은 이 컴퓨터에 설치한 무료 AI 프로그램(Ollama)에게 시킵니다.
녹음 파일과 글은 밖으로 나가지 않습니다.
"""
import hashlib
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
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_NAME = "소리글"
APP_ID = "sorigul"
VERSION = "1.2.0"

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

MODELS = {
    "accurate": {"name": "large-v3-turbo", "repo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
                 "approx_bytes": 1_620_000_000},
    "fast": {"name": "small", "repo": "Systran/faster-whisper-small",
             "approx_bytes": 485_000_000},
}
MODEL_FILES = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]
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
    """짧은 조각들을 문단으로 묶는다. 말이 2초 이상 끊기거나 문단이 길어지면 새 문단."""
    paras = []
    cur = None
    for s in segments:
        text = (s.get("text") or "").strip()
        if not text:
            continue
        if cur is None:
            cur = {"start": s["start"], "end": s["end"], "texts": [text]}
            continue
        length = sum(len(t) for t in cur["texts"])
        last = cur["texts"][-1]
        ends_sentence = last[-1] in ".?!。？！…"
        if (s["start"] - cur["end"] >= gap) or (length >= soft_len and ends_sentence) or length >= hard_len:
            paras.append(cur)
            cur = {"start": s["start"], "end": s["end"], "texts": [text]}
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


def to_text(segments, timestamps=False):
    out = []
    for p in build_paragraphs(segments):
        body = " ".join(p["texts"])
        out.append(("[%s] %s" % (fmt_stamp(p["start"]), body)) if timestamps else body)
    return "\n\n".join(out) + ("\n" if out else "")


def to_srt(segments):
    out = []
    n = 0
    for s in segments:
        text = (s.get("text") or "").strip()
        if not text:
            continue
        n += 1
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


class DownloadThread(threading.Thread):
    def __init__(self, key):
        super().__init__(daemon=True)
        self.key = key
        self.total = MODELS[key]["approx_bytes"]
        self.error = None

    def run(self):
        key = self.key
        d = model_dir(key)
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
            repo = MODELS[key]["repo"]
            try:
                info = huggingface_hub.HfApi().model_info(repo, files_metadata=True, timeout=15)
                size = 0
                for sib in info.siblings or []:
                    if any(fnmatch.fnmatch(sib.rfilename, pat) for pat in MODEL_FILES):
                        size += int(getattr(sib, "size", 0) or 0)
                if size > 0:
                    self.total = size
            except Exception as e:
                log("model size lookup failed:", repr(e))
            log("download start:", repo, "->", d)
            huggingface_hub.snapshot_download(repo, local_dir=str(d), allow_patterns=MODEL_FILES)
            if not (d / "model.bin").exists():
                raise RuntimeError("model.bin 이 내려받아지지 않았습니다")
            (d / ".complete").write_text("ok", encoding="ascii")
            log("download done:", repo)
        except Exception as e:
            log("download failed:", traceback.format_exc())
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
            raise UserError("음성 인식 모델을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.")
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
# 받아쓰기 작업
# ----------------------------------------------------------------------------
class Job:
    def __init__(self, filename, path, lang, quality, folder="", memo="", vocab=False, auto="none",
                 hotwords=""):
        self.id = uuid.uuid4().hex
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
        self.status = "preparing"  # preparing, downloading, loading, decoding, transcribing, done, error, cancelled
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

        opts = dict(language=None if job.lang == "auto" else job.lang, beam_size=5,
                    condition_on_previous_text=False)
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

        RESULT_DIR.mkdir(parents=True, exist_ok=True)
        out = unique_path(RESULT_DIR, safe_stem(job.filename) + "_받아쓰기", ".txt")
        out.write_text(to_text(job.segments), encoding="utf-8-sig")
        rec = new_record(job)
        auto_ai(job, rec)  # '받아쓴 뒤 자동으로' - 끝났다고 알리기 전에 AI 일을 걸어 둔다
        job.set(progress=1.0, status="done", t_end=time.time(), result_file=out.name, record_id=rec["id"])
        log("job done:", job.filename, "%.0fs audio" % duration, "in %.0fs" % (job.t_end - job.t_start))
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
    v["folder"] = rec["folder"]
    v["star"] = rec["star"]
    v["memo"] = rec["memo"]
    p = audio_path(rec)
    v["has_audio"] = bool(p and p.is_file())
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


def get_settings():
    """화면 설정. 저장된 값이 없거나 이상하면 기본값."""
    d = load_settings()
    theme = d.get("theme") if d.get("theme") in THEMES else "dark"
    keep = d.get("keep_audio") if isinstance(d.get("keep_audio"), bool) else True
    return {"theme": theme, "keep_audio": keep}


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
            "choices": choices, "chosen": chosen, "ram_gb": _ram_gb, "known": st["checked"] > 0}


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


def prompt_notes(rec, chunk, i, n):
    return (
        "아래는 녹음을 받아쓴 글의 일부(%d/%d)입니다.\n%s\n\n"
        "이 부분에서 다음을 빠짐없이 뽑아 짧은 메모로 적으세요.\n"
        "- 이야기한 주제와 핵심 내용\n- 결정된 것\n"
        "- 누가 무엇을 언제까지 하기로 했는지 (이름이 나오면 이름을 그대로)\n"
        "- 숫자, 날짜, 고유한 이름\n"
        "형식: 줄마다 '- '로 시작. 글에 없는 내용은 쓰지 마세요.\n%s\n"
        "[받아쓴 글]\n%s" % (i, n, meeting_header(rec), STAMP_RULE, chunk)
    )


def prompt_shrink(notes):
    return (
        "아래 메모를 절반 길이로 줄이세요. 결정된 것, 담당자와 할 일, 기한, 숫자와 이름은 빠뜨리지 마세요.\n"
        "형식: 줄마다 '- '로 시작. 줄 끝의 [12:40] 같은 시각 표시는 그대로 남기고, "
        "두 줄을 합치면 앞 줄의 시각 표시를 쓰세요.\n\n[메모]\n" + notes
    )


def prompt_doc(kind, rec, source, label):
    head = "아래는 녹음을 %s입니다.\n%s\n\n" % (
        "받아쓴 글" if label == "받아쓴 글" else "받아쓴 글에서 차례대로 뽑은 메모", meeting_header(rec))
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
            text = ai_chat(job, prompt_doc(kind, rec, source, label), max_tokens=1800)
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
        now = time.time()
        if _bye_at is not None and now - _bye_at > 6:
            log("window closed -> exit")
            os._exit(0)
        if now - _last_seen > 30 * 60:
            log("no window for 30 min -> exit")
            os._exit(0)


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
                    return self._send(200, to_srt(rec["segments"]), "text/plain; charset=utf-8")
                return self._send(200, to_text(rec["segments"], timestamps=q.get("ts") == "1"),
                                  "text/plain; charset=utf-8")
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
        global _current, _bye_at, _ai_job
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
        if vocab not in ("0", "1") or auto not in ("none", "summary", "all"):
            self._drain()
            return self._send(400, {"error": "설정이 올바르지 않아요."})
        if len(memo) > 5000:
            self._drain()
            return self._send(400, {"error": "메모가 너무 길어요. 5000자까지 쓸 수 있어요."})
        if folder and folder not in load_folders():
            self._drain()
            return self._send(400, {"error": "그런 폴더가 없어요."})
        hotwords = " ".join(load_vocab()) if vocab == "1" else ""
        with _state_lock:
            if _current is not None and _current.active:
                busy = True
            elif _ai_job is not None and _ai_job.active:
                busy = True
            else:
                busy = False
                ext = re.sub(r"[^A-Za-z0-9]", "", Path(name).suffix)[:8]
                WORK_DIR.mkdir(parents=True, exist_ok=True)
                tmp = WORK_DIR / (uuid.uuid4().hex + ("." + ext if ext else ""))
                job = Job(name, tmp, lang, quality, folder=folder, memo=memo, vocab=vocab == "1",
                          auto=auto, hotwords=hotwords)
                _current = job
        if busy:
            self._drain()
            if _ai_job is not None and _ai_job.active:
                return self._send(409, {"error": "AI가 글을 만드는 중이에요. 끝난 뒤에 받아쓰기를 시작해 주세요."})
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
