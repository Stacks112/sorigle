# -*- coding: utf-8 -*-
"""AI 프로그램(Ollama) 단추 하나 설치 시험.

진짜 설치 파일은 받지도 돌리지도 않는다. 이 PC 안에 잠깐 띄운 웹 서버에서 가짜 파일을 받고,
서명 확인·설치 실행·켜기는 가짜 함수로 바꿔 흐름만 본다. AI 쪽은 stub/fake_ollama.py 를 쓴다.
sorigul.py 는 임시 폴더에 복사해서 불러오므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_install.py   (끝에 "RESULT: n passed, m failed")
"""
import http.server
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
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-install-"))
(TMP / "Sorigul" / "app").mkdir(parents=True)
shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / "sorigul.py", TMP / "Sorigul" / "app" / "sorigul.py")
shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / "index.html", TMP / "Sorigul" / "app" / "index.html")
os.environ["SORIGUL_FAKE"] = "1"
os.environ.pop("SORIGUL_FAKE_INSTALL", None)
os.environ.pop("SORIGUL_OLLAMA_SETUP_URL", None)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(TMP / "Sorigul" / "app"))

import sorigul as s  # noqa: E402

WWW = TMP / "www"
WWW.mkdir()
(WWW / "good.exe").write_bytes(b"MZ" + b"\0" * 5000)
(WWW / "small.exe").write_bytes(b"MZ" + b"\0" * 10)
(WWW / "page.exe").write_bytes(b"<html>" + b"x" * 5000)
s.OLLAMA_SETUP_MIN_BYTES = 1000


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


WPORT = free_port()
_httpd = http.server.ThreadingHTTPServer(("127.0.0.1", WPORT), lambda *a, **k: Quiet(*a, directory=str(WWW), **k))
threading.Thread(target=_httpd.serve_forever, daemon=True).start()
W = "http://127.0.0.1:%d/" % WPORT


def start_stub(*models):
    port = free_port()
    proc = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(port)] + list(models),
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen("http://127.0.0.1:%d/api/version" % port, timeout=1).read()
            break
        except Exception:
            time.sleep(0.1)
    return proc, port


class Download(unittest.TestCase):
    def setUp(self):
        self.dest = TMP / ("dl-%d.exe" % int.from_bytes(os.urandom(6), "big"))
        self.job = s.AiInstall("gemma3:4b")

    def leftovers(self):
        return [p.name for p in TMP.iterdir() if p.name.startswith(self.dest.name)]

    def test_ok_sets_progress_and_file(self):
        n = s.download_setup(self.job, [W + "good.exe"], self.dest)
        self.assertEqual(n, 5002)
        self.assertEqual(self.dest.read_bytes()[:2], b"MZ")
        self.assertEqual((self.job.done, self.job.total), (5002, 5002))
        self.assertEqual(self.leftovers(), [self.dest.name])

    def test_falls_back_to_second_address(self):
        s.download_setup(self.job, [W + "missing.exe", W + "good.exe"], self.dest)
        self.assertTrue(self.dest.exists())

    def test_refuses_web_page_and_too_small(self):
        for name in ("page.exe", "small.exe", "missing.exe"):
            with self.assertRaises(s.UserError) as cm:
                s.download_setup(self.job, [W + name], self.dest)
            self.assertIn("내려받지 못했어요", str(cm.exception))
            self.assertEqual(self.leftovers(), [], name)

    def test_cancel_leaves_nothing(self):
        self.job.cancel.set()
        with self.assertRaises(s.Cancelled):
            s.download_setup(self.job, [W + "good.exe"], self.dest)
        self.assertEqual(self.leftovers(), [])


class Verify(unittest.TestCase):
    def test_no_powershell_means_not_verified(self):
        # 이 시험 PC 에는 서명을 확인할 도구가 없다. 그럴 때는 '확인 못 함'이어야 하고, 터지면 안 된다.
        ok, why = s.verify_setup(WWW / "good.exe")
        self.assertFalse(ok)
        self.assertTrue(why)

    def test_setup_args_are_silent(self):
        self.assertEqual(s.OLLAMA_SETUP_ARGS, ["/SP-", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"])
        self.assertTrue(all(u.startswith("https://") and u.endswith("/OllamaSetup.exe") for u in s.OLLAMA_SETUP_URLS))
        self.assertTrue(s.OLLAMA_SETUP_URLS[0].startswith("https://ollama.com/"))


class Flow(unittest.TestCase):
    """ai_install_run 의 진짜 길(윈도우 길)을 가짜 함수로 돌려 본다."""

    def setUp(self):
        self.keep = {k: getattr(s, k) for k in ("IS_WINDOWS", "FAKE_INSTALL", "find_ollama_exe", "verify_setup",
                                                "run_setup", "start_ollama", "OLLAMA_SETUP_URLS", "OLLAMA_URL",
                                                "free_gb", "setup_dir")}
        self.calls = []
        self.installed = False
        self.dir = TMP / ("setup-%d" % int.from_bytes(os.urandom(6), "big"))
        self.dir.mkdir()
        s.IS_WINDOWS = True
        s.FAKE_INSTALL = ""
        s.OLLAMA_SETUP_URLS = [W + "good.exe"]
        s.setup_dir = lambda: self.dir
        s.free_gb = lambda p: 100.0
        s.find_ollama_exe = lambda: "C:/x/ollama.exe" if self.installed else None
        s.verify_setup = lambda p: (self.calls.append("verify") or True, "CN=Ollama Inc.")
        self.stub = None

        def run(p):
            self.calls.append("run")
            self.assertTrue(Path(p).exists())
            self.installed = True
            self.up()
            return 0
        s.run_setup = run
        s.start_ollama = lambda: self.calls.append("start") or False
        s.OLLAMA_URL = "http://127.0.0.1:%d" % free_port()   # 아직 아무것도 없음

    def up(self, *models):
        self.stub, port = start_stub(*models)
        s.OLLAMA_URL = "http://127.0.0.1:%d" % port

    def tearDown(self):
        for k, v in self.keep.items():
            setattr(s, k, v)
        if self.stub:
            self.stub.kill()

    def run_job(self):
        job = s.AiInstall("gemma3:4b")
        s.ai_install_run(job)
        return job

    def test_full_install_then_model(self):
        job = self.run_job()
        self.assertEqual((job.status, job.error), ("done", ""))
        self.assertTrue(job.model_ready)
        self.assertEqual(self.calls, ["verify", "run"])
        self.assertEqual(list(self.dir.iterdir()), [])          # 설치 파일을 치움
        self.assertIn("gemma3:4b", s.refresh_ai_status()["models"])

    def test_bad_signature_never_runs(self):
        s.verify_setup = lambda p: (self.calls.append("verify") or False, "signature NotSigned")
        job = self.run_job()
        self.assertEqual(job.status, "error")
        self.assertTrue(job.manual)
        self.assertIn("확인하지 못해 설치하지 않았어요", job.error)
        self.assertEqual(self.calls, ["verify"])
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_setup_fails(self):
        s.run_setup = lambda p: self.calls.append("run") or 5
        job = self.run_job()
        self.assertEqual((job.status, job.manual), ("error", True))
        self.assertIn("설치하지 못했어요", job.error)

    def test_low_disk_stops_before_download(self):
        s.free_gb = lambda p: 2.0
        job = self.run_job()
        self.assertEqual(job.status, "error")
        self.assertIn("남은 공간", job.error)
        self.assertEqual(self.calls, [])

    def test_already_installed_only_starts_and_pulls(self):
        self.installed = True

        def start():
            self.calls.append("start")
            self.up()
            return True
        s.start_ollama = start
        keep_wait = s.wait_ollama
        s.wait_ollama = lambda job, sec: keep_wait(job, 1)
        try:
            job = self.run_job()
        finally:
            s.wait_ollama = keep_wait
        self.assertEqual(job.status, "done")
        self.assertEqual(self.calls, ["start"])

    def test_not_windows(self):
        s.IS_WINDOWS = False
        job = self.run_job()
        self.assertEqual((job.status, job.manual), ("error", True))
        self.assertIn("윈도우에서만", job.error)


class Api(unittest.TestCase):
    """진짜 서버를 띄워 단추가 부르는 주소를 확인한다 (SORIGUL_FAKE_INSTALL)."""

    def serve(self, fake):
        stub, oport = start_stub()
        port = free_port()
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % oport)
        if fake:
            env["SORIGUL_FAKE_INSTALL"] = fake
        srv = subprocess.Popen([sys.executable, str(TMP / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                "--port", str(port)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(srv.kill)
        self.addCleanup(stub.kill)
        base = "http://127.0.0.1:%d" % port
        for _ in range(60):
            try:
                urllib.request.urlopen(base + "/api/ping", timeout=1).read()
                break
            except Exception:
                time.sleep(0.1)
        return base

    def call(self, base, path, post=False):
        req = urllib.request.Request(base + path, data=b"" if post else None, method="POST" if post else "GET")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8") or "{}")

    def wait_end(self, base):
        seen = []
        for _ in range(200):
            inst = self.call(base, "/api/state?ai=1")[1]["ai"]["install"]
            if inst and inst["status"] not in seen:
                seen.append(inst["status"])
            if inst and inst["status"] in ("done", "error", "cancelled"):
                return inst, seen
            time.sleep(0.05)
        self.fail("install did not end: %r" % seen)

    def test_ok(self):
        base = self.serve("ok")
        st = self.call(base, "/api/state?ai=1")[1]["ai"]
        self.assertEqual((st["install"], st["can_install"]), (None, True))
        self.assertEqual(self.call(base, "/api/ai/install", post=True)[0], 200)
        code, body = self.call(base, "/api/ai/install", post=True)
        self.assertEqual(code, 409)
        self.assertIn("이미", body["error"])
        inst, seen = self.wait_end(base)
        self.assertEqual((inst["status"], inst["model_ready"], inst["error"]), ("done", True, ""))
        self.assertEqual(seen[0], "downloading")
        self.assertIn("pulling", seen)
        self.assertEqual(self.call(base, "/api/ai/install/reset", post=True)[0], 200)
        self.assertIsNone(self.call(base, "/api/state?ai=1")[1]["ai"]["install"])

    def test_fail_points_to_manual(self):
        base = self.serve("fail")
        self.call(base, "/api/ai/install", post=True)
        inst, _ = self.wait_end(base)
        self.assertEqual((inst["status"], inst["manual"]), ("error", True))
        self.assertIn("직접 설치하기", inst["error"])

    def test_cancel(self):
        base = self.serve("ok")
        self.call(base, "/api/ai/install", post=True)
        self.assertEqual(self.call(base, "/api/ai/install/cancel", post=True)[0], 200)
        inst, _ = self.wait_end(base)
        self.assertEqual(inst["status"], "cancelled")

    @unittest.skipIf(os.name == "nt", "윈도우가 아닌 곳의 이야기")
    def test_not_windows_without_fake(self):
        base = self.serve("")
        self.assertFalse(self.call(base, "/api/state?ai=1")[1]["ai"]["can_install"])


if __name__ == "__main__":
    runner = unittest.TextTestRunner(verbosity=2, stream=sys.stdout)
    res = runner.run(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]))
    failed = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - failed, failed))
    _httpd.shutdown()
    shutil.rmtree(str(TMP), ignore_errors=True)
    sys.exit(1 if failed else 0)
