#!/usr/bin/env python3
"""시험용 가짜 구글. 키가 없어도 앱이 보내는 것이 구글의 공개된 규격에 맞는지 볼 수 있다.

    python3 fake_google.py [자리 8790]

받은 말을 구글이 올려 둔 규격(글 만들기는 discovery, 받아쓰기는 interactions 의 OpenAPI)으로 한 칸씩 살펴, 모르는 칸이나
틀린 값이 있으면 400 으로 거절한다. 규격은 처음 켤 때 내려받아 임시 자리에 둔다(저장소에 넣지 않는다).
글은 지어낸 것이다. 소리는 재생하지 않는다. 이 컴퓨터 안(127.0.0.1)에서만 받는다.

잘못된 때를 꾸미기: POST /_mode 에 {"fail": [429, 503], "cut": 1, ...}
    fail  앞으로 올 글 만들기 요청이 차례로 돌려줄 오류
    cut   앞으로 몇 번 영상 받아쓰기를 도중에 끊을지 (MAX_TOKENS)
    drop  앞으로 몇 번 답을 보내다 연결을 끊을지
    block 앞으로 몇 번 안전 기준으로 막을지
    slow  답을 한 토막 보낼 때마다 쉬는 시간(초). 쓰는 동안의 화면을 볼 때
    strict 거짓이면 소리만 읽히는 영상 선택지를 400 으로 거절한다
받은 것은 GET /_log 로 본다(소리의 내용은 남기지 않는다).
"""
import json, math, os, re, subprocess, sys, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8790
HOME = os.path.join(tempfile.gettempdir(), "sorigul-fake-google")
os.makedirs(HOME, exist_ok=True)

def spec(name, url):
    p = os.path.join(HOME, name)
    if not os.path.exists(p):
        with urllib.request.urlopen(url, timeout=60) as r, open(p, "wb") as f: f.write(r.read())
    return json.load(open(p))

DISC = spec("disc.json", "https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta")["schemas"]
OPEN = spec("interactions.json", "https://ai.google.dev/static/api/interactions.openapi.json")["components"]["schemas"]
camel = lambda k: re.sub(r"_([a-z])", lambda m: m[1].upper(), k)

def look_disc(name, v, at):
    """protobuf 의 JSON: 칸 이름은 두 가지 꼴을 모두 받고, 모르는 칸은 거절한다."""
    s = DISC[name]
    if not isinstance(v, dict): return [f"{at}: {name} 이 아님"]
    bad = []
    for k, x in v.items():
        p = s["properties"].get(camel(k))
        if p is None: bad.append(f'Invalid JSON payload received. Unknown name "{k}" at \'{at}\': Cannot find field.'); continue
        bad += look_prop(p, x, f"{at}.{k}")
    return bad

def look_prop(p, x, at):
    if "$ref" in p: return look_disc(p["$ref"], x, at)
    t = p.get("type")
    if t == "array": return [f"{at}: 목록이 아님"] if not isinstance(x, list) else [b for i, y in enumerate(x) for b in look_prop(p["items"], y, f"{at}[{i}]")]
    if t == "string":
        if not isinstance(x, str): return [f"{at}: 글이 아님"]
        if "enum" in p and x not in p["enum"]: return [f'Invalid value at \'{at}\', "{x}"']
        if p.get("format") == "google-duration" and not re.fullmatch(r"\d+(\.\d+)?s", x): return [f"{at}: 길이의 모양이 틀림 {x}"]
    if t in ("integer", "number") and (isinstance(x, bool) or not isinstance(x, (int, float))): return [f"{at}: 수가 아님"]
    if t == "boolean" and not isinstance(x, bool): return [f"{at}: 참거짓이 아님"]
    return []

def look_open(s, x, at):
    """JSON Schema 의 꼭 필요한 만큼. 모르는 칸은 거절한다."""
    if "$ref" in s: return look_open(OPEN[s["$ref"].split("/")[-1]], x, at)
    if "oneOf" in s or "anyOf" in s:
        tries = [look_open(o, x, at) for o in s.get("oneOf") or s["anyOf"]]
        return [] if any(not t for t in tries) else min(tries, key=len)
    if "const" in s: return [] if x == s["const"] else [f"{at}: {s['const']} 이어야 함"]
    if "enum" in s and x not in s["enum"]: return [f"{at}: 받지 않는 값 {x!r}"]
    if "properties" in s:
        if not isinstance(x, dict): return [f"{at}: 묶음이 아님"]
        bad = [f"{at}: 꼭 있어야 하는 칸 {k}" for k in s.get("required", []) if k not in x]
        for k, y in x.items():
            if k not in s["properties"]: bad.append(f"{at}: 모르는 칸 {k}")
            else: bad += look_open(s["properties"][k], y, f"{at}.{k}")
        return bad
    t = s.get("type")
    if t == "array": return [f"{at}: 목록이 아님"] if not isinstance(x, list) else [b for i, y in enumerate(x) for b in look_open(s["items"], y, f"{at}[{i}]")]
    ok = {"string": str, "boolean": bool, "integer": int, "number": (int, float), "object": dict}.get(t)
    return [f"{at}: {t} 이 아님"] if ok and not isinstance(x, ok) else []

# 구글 설명서의 언어 표
LANGS = set("""af-ZA am-ET ar-EG as-IN az-AZ be-BY bg-BG bn-BD bn-IN bs-BA ca-ES cmn-Hans-CN cs-CZ da-DK de-DE el-GR en-GB en-IN en-US es-419 es-US et-EE fa-IR fi-FI fil-PH fr-FR gl-ES gu-IN ha-NG he-IL
hi-IN hr-HR hu-HU hy-AM id-ID is-IS it-IT ja-JP jv-ID ka-GE kea-CV kk-KZ km-KH kn-IN ko-KR ky-KG ln-CD lt-LT lv-LV mk-MK ml-IN mn-MN mr-IN ms-MY mt-MT my-MM nb-NO ne-NP nl-NL or-IN pa-Guru-
IN pa-IN pl-PL pt-BR pt-PT ro-RO ru-RU rup-BG sd-Arab-IN sk-SK sl-SI sr-RS sv-SE sw-KE te-IN tg-TJ th-TH tr-TR uk-UA uz-UZ vi-VN yue-Hant-HK""".split())

MODELS = [("gemini-4-carbon", 1), ("gemini-helium", 1), ("gemini-3.8-flash", 1), ("gemini-3.8-flash-tts", 1), ("gemini-3.8-live", 0), ("gemini-3.6-flash", 1), ("gemini-3.5-flash-lite", 1),
          ("gemini-3.1-flash-image", 1), ("gemini-3-flash-preview", 1), ("gemini-transcribe-1", 0), ("gemini-embedding-2", 0), ("gemini-2.5-pro", 1), ("gemini-flash-latest", 1)]
mode = {"fail": [], "cut": 0, "drop": 0, "block": 0, "strict": True, "slow": 0.04}
log, files, lock = [], {}, threading.Lock()
def note(**k):
    with lock: log.append(k)
def once(k):
    with lock:
        if mode.get(k, 0) > 0: mode[k] -= 1; return True
    return False

def film(prompt, start):
    """90분짜리 지어낸 영상: 20초마다 한 줄. 설명서대로 처음부터 센 시각으로 답한다."""
    return "\n".join(f"[{t//60:02d}:{t%60:02d}] {(t//20) % 2 + 1}: {t//20}번째로 하는 말입니다." for t in range(start - start % 20 + (20 if start % 20 else 0), 5400, 20))

def write(prompt, sys_text, start, kinds):
    if "file_data" in kinds or "fileData" in kinds: return film(prompt, start)
    n = lambda d: int((re.search(r"(\d+)(?:개|장)", prompt.split("[자료 끝]")[-1]) or [0, d])[1])
    if "문제:" in prompt and "정답:" in prompt:
        short = "단답형" in prompt
        marks = ["①", "②", "③", "④"]
        if not short: return "\n\n".join((f"### 문제 {i}: 지어낸 {i}번째 물음은 무엇인가요?\n" if i % 3 == 0 else f"**문제:** 지어낸 {i}번째 물음은 무엇인가요?\n" if i % 3 == 1 else f"문제: 지어낸 {i}번째 물음은 무엇인가요?\n") + "\n".join([f"{k + 1}) ", f"{marks[k]} ", f"{k + 1}. "][i % 3] + f"보기 {k + 1}-{i}" for k in range(4)) + f"\n**정답:** {marks[i % 4] if i % 3 == 1 else str(i % 4 + 1) + '번'}\n해설: 자료에 그렇게 적혀 있습니다." for i in range(1, n(5) + 1))
        return "\n\n".join(f"문제: 지어낸 {i}번째 물음은 무엇인가요?\n" + (f"정답: 답{i}\n다른 표현: 답 {i}, 해답{i}" if short else f"1) 보기 하나 {i}\n2) 보기 둘 {i}\n3) 보기 셋 {i}\n4) 보기 넷 {i}\n정답: {i % 4 + 1}") + "\n해설: 자료에 그렇게 적혀 있습니다." for i in range(1, n(5) + 1))
    if "말할 내용:" in prompt:
        made = [("표지", ["지어낸 부제목", "시험용"]), ("목차", ["첫째 이야기", "둘째 이야기", "셋째 이야기"]), ("요점", ["하나: 첫째 설명", "둘: 둘째 설명", "셋: 셋째 설명"]), ("비교", ["앞: 느림 / 무거움", "뒤: 빠름 / 가벼움"]),
                ("순서", ["준비: 자료를 모읍니다", "만들기: 글을 씁니다", "확인: 다시 읽습니다"]), ("숫자", ["3장: 지어낸 숫자", "120명: 지어낸 사람 수"]), ("한마디", ["지어낸 한마디입니다"]), ("정리", ["첫째 정리", "둘째 정리"])]
        return "\n\n".join(f"모양: {k}\n제목: 지어낸 장 {i}\n" + "\n".join("- " + x for x in v) + f"\n말할 내용: {i}번째 장에서는 이렇게 말합니다." for i, (k, v) in enumerate(made, 1))
    if "번역가" in sys_text:
        rows = re.findall(r"^(\d+)\) (.+)$", prompt.split("[옮길 줄]")[-1], re.M)
        return "\n".join(f"{a}) translated: {b}" for a, b in rows if len(rows) < 5 or int(a) % 11)   # 긴 글에서는 일부러 몇 줄 빠뜨린다
    if "제목" in prompt and len(prompt) < 200_000 and "한 줄" in prompt and "##" not in prompt: return "지어낸 회의 제목"
    if "차례 그대로 나눠" in prompt:       # 시간순 요약: 글에 있는 시각에서 골라 붙인다
        at = re.findall(r"^\[([\d:]+)\] ", prompt, re.M) or ["00:00"]
        pick = [at[i * len(at) // 4] for i in range(4)]
        return "\n\n".join(f"## {c + 1}. 지어낸 큰 대목 {c + 1}\n" + "\n".join(f"### {c + 1}-{p + 1}. 지어낸 작은 대목 [{pick[c * 2 + p]}]\n- 가짜 구글이 지어낸 요점임\n- {'★ ' if p == 0 else ''}숫자 {c * 2 + p}개를 말함" for p in range(2)) for c in range(2))
    return "# 지어낸 회의의 요약\n\n## 핵심 요약\n- 가짜 구글이 지어낸 요약임\n\n## 첫째 이야기\n- 첫째로 나눈 이야기임\n- 둘째로 나눈 이야기임\n\n## 할 일\n1. 자료 다시 보내기 (기한: 다음 주)\n2. 다음 회의 날짜 정하기 (미정)"

def tones(path):
    """소리에 적힌 번호를 읽는다: 1초마다 두 높이의 소리로 번호를 적어 둔 시험 소리 (make_tones 로 만든다)"""
    import numpy as np
    wav = path + ".wav"
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", path, wav], check=True, capture_output=True)
    x = np.frombuffer(open(wav, "rb").read()[44:], "<i2").astype("f4") / 32768; os.remove(wav)
    out, hop = [], 160
    loud = np.sqrt(np.convolve(x * x, np.ones(480) / 480, "same"))[::hop] > 0.05
    i = 0
    while i < len(loud):
        if not loud[i]: i += 1; continue
        j = i
        while j < len(loud) and loud[j]: j += 1
        if j - i > 20:
            seg = x[i * hop:j * hop]; seg = seg[len(seg) // 5: -len(seg) // 5]; f = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), 65536)); hz = np.arange(len(f)) * 16000 / 65536
            lo, hi = (hz > 480) & (hz < 2520), (hz > 2980) & (hz < 7600)
            out.append((round((hz[lo][f[lo].argmax()] - 500) / 40) + 50 * round((hz[hi][f[hi].argmax()] - 3000) / 60), i * hop / 16000, j * hop / 16000))
        i = j
    return out, len(x) / 16000

def make_tones(path, seconds):
    import numpy as np, wave
    t = np.arange(16000) / 16000; on = np.clip(np.minimum((t - 0.2) / 0.02, (0.8 - t) / 0.02), 0, 1)
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        for i in range(seconds):
            y = 0.3 * on * (np.sin(2 * math.pi * (500 + i % 50 * 40) * t) + np.sin(2 * math.pi * (3000 + i // 50 * 60) * t)) if i % 7 != 6 else t * 0   # 일곱째마다 쉰다
            w.writeframes((y * 32767).astype("<i2").tobytes())

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def send(self, code, d, head={}):
        b = json.dumps(d, ensure_ascii=False).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json; charset=UTF-8"); self.send_header("Content-Length", str(len(b)))
        for k, v in head.items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(b)
    def no(self, code, text, why="INVALID_ARGUMENT"): self.send(code, {"error": {"code": code, "message": text, "status": why}})
    def body(self): return self.rfile.read(int(self.headers.get("Content-Length") or 0))
    def key(self):
        if (self.headers.get("x-goog-api-key") or "").startswith("bad"): self.no(400, "API key not valid. Please pass a valid API key."); return False
        return True
    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/_log": return self.send(200, log)
        if not self.key(): return
        if path == "/v1beta/models": return self.send(200, {"models": [{"name": "models/" + n, "supportedGenerationMethods": ["generateContent", "countTokens"] if g else ["countTokens"]} for n, g in MODELS]})
        if path[8:] in files: files[path[8:]]["state"] = "ACTIVE"; return self.send(200, files[path[8:]])
        self.no(404, "not found", "NOT_FOUND")
    def do_DELETE(self):
        name = self.path[8:]; note(what="delete", name=name, had=name in files)
        if name in files:
            try: os.remove(files.pop(name)["_path"])
            except OSError: pass
            return self.send(200, {})
        self.no(404, "not found", "NOT_FOUND")
    def do_POST(self):
        path = self.path.split("?")[0]; raw = self.body()
        if path == "/_mode": mode.update(json.loads(raw)); return self.send(200, mode)
        if path == "/_clear": log.clear(); return self.send(200, {})
        if path == "/upload/v1beta/files": return self.up(raw)
        if not self.key(): return
        try: d = json.loads(raw)
        except ValueError: return self.no(400, "Invalid JSON payload received.")
        if path == "/v1beta/interactions": return self.hear(d)
        m = re.fullmatch(r"/v1beta/models/([a-z0-9.\-]+):streamGenerateContent", path)
        if m: return self.gen(m[1], d)
        self.no(404, "not found", "NOT_FOUND")
    def up(self, raw):
        h = {k.lower(): v for k, v in self.headers.items()}
        if h.get("x-goog-upload-command") == "start":
            if not self.key(): return
            bad = look_disc("CreateFileRequest", json.loads(raw), "request")
            if bad or h.get("x-goog-upload-protocol") != "resumable" or not h.get("x-goog-upload-header-content-length", "").isdigit(): note(what="upload", bad=bad or "머리글"); return self.no(400, str(bad))
            i = "u%d" % time.time_ns(); files[i] = {"size": int(h["x-goog-upload-header-content-length"]), "mime": h.get("x-goog-upload-header-content-type", "")}
            return self.send(200, {}, {"x-goog-upload-url": f"http://{self.headers['Host']}/upload/v1beta/files?upload_id={i}&upload_protocol=resumable", "x-goog-upload-status": "active"})
        u = files.pop(self.path.split("upload_id=")[-1].split("&")[0], None)
        if not u or h.get("x-goog-upload-command") != "upload, finalize" or h.get("x-goog-upload-offset") != "0" or len(raw) != u["size"]: note(what="upload", bad="조각"); return self.no(400, "bad upload")
        n = "files/f%d" % time.time_ns(); p = os.path.join(HOME, n[6:] + ".m4a"); open(p, "wb").write(raw)
        files[n] = {"name": n, "uri": "https://generativelanguage.googleapis.com/v1beta/" + n, "mimeType": u["mime"], "state": "PROCESSING", "sizeBytes": str(len(raw)), "_path": p}
        note(what="upload", mime=u["mime"], size=len(raw)); self.send(200, {"file": {k: v for k, v in files[n].items() if k[0] != "_"}})
    def hear(self, d):
        bad = look_open({"$ref": "#/components/schemas/CreateModelInteractionParams"}, d, "request")
        setup = d.get("generation_config", {}).get("transcription_config", {}); f = files.get("/".join(d["input"][0].get("uri", "").split("/")[-2:])) if not bad else None
        bad += [f"language_codes: 표에 없는 언어 {c}" for c in setup.get("language_codes", []) if c not in LANGS]
        if len(setup.get("custom_vocabulary", [])) > 1000: bad.append("custom_vocabulary: 1,000개를 넘음")
        if f and f["mimeType"] != d["input"][0]["mime_type"]: bad.append("올린 형식과 다름")
        if not bad and (not f or f["state"] != "ACTIVE"): bad.append("올린 파일이 없거나 아직 준비되지 않음")
        note(what="hear", bad=bad, model=d.get("model"), setup=setup)
        if bad: return self.no(400, "; ".join(bad))
        if mode["fail"]: return self.no(mode["fail"].pop(0), "fail", "UNAVAILABLE")
        got, sec = tones(f["_path"])
        if setup.get("mode", {}).get("diarization_mode") and sec > 900: return self.no(400, "Diarization supports audio up to 15 minutes.")
        text, notes, solid = b"", [], setup.get("language_codes", [""])[0].split("-")[0] in ("cmn", "yue", "ja", "th")
        for i, (n, a, b) in enumerate(got):
            w = f"말{n}"; text += b"" if not i or solid else b" "; at = len(text); text += w.encode(); end = len(text)
            if n % 7 == 5: text += ("。" if solid else "다.").encode()
            notes.append({"type": "word_info", "text": w, "language_code": "ko", "start_offset": f"{a:.3f}s", "end_offset": f"{b:.3f}s", **({"start_index": at} if at else {}), "end_index": end})
        note(what="heard", words=len(got), sec=round(sec, 1))
        now = "2026-12-30T00:00:00Z"
        self.send(200, {"id": "interactions/x", "status": "completed", "created": now, "updated": now, "model": d["model"], "steps": [{"id": "step_001", "type": "model_output", "content": [{"type": "text", "text": text.decode(), "annotations": notes}]}]})
    def gen(self, model, d):
        bad = look_disc("GenerateContentRequest", d, "request")
        if model not in [n for n, g in MODELS if g]: return self.no(404, f"models/{model} is not found", "NOT_FOUND")
        parts = d["contents"][-1]["parts"] if not bad else []; kinds = {k for p in parts for k in p if k != "text"}
        how = next((p.get("video_metadata") or p.get("videoMetadata") for p in parts if "video_metadata" in p or "videoMetadata" in p), None)
        if how and how.get("content_layers") and not mode["strict"]: bad.append("content_layers is not supported")
        roles = [c.get("role") for c in d.get("contents", [])]
        if roles and (roles[-1] != "user" or any(a == b for a, b in zip(roles, roles[1:]))): bad.append(f"말하는 차례가 틀림 {roles}")
        prompt = "\n".join(p.get("text", "") for p in parts); sys_text = json.dumps(d.get("system_instruction", ""), ensure_ascii=False)
        note(what="gen", model=model, bad=bad, kinds=sorted(kinds), how=how, tools=d.get("tools"), turns=len(roles), chars=len(prompt), config=d.get("generationConfig"), head=prompt[:60])
        if bad: return self.no(400, "; ".join(bad))
        if mode["fail"]:
            c = mode["fail"].pop(0); return self.no(c, "Resource has been exhausted (e.g. check quota)." if c == 429 else "The model is overloaded.", "RESOURCE_EXHAUSTED" if c == 429 else "UNAVAILABLE")
        start = int(float((how or {}).get("start_offset", "0s")[:-1])); text = write(prompt, sys_text, start, kinds)
        if start >= 5400: return self.no(400, "start_offset is past the end of the video")
        end = "STOP"
        if kinds & {"file_data"} and once("cut"): text = text[:len(text) * 2 // 5]; end = "MAX_TOKENS"
        if once("block"): text, end = "", "SAFETY"
        drop = once("drop")
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Transfer-Encoding", "chunked"); self.end_headers()
        def out(x):
            b = ("data: " + json.dumps(x, ensure_ascii=False) + "\r\n\r\n").encode(); self.wfile.write(b"%x\r\n" % len(b) + b + b"\r\n"); self.wfile.flush()
        step = max(24, len(text) // 25); cuts = [text[i:i + step] for i in range(0, len(text), step)]
        out({"candidates": [{"content": {"parts": [{"text": "생각하는 중", "thought": True}], "role": "model"}, "index": 0}]})
        for i, c in enumerate(cuts):
            if drop and i == len(cuts) // 2: self.close_connection = True; self.connection.close(); return
            out({"candidates": [{"content": {"parts": [{"text": c}], "role": "model"}, "index": 0}], "modelVersion": model}); time.sleep(mode["slow"])
        out({"candidates": [{"content": {"parts": [{"text": ""}], "role": "model"}, "finishReason": end, "index": 0}], "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 20}})
        self.wfile.write(b"0\r\n\r\n")

if __name__ == "__main__":
    if len(sys.argv) > 3 and sys.argv[1] == "tones": make_tones(sys.argv[2], int(sys.argv[3])); sys.exit()
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
