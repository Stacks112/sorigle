# -*- coding: utf-8 -*-
"""소리글 웹판의 이음매.

웹판은 설치판의 화면(index.html)과 처리 부분(sorigul.py)을 그대로 브라우저 안에서 돌립니다 (Pyodide).
이 파일은 설치판과 달라질 수밖에 없는 곳만 바꿔 끼웁니다.

- 스레드가 없으므로, 오래 걸리는 일(받아쓰기, 말한 사람 나누기, AI 글 만들기)은 asyncio 작업으로 돌립니다.
- 받아쓰기 / 말한 사람 나누기 / AI 는 브라우저 엔진(JS, backend.js 의 BRIDGE)이 합니다.
  클라우드 AI(사용자가 고른 때에만)의 통신은 backend.js 의 cloud 가 하고, 모델 고르기·기다리기·답 읽기는 설치판 함수의 쌍둥이가 한다.
  클라우드 AI로 받아쓰기도 같다: 소리를 쥐고 조각마다 올리는 일만 backend.js(cloudOpen, cloudUpload)가 한다.
  엔진이 끝나면 마무리(기록 만들기, 글 다듬기, 참석자 붙이기)는 설치판 함수가 그대로 합니다.
- AI 글 만들기(run_ai_job, make_notes)는 설치판 소스를 읽어 'await' 만 끼워 넣은 쌍둥이를 만들어 씁니다.
  그래서 설치판의 순서와 문구가 바뀌면 웹판도 같이 바뀝니다. (끼워 넣을 자리를 못 찾으면 바로 오류를 냅니다.)
- 녹음 파일은 파이썬 쪽에 올리지 않습니다. 기록/ 폴더에는 빈 자리표시 파일만 두고, 진짜 소리는 JS 가 IndexedDB 에 둡니다.
"""
import asyncio
import email.message
import inspect
import io
import json
import os
import textwrap
import threading as _threading
import time
import traceback
import types
from pathlib import Path

import sorigul as S

BRIDGE = None          # backend.js 가 넣어 주는 엔진
_TASKS = set()         # 돌고 있는 asyncio 작업 (가비지 수집으로 사라지지 않게 잡아 둔다)
_CTX = {}              # 마무리 때 설치판 함수에 건네줄 값 (소리 길이, 말한 사람 구간)
FLAGS = {"models": {}, "ai_ok": False, "ai_models": [], "ai_why": ""}


def _proxy(fn):
    try:
        from pyodide.ffi import create_proxy
        return create_proxy(fn)
    except ImportError:      # 시험에서 파이썬만으로 돌릴 때
        return fn


def _unproxy(p):
    try:
        p.destroy()
    except Exception:
        pass


async def _call(name, *args):
    """엔진을 부르고 {ok, error, cancelled, ...} 를 돌려받는다. 엔진이 죽어도 여기서 멈춘다."""
    try:
        res = await getattr(BRIDGE, name)(*args)
        return json.loads(str(res))
    except Exception:
        S.log("bridge %s failed:" % name, traceback.format_exc())
        return {"ok": False, "error": ""}


def _persist():
    try:
        BRIDGE.persist()
    except Exception:
        pass


# ----------------------------------------------------------------------------
# 스레드 대신 asyncio
# ----------------------------------------------------------------------------
class _Thread:
    def __init__(self, target=None, args=(), kwargs=None, daemon=None, name=None):
        self.target, self.args, self.kwargs = target, args, kwargs or {}

    def start(self):
        fn = _ASYNC.get(getattr(self.target, "__name__", ""))
        if fn is None:
            return           # 창 감시, Ollama 확인 같은 뒤 작업은 웹에 없다
        task = asyncio.ensure_future(fn(*self.args, **self.kwargs))
        _TASKS.add(task)
        task.add_done_callback(_TASKS.discard)

    def join(self, timeout=None):
        pass

    def is_alive(self):
        return False


class _Threading:
    Thread = _Thread

    def __getattr__(self, name):
        return getattr(_threading, name)


class _FakeAudio:
    """설치판 함수는 소리의 길이만 본다."""
    def __init__(self, n):
        self.n = int(n)

    def __len__(self):
        return self.n


class _FakeModel:
    def transcribe(self, audio, **kw):
        return [], None


def _ctx_decode(path):
    return _FakeAudio(_CTX.get("samples", 0))


def _ctx_diarize(audio, speakers, cancel, on_progress=None):
    turns = _CTX.get("turns")
    if turns is None:
        raise RuntimeError("no speaker turns")
    # 목소리 기억하기: 일꾼이 참석자마다의 목소리 벡터(번호가 자리인 목록)와 모델 이름을 함께 돌려준다
    voices = _CTX.get("voices")
    return S.with_voices([(float(a), float(b), int(c)) for a, b, c in turns],
                         voices if isinstance(voices, (list, dict)) else None, str(_CTX.get("voice_model") or ""))


# ----------------------------------------------------------------------------
# 받아쓰기
# ----------------------------------------------------------------------------
async def web_run_job(job):
    def on_event(kind, a=0, b=0, c=""):
        kind = str(kind)
        if kind == "download":
            job.set(status="downloading", dl_done=int(a), dl_total=int(b))
        elif kind == "loading":
            job.set(status="loading")
        elif kind == "decoding":
            job.set(status="decoding")
        elif kind == "start":
            job.set(duration=float(a), status="transcribing", t_start=time.time())
        elif kind == "segments":
            items = json.loads(str(c))
            with job.lock:
                for it in items:
                    seg, lp = {"start": round(float(it["start"]), 2), "end": round(float(it["end"]), 2), "text": str(it["text"])}, S.clean_lp(it.get("lp"))
                    if lp is not None:
                        seg["lp"] = lp          # 확인할 곳
                    job.segments.append(seg)
                job.progress = max(job.progress, min(0.999, float(a)))
        elif kind == "spk":
            with job.lock:
                job.spk_progress = max(job.spk_progress, min(0.999, float(a)))

    cb = _proxy(on_event)
    try:
        if job.quality == S.CLOUD:
            res = await _cloud_hear_job(job, cb)
        else:
            res = await _call("transcribe", job.quality, job.lang, job.hotwords, cb)
        if job.cancel.is_set() or res.get("cancelled"):
            job.set(status="cancelled", t_end=time.time())
            return
        if not res.get("ok"):
            job.set(status="error", t_end=time.time(),
                    error=res.get("error") or "받아쓰는 중에 문제가 생겼어요. 다시 시도해 주세요.")
            return
        duration = float(res.get("duration") or 0)
        turns, voices = None, None
        if job.speakers and job.segments:
            job.set(status="speakers")
            sp = await _call("diarize", "", job.speakers, cb)
            if job.cancel.is_set() or sp.get("cancelled"):
                job.set(status="cancelled", t_end=time.time())
                return
            if sp.get("ok"):
                turns = sp.get("turns") or []
                voices = (sp.get("voices"), sp.get("voice_model"))
        t_start = job.t_start
        _CTX.clear()
        _CTX.update(samples=int(duration * 16000), turns=turns)
        if voices:
            _CTX.update(voices=voices[0], voice_model=voices[1])
        try:
            _REAL["run_job"](job)       # 설치판의 마무리: 글 파일, 기록, '받아쓴 뒤 자동으로'
        finally:
            _CTX.clear()
        job.set(t_start=t_start)
        if job.record_id:
            try:        # 다시 받아쓰기는 이미 보관한 소리를 읽은 것이므로 새로 넣지 않는다
                keep = not job.again and bool(S.load_record(job.record_id).get("audio"))
            except Exception:
                keep = False
            try:
                BRIDGE.keepAudio(job.record_id, keep)
            except Exception:
                S.log("keep audio (web) failed:", traceback.format_exc())
    except Exception:
        S.log("web job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="받아쓰는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _unproxy(cb)
        S.drop_staged(job.refs_token)       # 함께 넣은 참고 자료: 받아쓰기가 끝나 기록에 옮겨졌거나, 취소·실패해서 쓸 곳이 없다
        if not job.again:       # 다시 받아쓰는 기록의 path 는 기록/ 에 있는 자리표시 파일이다: 지우지 않는다
            try:
                os.remove(job.path)
            except OSError:
                pass
        # 마이크로 녹음한 것이 안 됐거나 멈췄으면 녹음은 backend.js 가 맡아 둔다 (설치판의 keep_failed 와 같은 뜻: 화면이 다시 받아쓰기와 저장을 보인다)
        job.kept = bool(job.live and not job.again and job.status in ("error", "cancelled"))
        try:
            BRIDGE.jobEnded(job.status, job.error or "")      # 탭이 잠들었다 깼을 때 다시 시작하려고 맡아 둔 녹음을 치운다
        except Exception:
            pass
        _persist()


class _WebSound:
    """설치판의 CloudSound 자리: 소리는 JS 가 쥐고 있고, 파이썬은 길이와 0.1초마다의 크기만 안다."""
    def __init__(self, res):
        self.duration, self._rms = float(res.get("duration") or 0), res.get("rms") or []

    def rms(self):
        return self._rms


async def _cloud_hear_job(job, cb):
    """클라우드 AI로 받아쓰기. 다른 엔진의 답과 같은 모양({ok, duration, error, cancelled})으로 돌려준다."""
    try:
        res = await _call("cloudOpen", cb)
        if res.get("ok") and not job.cancel.is_set():
            await S.web_cloud_stt(job, _WebSound(res))
        return {k: v for k, v in res.items() if k != "rms"}
    except S.Cancelled:
        return {"cancelled": True}
    except S.UserError as e:
        return {"ok": False, "error": str(e)}
    finally:
        BRIDGE.cloudClose()


async def web_cloud_upload(job, sound, a, b):
    """설치판 cloud_upload 와 같은 약속: (상태 코드, 답)."""
    key = S.cloud_key()
    if not key:
        raise S.UserError(S.CLOUD_NO_KEY)
    res = await _call("cloudUpload", key, a, b, int(S.cloud_up_limit((b - a) * S.SR * 2) * 1000))
    if not res.get("ok"):
        if job.cancel.is_set() or res.get("cancelled"):
            raise S.Cancelled()
        raise S.UserError(S.CLOUD_STT_FAILED if res.get("odd") else S.CLOUD_OFFLINE)
    try:
        data = json.loads(res.get("body") or "{}")
    except ValueError:
        data = {}
    return int(res.get("status") or 0), data if isinstance(data, dict) else {}


# ----------------------------------------------------------------------------
# 이미 받아쓴 기록에 말한 사람 나누기
# ----------------------------------------------------------------------------
async def web_run_spk_job(job):
    def on_event(kind, a=0, b=0, c=""):
        if str(kind) == "spk":
            job.set(status="speakers", progress=max(job.progress, min(0.999, float(a))))

    cb = _proxy(on_event)
    try:
        sp = await _call("diarize", job.rid, job.speakers, cb)
        if job.cancel.is_set() or sp.get("cancelled"):
            job.set(status="cancelled", t_end=time.time())
            return
        if not sp.get("ok"):
            job.set(status="error", t_end=time.time(),
                    error=sp.get("error") or "말한 사람을 나누는 중에 문제가 생겼어요. 다시 시도해 주세요.")
            return
        _CTX.clear()
        _CTX.update(samples=int(float(sp.get("duration") or 1.0) * 16000), turns=sp.get("turns") or [],
                    voices=sp.get("voices"), voice_model=sp.get("voice_model"))
        try:
            _REAL["run_spk_job"](job)
        finally:
            _CTX.clear()
    except Exception:
        S.log("web speakers failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(),
                    error="말한 사람을 나누는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _unproxy(cb)
        _persist()


# ----------------------------------------------------------------------------
# AI 글 만들기 (요약, 회의록, 할 일)
# ----------------------------------------------------------------------------
async def web_cloud_call(job, method, path, payload=None, on_line=None, first=None, idle=None, key=None):
    """설치판 cloud_call 과 같은 약속: (상태 코드, 답). 통신은 브라우저의 fetch 가 한다 (backend.js 의 cloud)."""
    key = key or S.cloud_key()
    if not key:
        raise S.UserError(S.CLOUD_NO_KEY)
    began = []

    def on_text(line):
        began.append(1)
        if on_line is not None:
            on_line(str(line))

    cb = _proxy(on_text)
    try:
        res = await _call("cloud", method, path, key, "" if payload is None else json.dumps(payload, ensure_ascii=False),
                          on_line is not None, cb, int((first or 0) * 1000), int((idle or 0) * 1000))
    finally:
        _unproxy(cb)
    if job is not None and job.cancel.is_set() or res.get("cancelled"):
        raise S.Cancelled()
    if not res.get("ok"):
        if first and res.get("slow") and not began:
            return 0, {"slow": True}
        raise S.UserError(S.CLOUD_CUT if began else S.CLOUD_OFFLINE)
    try:
        data = json.loads(res.get("body") or "{}")
    except ValueError:
        data = {}
    return int(res.get("status") or 0), data if isinstance(data, dict) else {}


async def web_cloud_wait(job, sec):
    end = time.time() + sec * S.CLOUD_WAIT_SCALE
    while True:
        if job.cancel.is_set():
            raise S.Cancelled()
        left = end - time.time()
        if left <= 0:
            return
        await asyncio.sleep(min(0.25, left))


def _no_sockets(*_args, **_kw):
    raise S.UserError(S.CLOUD_OFFLINE)      # 브라우저 안의 파이썬은 스스로 통신하지 못한다


async def cloud_test():
    """'연결 확인' (/api/cloud/test). 통신을 기다려야 해서 backend.js 가 handle 대신 이것을 부른다. [상태 코드, 답] 의 JSON."""
    code, body = await S.web_cloud_test()
    _persist()
    return json.dumps([code, body], ensure_ascii=False)


async def web_ai_chat(job, prompt, max_tokens, live=True, turns=()):
    if S.is_cloud(job):
        return await S.web_cloud_chat(job, prompt, max_tokens, live, turns)
    buf = []
    before = job.status

    def on_event(kind, a="", b=0, c=0):
        kind = str(kind)
        if kind == "piece":
            buf.append(str(a))
            if live:
                job.set(text="".join(buf))
        elif kind == "pull":
            job.set(status="pulling", pull_done=int(b), pull_total=int(c))
        elif kind == "ready":
            job.set(status=before, proc=str(a))
            mark_ai_model(job.model)

    system, prompt = S.ai_prompt(job, prompt)     # 문서 기록이면 문서에 맞는 말로 (설치판 ai_chat 과 같다)
    prompt = S.ask_turn_block(turns) + prompt     # 이어서 묻기: 브라우저 안의 AI에는 부탁을 한 덩어리로만 보내므로 앞의 대화를 그 앞에 붙인다
    cb = _proxy(on_event)
    try:
        res = await _call("chat", job.model, system, prompt, int(max_tokens), cb)
        if not res.get("ok") and res.get("retry") and not job.cancel.is_set():
            # 글을 쓰다가 그래픽 카드 쪽에서 한 번 걸린 것: 모델을 새로 올려 한 번만 다시 해 본다
            del buf[:]
            res = await _call("chat", job.model, system, prompt, int(max_tokens), cb)
    finally:
        _unproxy(cb)
    if job.cancel.is_set() or res.get("cancelled"):
        raise S.Cancelled()
    if job.status == "pulling":
        job.set(status=before)
    if not res.get("ok"):
        raise S.UserError(res.get("error") or "AI가 글을 만드는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    text = S.clean_ai_text("".join(buf) or str(res.get("text") or ""))
    if not text:
        raise S.UserError("AI가 빈 답을 돌려줬어요. 다시 시도해 주세요.")
    return text


def _async_twin(fn, swaps):
    """설치판 함수의 소스에 await 만 끼워 넣은 쌍둥이를 만든다."""
    src = textwrap.dedent(inspect.getsource(fn))
    head = "def %s(" % fn.__name__
    if not src.startswith(head):
        raise RuntimeError("web twin: unexpected source for " + fn.__name__)
    src = "async def web_%s(" % fn.__name__ + src[len(head):]
    for old, new in swaps:
        if old not in src:
            raise RuntimeError("web twin: %r not found in %s" % (old, fn.__name__))
        src = src.replace(old, new)
    ns = {}
    exec(compile(src, "<web twin of %s>" % fn.__name__, "exec"), S.__dict__, ns)
    return ns["web_" + fn.__name__]


def _docs_saved(gone):
    """끝내지 못한 글 만들기를 적거나 지운 뒤 (설치판의 unfinished_docs_saved): 브라우저 저장소에 옮기고, 지운 일의 id 는 다른 탭도 알게 한다
    (탭마다 파이썬이 따로라서, 다른 탭의 파이썬은 처음 열 때 읽은 것을 그대로 가지고 있다)."""
    if gone:
        try:
            BRIDGE.docsOver(json.dumps(list(gone)))
        except Exception:
            S.log("docs over (web) failed:", traceback.format_exc())
    _persist()


def _ai_mark(job):
    """글 만들기가 도는 동안만 표시를 적어 둔다. 탭이 잠들어 끊기면 표시가 남아, 다시 열렸을 때 이어서 만든다
    (긴 글은 다 읽은 조각 다음부터: 설치판의 save_parts). 탭이 잠든 것이 아니라 닫히거나 브라우저가 꺼진 때에는
    설치판과 같은 기록/_unfinished_docs.json 을 보고 화면이 이어서 만들지 묻는다."""
    try:
        BRIDGE.remember("ai_inflight", json.dumps(None if job is None else {
            "rid": job.rid, "kinds": list(job.kinds), "model": job.model, "form": getattr(job, "form", "meeting"),
            "lang": getattr(job, "doc_lang", "ko"),
            "t": int(time.time() * 1000)}))
    except Exception:
        pass


async def _ai_job_wrap(job):
    _ai_mark(job)
    try:
        await S.web_run_ai_job(job)
    except Exception:
        S.log("web ai job failed:", traceback.format_exc())
        S.forget_unfinished_docs(job.id)
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 글을 만드는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _ai_mark(None)
        _persist()


def _working(on):
    """질문에 답을 쓰는 동안 화면 아래 '이 탭을 열어 두세요' 안내를 띄운다. 탭이 잠들어 끊겨도 다시 묻지는 않는다
    (ai_inflight 표시를 적지 않으므로 문서를 다시 만들지도 않는다)."""
    try:
        BRIDGE.working(bool(on))
    except Exception:
        pass


async def _ask_job_wrap(job):
    _working(True)
    try:
        await S.web_run_ask_job(job)
    except Exception:
        S.log("web ask job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 답을 쓰는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


async def _askall_job_wrap(job):
    """모든 기록에 묻기: 기록 하나에 물을 때와 같다 (ai_inflight 표시를 적지 않아 끊기면 다시 묻지 않는다)."""
    _working(True)
    try:
        await S.web_run_askall_job(job)
    except Exception:
        S.log("web askall job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 답을 쓰는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


async def web_ask_breath():
    """기록을 하나 훑을 때마다 화면에 차례를 넘긴다 (기록이 많아도 화면이 멈추거나 '그만하기'가 안 먹지 않게)."""
    await asyncio.sleep(0)


async def _trans_job_wrap(job):
    """번역본 만들기: 질문처럼 ai_inflight 표시를 적지 않는다. 탭이 잠들어 끊기면 번역본은 남지 않고(반쯤 옮긴 글도
    남기지 않는다) 다시 열었을 때 이어서 옮기지도 않는다. 사용자가 '번역본 만들기'를 다시 누르면 된다."""
    _working(True)
    try:
        await S.web_run_trans_job(job)
    except Exception:
        S.log("web trans job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 번역하는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


async def _quiz_job_wrap(job):
    """퀴즈 만들기: 번역본처럼 ai_inflight 표시를 적지 않는다. 탭이 잠들어 끊기면 새 퀴즈는 남지 않고(예전 퀴즈는
    그대로 남는다) 다시 열었을 때 이어서 만들지도 않는다. 사용자가 '퀴즈 만들기'를 다시 누르면 된다."""
    _working(True)
    try:
        await S.web_run_quiz_job(job)
    except Exception:
        S.log("web quiz job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 퀴즈를 만드는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


async def _rewrite_job_wrap(job):
    """보낼 글 만들기: 퀴즈처럼 ai_inflight 표시를 적지 않는다. 탭이 잠들어 끊기면 새 글은 남지 않고(예전 글은 그대로)
    다시 열었을 때 이어서 쓰지도 않는다."""
    _working(True)
    try:
        await S.web_run_rewrite_job(job)
    except Exception:
        S.log("web rewrite job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 보낼 글을 쓰는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


def web_refresh_ai_status():
    st = {"running": bool(FLAGS["ai_ok"]), "installed": bool(FLAGS["ai_ok"]), "version": "web",
          "models": sorted(FLAGS["ai_models"]), "checked": time.time()}
    with S._ai_status_lock:
        S._ai_status.update(st)
    return st


def mark_ai_model(tag):
    """모델을 한 번 받아 두면 다음부터는 '준비됨'으로 보인다."""
    if tag and tag not in FLAGS["ai_models"]:
        FLAGS["ai_models"].append(tag)
        try:
            BRIDGE.remember("ai_models", json.dumps(FLAGS["ai_models"]))
        except Exception:
            pass
    web_refresh_ai_status()


# ----------------------------------------------------------------------------
# 요청 처리: 화면의 fetch("/api/...") 를 설치판의 Handler 에 그대로 넘긴다
# ----------------------------------------------------------------------------
class WebHandler(S.Handler):
    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.web_result = (int(code), ctype, bytes(body))


_SERVER = types.SimpleNamespace(server_address=("127.0.0.1", 8765))


def handle(method, url, body=b"", ctype=""):
    """(상태 코드, 형식, 내용) 을 돌려준다."""
    if hasattr(body, "to_py"):
        body = bytes(body.to_py())
    body = bytes(body or b"")
    h = WebHandler.__new__(WebHandler)
    h.command = str(method)
    h.path = str(url)
    h.request_version = "HTTP/1.1"
    h.requestline = "%s %s HTTP/1.1" % (h.command, h.path)
    h.client_address = ("127.0.0.1", 0)
    h.server = _SERVER
    m = email.message.Message()
    m["Host"] = "127.0.0.1:8765"
    m["Content-Length"] = str(len(body))
    if ctype:
        m["Content-Type"] = str(ctype)
    h.headers = m
    h.rfile = io.BytesIO(body)
    h.wfile = io.BytesIO()
    h.web_result = None
    if h.command == "POST":
        h.do_POST()
    else:
        h.do_GET()
    return h.web_result or (500, "application/json; charset=utf-8", b'{"error": "server error"}')


def audio_ids():
    """녹음이 딸린 기록의 id 들 (JS 가 주인 없는 소리를 지울 때 쓴다). 휴지통에 있는 기록의 자리표시 파일도 남아 있으므로 함께 센다."""
    out = []
    try:
        for p in S.RECORDS_DIR.iterdir():
            if p.suffix != ".json" and S.REC_ID_RE.match(p.stem):
                out.append(p.stem)
    except OSError:
        pass
    return json.dumps(out)


def _trash_purged():
    """휴지통에서 기한이 지난 기록을 지운 뒤 (목록을 읽는 GET 안에서 일어난다): 주인 없는 소리를 치우고 저장한다."""
    try:
        BRIDGE.trashPurged()
    except Exception:
        S.log("trash purge (web) failed:", traceback.format_exc())


def audio_name(rid):
    """기록에 딸린 녹음 파일 이름 (없으면 "")."""
    try:
        rec = S.load_record(str(rid))
    except Exception:
        return ""
    p = S.audio_path(rec)
    return p.name if (p and p.is_file()) else ""


def import_record(data):
    """예전 웹 시험판에서 받아쓴 기록을 새 기록으로 옮긴다. data: {title, created, duration, segments, lang, has_audio, ext}"""
    d = json.loads(str(data))
    segs = [{"start": round(float(s.get("start") or 0), 2), "end": round(float(s.get("end") or 0), 2),
             "text": str(s.get("text") or "")} for s in (d.get("segments") or []) if str(s.get("text") or "").strip()]
    if not segs:
        return ""
    job = S.Job(str(d.get("title") or "녹음")[:200], Path("/nonexistent"), str(d.get("lang") or "ko"), "accurate")
    job.segments = segs
    job.duration = float(d.get("duration") or (segs[-1]["end"] if segs else 0))
    keep = S.keep_audio
    S.keep_audio = lambda job, rid: ""
    try:
        rec = S.new_record(job)
    finally:
        S.keep_audio = keep
    created = d.get("created")
    ext = str(d.get("ext") or "")

    def change(r):
        S.title_by_user(r)      # 옮겨 온 기록의 제목은 AI가 스스로 바꾸지 않는다
        if isinstance(created, (int, float)) and created > 0:
            r["created"] = float(created)
        if d.get("has_audio") and S.AUDIO_EXT_RE.match(ext):
            r["audio"] = "%s.%s" % (r["id"], ext)
            (S.RECORDS_DIR / r["audio"]).write_bytes(b"")
    S.update_record(rec["id"], change)
    return rec["id"]


def configure(conf):
    """backend.js 가 시작할 때 한 번 부른다. conf: {models:{key:bool}, model_mb:{key:n}, ai_ok, ai_models:[tag], ai_choices:[...]}"""
    c = json.loads(str(conf))
    FLAGS["models"] = dict(c.get("models") or {})
    FLAGS["ai_ok"] = bool(c.get("ai_ok"))
    FLAGS["ai_models"] = list(c.get("ai_models") or [])
    for k, mb in (c.get("model_mb") or {}).items():
        if k in S.MODELS:
            S.MODELS[k]["approx_bytes"] = int(mb) * 1_000_000
    if c.get("ai_choices"):
        S.AI_MODELS[:] = list(c["ai_choices"])
    web_refresh_ai_status()


async def _slides_job_wrap(job):
    """슬라이드 초안 만들기: 퀴즈처럼 ai_inflight 표시를 적지 않는다. 탭이 잠들어 끊기면 새 초안은 남지 않고(예전 초안은
    그대로 남는다) 다시 열었을 때 이어서 만들지도 않는다. 사용자가 '슬라이드 초안 만들기'를 다시 누르면 된다."""
    _working(True)
    try:
        await S.web_run_slides_job(job)
    except Exception:
        S.log("web slides job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 슬라이드를 만드는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


async def _title_job_wrap(job):
    """AI로 제목 짓기: 퀴즈처럼 ai_inflight 표시를 적지 않는다. 끊기면 제목은 그대로다."""
    _working(True)
    try:
        await S.web_run_title_job(job)
    except Exception:
        S.log("web title job failed:", traceback.format_exc())
        if job.active:
            job.set(status="error", t_end=time.time(), error="AI가 제목을 짓는 중에 문제가 생겼어요. 다시 시도해 주세요.")
    finally:
        _working(False)
        _persist()


def mark_model(key):
    FLAGS["models"][str(key)] = True


def install(bridge):
    """설치판 모듈에서 웹과 맞지 않는 곳을 바꿔 끼운다. 한 번만 부른다."""
    global BRIDGE
    BRIDGE = bridge
    _REAL.update(run_job=S.run_job, run_spk_job=S.run_spk_job)
    S.threading = _Threading()
    S.log = lambda *parts: bridge.log(S.mask_secrets(" ".join(str(p) for p in parts)))
    S.WORK_DIR = Path("/tmp/sorigul-work")
    S.RESULT_DIR = Path("/tmp/sorigul-results")
    S.SETTINGS_PATH = S.RECORDS_DIR / "_settings.json"     # 클라우드 AI의 키도 여기에만 있다. 이 파일은 어떤 내보내기에도 들어가지 않는다
    S.CLOUD_REST_PATH = S.RECORDS_DIR / "_cloud_rest.json"     # 쉬게 둔 구글 모델. 새로 고쳐도 남게 설정처럼 기록 폴더에 둔다 (이것도 내보내지 않는다)
    S.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
    S.trash_purged = _trash_purged
    S.part_saved = _persist         # 글 만들기의 조각 하나를 마칠 때마다 브라우저 저장소에 옮긴다 (탭이 잠들어도 거기까지는 남게)
    S.doc_saved = _persist          # 다 쓴 글 하나마다도 (다른 탭이 그사이 같은 기록을 고쳐도 남게)
    S.unfinished_docs_saved = _docs_saved       # 끝내지 못한 글 만들기는 설치판과 같은 파일에 적고, 여기서 바로 저장소에 옮긴다
    S.KEEP_UNFINISHED = False       # 끊긴 받아쓰기를 다시 시작하는 일은 backend.js 가 한다 (resumeAfterSleep)
    # 엔진은 브라우저가 맡는다
    S.ensure_model = lambda job, key: _FakeModel()
    S.decode = _ctx_decode
    S.diarize = _ctx_diarize
    S.whisper_takes_hotwords = lambda: False
    S.model_ready = lambda key: bool(FLAGS["models"].get(key))
    S.cohere_installed = lambda: True
    S.WHISPER_AUTO = False          # 브라우저의 Whisper 는 말하는 언어를 스스로 알아내지 못한다: '자동으로 알아내기'는 Cohere 로 받아쓴다
    S.speakers_ready = lambda: True
    # AI: Ollama 대신 브라우저 안의 모델
    S.start_ollama = lambda: True
    S.ai_pull = lambda job: None        # 모델은 처음 글을 만들 때 엔진이 받아 온다
    S.refresh_ai_status = web_refresh_ai_status
    S.web_ai_chat = web_ai_chat
    # 클라우드 AI: 통신과 기다리기만 바꿔 끼운다
    S.cloud_call = _no_sockets
    S.web_cloud_call = web_cloud_call
    S.web_cloud_wait = web_cloud_wait
    S.web_cloud_candidates = _async_twin(S.cloud_candidates, [("cloud_call(job, ", "await web_cloud_call(job, ")])
    S.web_cloud_chat = _async_twin(S.cloud_chat, [
        ("cloud_candidates(job)", "await web_cloud_candidates(job)"), ("cloud_call(job, ", "await web_cloud_call(job, "),
        ("cloud_wait(job, ", "await web_cloud_wait(job, ")])
    S.web_cloud_test = _async_twin(S.cloud_test, [("cloud_call(None, ", "await web_cloud_call(None, ")])
    # 클라우드 AI로 받아쓰기: 올리기(cloud_upload)만 JS 로 바꿔 끼운다. 마무리 때 설치판의 run_job 이 다시 부르지만, 그때는 이미 받아썼다
    S.web_cloud_upload = web_cloud_upload
    S.web_cloud_drop = _async_twin(S.cloud_drop, [("cloud_call(None, ", "await web_cloud_call(None, ")])
    S.web_cloud_put = _async_twin(S.cloud_put, [
        ("cloud_upload(job, ", "await web_cloud_upload(job, "), ("cloud_call(job, ", "await web_cloud_call(job, "),
        ("cloud_wait(job, ", "await web_cloud_wait(job, "), ("cloud_drop(held", "await web_cloud_drop(held")])
    S.web_cloud_hear = _async_twin(S.cloud_hear, [("cloud_call(job, ", "await web_cloud_call(job, "), ("cloud_wait(job, ", "await web_cloud_wait(job, ")])
    S.web_cloud_stt_piece = _async_twin(S.cloud_stt_piece, [
        ("cloud_put(job, ", "await web_cloud_put(job, "), ("cloud_hear(job, ", "await web_cloud_hear(job, "), ("cloud_drop(held", "await web_cloud_drop(held")])
    S.web_cloud_stt = _async_twin(S.cloud_stt, [("cloud_stt_piece(job, ", "await web_cloud_stt_piece(job, ")])
    S.cloud_stt = lambda job, sound: None
    S.web_make_notes = _async_twin(S.make_notes, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_make_digest = _async_twin(S.make_digest, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_make_todo = _async_twin(S.make_todo, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_tasks_by_parts = _async_twin(S.tasks_by_parts, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_make_follow_tasks = _async_twin(S.make_follow_tasks, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_make_direct_tasks = _async_twin(S.make_direct_tasks, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_form_by_parts = _async_twin(S.form_by_parts, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_auto_title = _async_twin(S.auto_title, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_run_title_job = _async_twin(S.run_title_job, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_shape_summary = _async_twin(S.shape_summary, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_fix_by_refs = _async_twin(S.fix_by_refs, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_run_ai_job = _async_twin(S.run_ai_job, [
        ("make_notes(job, rec, script, ", "await web_make_notes(job, rec, script, "),
        ("make_todo(job, rec, script, ", "await web_make_todo(job, rec, script, "),
        ("tasks_by_parts(job, rec, topics)", "await web_tasks_by_parts(job, rec, topics)"),
        ("make_follow_tasks(job, rec, follow)", "await web_make_follow_tasks(job, rec, follow)"),
        ("make_direct_tasks(job, rec, direct)", "await web_make_direct_tasks(job, rec, direct)"),
        ("form_by_parts(job, rec, ", "await web_form_by_parts(job, rec, "),
        ("shape_summary(job, rec, ", "await web_shape_summary(job, rec, "),
        ("make_digest(job, rec, source, ", "await web_make_digest(job, rec, source, "),
        ("fix_by_refs(job, rec, ", "await web_fix_by_refs(job, rec, "),
        ("auto_title(job)", "await web_auto_title(job)"),
        ("ai_chat(job, ", "await web_ai_chat(job, "),
    ])
    S.web_run_ask_job = _async_twin(S.run_ask_job, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_ask_breath = web_ask_breath
    S.web_run_askall_job = _async_twin(S.run_askall_job, [
        ("ask_breath()", "await web_ask_breath()"), ("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_run_trans_job = _async_twin(S.run_trans_job, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_run_quiz_job = _async_twin(S.run_quiz_job, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_run_rewrite_job = _async_twin(S.run_rewrite_job, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    S.web_run_slides_job = _async_twin(S.run_slides_job, [("ai_chat(job, ", "await web_ai_chat(job, ")])
    _ASYNC.update(run_job=web_run_job, run_spk_job=web_run_spk_job, run_ai_job=_ai_job_wrap, run_ask_job=_ask_job_wrap,
                  run_askall_job=_askall_job_wrap,
                  run_trans_job=_trans_job_wrap, run_quiz_job=_quiz_job_wrap,
                  run_rewrite_job=_rewrite_job_wrap,
                  run_slides_job=_slides_job_wrap, run_title_job=_title_job_wrap)
    web_refresh_ai_status()
    return S.VERSION


_REAL = {}
_ASYNC = {}
