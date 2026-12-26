# -*- coding: utf-8 -*-
"""시험용 가짜 구글 Gemini. 진짜처럼 모델 목록(GET /v1beta/models)과 흘려보내는 글 만들기(streamGenerateContent?alt=sse)에 답한다.

쓰는 법: python stub/fake_gemini.py <포트>
시험은 POST /_set {"rate": 2, ...} 로 하는 짓을 정하고, GET /_log 로 받은 요청(주소, 머리말, 본문)을 읽는다. 둘은 진짜에는 없다.
  key       맞는 키 (기본 "test-key-0123456789"). 다르면 400 INVALID_ARGUMENT
  rate      글 만들기를 이 횟수만큼 429 로 돌려보낸다     delay  그때의 retryDelay ("7s", 빈 글이면 알려 주지 않음)
  day       true 면 하루 한도에 걸린 429               busy   이 횟수만큼 503
  gone      404 를 내는 모델 이름들                     zero   무료로 못 쓰는(limit: 0) 모델 이름들     forbidden  403 을 내는 모델 이름들
  safety    "prompt"(부탁을 막음) / "answer"(답을 막음)  empty_max  이 횟수만큼 빈 글로 MAX_TOKENS      cut  true 면 끝났다는 말 없이 끊는다
  thought   true(기본)면 답 앞에 생각하는 글을 섞는다      list_fail  이 상태 코드로 모델 목록을 거절        slow  답 앞에서 이만큼(초) 쉰다
  plain     생각의 깊이(thinkingConfig)를 받지 않는 모델 이름들 (400)                               busy_models  늘 503 을 내는 모델 이름들
  hold      답을 시작하기 전에(머리말도 보내기 전에) 이만큼(초) 쉰다. hold_models 가 있으면 그 모델들만
"""
import json
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

DEFAULTS = {"key": "test-key-0123456789", "rate": 0, "delay": "7s", "day": False, "busy": 0, "gone": [], "zero": [], "forbidden": [],
            "safety": "", "empty_max": 0, "cut": False, "thought": True, "list_fail": 0, "slow": 0,
            "plain": [], "busy_models": [], "hold": 0, "hold_models": []}
S = dict(DEFAULTS)
LOG = []
LOCK = threading.Lock()


def model(name, methods=("generateContent", "countTokens"), out=65536):
    return {"name": "models/" + name, "baseModelId": name, "displayName": name, "inputTokenLimit": 1048576, "outputTokenLimit": out,
            "supportedGenerationMethods": list(methods)}


MODELS = [model("gemini-3.5-flash"), model("gemini-3.8-flash-lite"), model("gemini-3.8-pro"), model("gemini-3.8-flash"), model("gemini-3.10-flash", out=20000),
          model("gemini-3.9-flash-preview"), model("gemini-3.9-flash-image"), model("gemini-embedding-2", ("embedContent",)),
          model("gemini-3.9-flash-tts"), model("gemma-9-27b-it"), model("gemini-4-flash", ("countTokens",))]


def answer(prompt):
    """부탁을 보고 그 모양에 맞는 답을 고른다. 글은 모두 지어낸 것이다."""
    stamps = re.findall(r"\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]", prompt.split("[받아쓴 글]")[-1].split("[받아쓴 글 끝]")[0]) or ["[00:00]"]
    first, last = stamps[0], stamps[-1]
    if "이 내용을 읽지 않은 사람이 바로 이해하도록" in prompt:
        return ("## 한눈에 보기\n- 달빛보드 시안을 다시 그리기로 했다. %s\n\n## 시안 일정\n- 시안은 화요일까지 보낸다. %s\n- 인쇄는 그다음 주에 한다. [99:59:59]\n\n"
                "## 결정된 것\n- 시안은 화요일까지 %s\n\n## 다음에 할 일\n- 김하늘: 시안 보내기 (기한: 화요일) %s") % (first, last, last, last)
    if "이 내용으로 회의록을 쓰세요" in prompt:
        return "# 회의록\n- 회의명: 시안 회의\n- 일시: 확인 필요\n- 참석자: 김하늘\n\n## 안건\n1. 시안 %s\n\n## 논의 내용\n- 시안을 다시 그린다. %s\n\n## 결정 사항\n- 화요일까지 %s\n\n## 할 일\n- 김하늘 / 시안 보내기 / 화요일 %s\n\n## 다음 일정과 기타\n- 목요일 모임" % (first, first, last, last)
    if "담당자 | 할 일 | 기한 | 시각" in prompt:
        return "김하늘 | 시안 보내기 | 화요일 | %s\n미정 | 예산 다시 확인하기 | - | %s" % (last, first)
    if "붙일 제목을 지으세요" in prompt:
        return "클라우드가 지은 시안 제목"
    if "세 줄만 쓰세요" in prompt:
        return "- 시안을 화요일까지 다시 그린다."
    if "주제별로 묶어 정리하세요" in prompt:
        return "## 시안 일정\n- 시안을 다시 그리기로 함 %s" % first
    if "[질문]" in prompt:
        return "화요일까지 보내기로 했어요. %s" % (re.findall(r"\[\d{1,2}:\d{2}\]", prompt) or ["[00:00]"])[0]
    return "- 할 일: 시안 보내기 (김하늘) %s\n- 시안을 다시 그린다. %s" % (first, first)


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def body(self):
        return self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode("utf-8")

    def out(self, code, obj):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=UTF-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def error(self, code, status, message, details=()):
        self.out(code, {"error": {"code": code, "message": message, "status": status, "details": list(details)}})

    def note(self, body=""):
        with LOCK:
            LOG.append({"method": self.command, "path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})

    def bad_key(self):
        if self.headers.get("x-goog-api-key") == S["key"]:
            return False
        self.error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.",
                   [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "API_KEY_INVALID"}])
        return True

    def do_GET(self):
        if self.path == "/_log":
            with LOCK:
                return self.out(200, {"log": LOG})
        self.note()
        if urlsplit(self.path).path != "/v1beta/models":
            return self.error(404, "NOT_FOUND", "not found")
        if self.bad_key():
            return None
        if S["list_fail"]:
            return self.error(S["list_fail"], "INTERNAL", "list is broken")
        return self.out(200, {"models": MODELS})

    def take(self, name):
        with LOCK:
            if S[name] > 0:
                S[name] -= 1
                return True
        return False

    def do_POST(self):
        text = self.body()
        if self.path == "/_set":
            with LOCK:
                S.clear()
                S.update(DEFAULTS, **json.loads(text))
                del LOG[:]
            return self.out(200, {})
        self.note(text)
        m = re.match(r"^/v1beta/models/([^/:]+):streamGenerateContent\?alt=sse$", self.path)
        if not m:
            return self.error(404, "NOT_FOUND", "not found")
        if self.bad_key():
            return None
        name, req = m.group(1), json.loads(text)
        think = req["generationConfig"].get("thinkingConfig")
        if set(req["generationConfig"]) - {"thinkingConfig"} != {"maxOutputTokens"} or not req["system_instruction"]["parts"][0]["text"]:
            return self.error(400, "INVALID_ARGUMENT", "unexpected request")
        if think is not None and (set(think) != {"thinkingLevel"} or think["thinkingLevel"] not in ("minimal", "low", "medium", "high")):
            return self.error(400, "INVALID_ARGUMENT", "Invalid value at 'generation_config.thinking_config'")
        if think is not None and name in S["plain"]:
            return self.error(400, "INVALID_ARGUMENT", "Thinking level is not supported for this model.")
        if name in S["gone"] or name not in [x["baseModelId"] for x in MODELS]:
            return self.error(404, "NOT_FOUND", "models/%s is not found for API version v1beta" % name)
        if name in S["forbidden"]:
            return self.error(403, "PERMISSION_DENIED", "Your project does not have access to this model.")
        if name in S["zero"]:
            return self.error(429, "RESOURCE_EXHAUSTED", "You exceeded your current quota. * Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: " + name)
        if S["day"]:
            return self.error(429, "RESOURCE_EXHAUSTED", "Quota exceeded, limit: 250", [{"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [
                {"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}, {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "40s"}])
        if self.take("rate"):
            return self.error(429, "RESOURCE_EXHAUSTED", "Quota exceeded for metric: free_tier_requests, limit: 10, model: " + name, [
                {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": S["delay"]}] if S["delay"] else [])
        if self.take("busy") or name in S["busy_models"]:
            return self.error(503, "UNAVAILABLE", "The model is overloaded. Please try again later.")
        if S["hold"] and (not S["hold_models"] or name in S["hold_models"]):
            time.sleep(S["hold"])
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        if S["slow"]:
            time.sleep(S["slow"])
        if S["safety"] == "prompt":
            self.sse({"promptFeedback": {"blockReason": "SAFETY"}})
            return self.chunk(b"")
        if S["thought"]:
            self.sse({"candidates": [{"content": {"role": "model", "parts": [{"text": "생각하는 글은 답이 아니다", "thought": True}]}, "index": 0}]})
        if self.take("empty_max"):
            self.sse({"candidates": [{"finishReason": "MAX_TOKENS", "index": 0}]})
            return self.chunk(b"")
        words = answer(req["contents"][-1]["parts"][0]["text"])
        half = len(words) // 2
        self.sse({"candidates": [{"content": {"role": "model", "parts": [{"text": words[:half]}]}, "index": 0}]})
        if S["safety"] == "answer":
            self.sse({"candidates": [{"finishReason": "SAFETY", "index": 0}]})
            return self.chunk(b"")
        if S["cut"]:
            return self.chunk(b"")
        self.sse({"candidates": [{"content": {"role": "model", "parts": [{"text": words[half:]}]}, "finishReason": "STOP", "index": 0}],
                  "usageMetadata": {"totalTokenCount": 10}})
        return self.chunk(b"")

    def chunk(self, raw):
        self.wfile.write(b"%x\r\n" % len(raw) + raw + b"\r\n")
        self.wfile.flush()

    def sse(self, obj):
        self.chunk(("data: " + json.dumps(obj, ensure_ascii=False) + "\r\n\r\n").encode("utf-8"))


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
