# -*- coding: utf-8 -*-
"""윈도우에서만 탈이 나는 것들의 시험. 윈도우에서 돌려 보는 시험이 아니다: 리눅스에서 그 모습을 흉내 낸다.

- 두 번 누르는 .bat: 여기 나오는 명령만 아는 작은 해석기로 차례를 따라가 본다 (압축을 풀지 않고 열었을 때, 설치 창이 죽었을 때).
- setup.ps1: 이 PC 에는 PowerShell 이 없어서 돌려 보지 못한다. 꼭 있어야 하는 줄과 차례, 괄호의 짝만 본다.
- sorigul.py: 두 번 눌렀을 때, 다른 폴더의 소리글이 켜져 있을 때, 잠들었다 깨어난 PC, 윈도우에 아직 없는 인증 기관, 백신이 잠깐 쥔 파일.

sorigul.py 는 임시 폴더에 복사해서 불러오므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_windows.py   (끝에 "RESULT: n passed, m failed")
"""
import http.server
import importlib.util
import io
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import types
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
PKG = ROOT / "pkg" / "Sorigul"
TMP = Path(tempfile.mkdtemp(prefix="sorigul-windows-"))
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY", "SORIGUL_FAKE_INSTALL"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"


def copy_app(name):
    app = TMP / name / "app"
    app.mkdir(parents=True)
    for n in ("sorigul.py", "index.html"):
        shutil.copy(PKG / "app" / n, app / n)
    return app


APP = copy_app("Sorigul")
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402


def free_ports(n=1):
    """이어진 빈 포트 n 개의 첫 번호."""
    while True:
        k = socket.socket()
        k.bind(("127.0.0.1", 0))
        p = k.getsockname()[1]
        k.close()
        try:
            for x in range(p, p + n):
                with socket.socket() as t:
                    t.bind(("127.0.0.1", x))
            return p
        except (OSError, OverflowError):
            continue


def ping(port):
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/api/ping" % port, timeout=2) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:
        return None


# ---------------------------------------------------------------- 두 번 누르는 파일
HERE = "C:\\Users\\홍길동\\Downloads\\소리글 (1)\\"
START, COHERE = "소리글 시작.bat", "Cohere 엔진 설치.bat"


def run_bat(name, files, codes):
    """.bat 을 따라가 본다. files: 있는 파일들(.bat 이 있는 폴더에서부터), codes: 돌린 .ps1 이 끝난 값. 한 일들을 돌려준다.
    없는 .ps1 을 -File 로 주면 powershell.exe 는 0xFFFD0000(-196608) 로 끝난다. 'if errorlevel N' 은 N 이상일 때만 참이라 음수는 걸리지 않는다."""
    lines = (PKG / name).read_bytes().decode("ascii").split("\r\n")
    labels = {x[1:].strip().lower(): i for i, x in enumerate(lines) if x.startswith(":")}
    did, at, level = [], 0, 0

    def there(path):
        assert path.startswith(HERE), path
        return path[len(HERE):] in files
    for _ in range(100):
        if at >= len(lines):
            return did
        line = lines[at].replace("%~dp0", HERE).replace("%errorlevel%", str(level)).strip()
        at += 1
        m = re.match(r'if not exist "([^"]+)" (.*)$', line, re.I)
        if m:
            if there(m.group(1)):
                continue
            line = m.group(2)
        m = re.match(r"if errorlevel (\d+) (.*)$", line, re.I)
        if m:
            if level < int(m.group(1)):
                continue
            line = m.group(2)
        m = re.match(r'if not "?(-?\d+)"?=="?(-?\d+)"? (.*)$', line, re.I)
        if m:
            if m.group(1) == m.group(2):
                continue
            line = m.group(3)
        low = line.lower()
        if not line or line.startswith(":") or low in ("@echo off", "setlocal", "endlocal") or low.startswith("cd /d "):
            continue
        if low.startswith("goto "):
            at = labels[low[5:].strip().lstrip(":")]
        elif low == "pause":
            did.append(("pause", ""))
        elif low.startswith("start "):
            did.append(("start", re.findall(r'"([^"]*)"', line)[1]))
        elif low.startswith("powershell ") and "-file" in low:
            path = re.search(r'-File "([^"]+)"', line).group(1)
            level = codes.get(path[len(HERE):], 0) if there(path) else -196608
            did.append(("setup", path[len(HERE):]) if there(path) else ("no such script", path[len(HERE):]))
        elif low.startswith("powershell ") and "-command" in low:
            text = re.search(r"Unescape\('([^']*)'\)", line).group(1)
            did.append(("say", re.sub(r"\\u([0-9A-Fa-f]{4})", lambda m: chr(int(m.group(1), 16)), text).replace("\\n", "\n")))
            level = 0
        else:
            raise AssertionError("모르는 줄: " + line)
    raise AssertionError("끝나지 않음")


class Bat(unittest.TestCase):
    WHOLE = {"app\\setup.ps1", "app\\setup-cohere.ps1", "app\\sorigul.py"}
    DONE = WHOLE | {"runtime\\installed.txt", "runtime\\python\\pythonw.exe"}

    def test_opened_inside_the_zip(self):
        # 탐색기에서 압축을 풀지 않고 두 번 누르면 윈도우는 그 .bat 하나만 임시 폴더에 꺼내서 돌린다
        for name in (START, COHERE):
            did = run_bat(name, set(), {})
            self.assertEqual([x[0] for x in did], ["say", "pause"], (name, did))      # 읽을 때까지 창이 남아 있고, 없는 파일을 열려고 하지 않는다
            self.assertIn("압축 풀기", did[0][1])
            self.assertIn("소리글 시작", did[0][1])
            did[0][1].encode("cp949")       # 한국어 윈도우의 검은 창에 그대로 나오는 글자만

    def test_setup_that_did_not_finish(self):
        for code in (1, -1073741510, -196608):      # 실패, Ctrl+C 로 멈춤, 스크립트를 열지 못함
            did = run_bat(START, self.WHOLE, {"app\\setup.ps1": code})
            self.assertEqual(did, [("setup", "app\\setup.ps1")], code)     # 깔리지 않은 pythonw.exe 를 열지 않는다

    def test_usual_ways(self):
        run = ("start", HERE + "runtime\\python\\pythonw.exe")
        self.assertEqual(run_bat(START, self.WHOLE, {}), [("setup", "app\\setup.ps1"), run])
        self.assertEqual(run_bat(START, self.DONE, {}), [run])
        self.assertEqual(run_bat(COHERE, self.DONE, {}), [("setup", "app\\setup-cohere.ps1")])

    def test_setup_script_gone_after_installing(self):
        # 다 깔린 뒤에 설치 스크립트만 없어져도(백신이 가져감, 정리하다 지움) 프로그램은 열린다
        run = ("start", HERE + "runtime\\python\\pythonw.exe")
        self.assertEqual(run_bat(START, self.DONE - {"app\\setup.ps1"}, {}), [run])

    def test_how_the_files_are_written(self):
        # .bat 은 영문만(글자판 번호에 따라 깨진다), .ps1 은 BOM 이 있어야 한다: 윈도우에 들어 있는 PowerShell 5.1 은 BOM 이 없으면 cp949 로 읽는다
        for p in list(PKG.glob("*.bat")) + list((PKG / "app").glob("*.ps1")):
            raw = p.read_bytes()
            self.assertEqual(raw.replace(b"\r\n", b"").count(b"\n"), 0, p.name)
            if p.suffix == ".bat":
                self.assertTrue(raw.isascii(), p.name)
            else:
                self.assertEqual(raw[:3], b"\xef\xbb\xbf", p.name)


class Ps1(unittest.TestCase):
    """PowerShell 이 없어 돌려 보지 못하므로 글로만 본다."""

    def setUp(self):
        self.main, self.cohere = ((PKG / "app" / n).read_text(encoding="utf-8-sig") for n in ("setup.ps1", "setup-cohere.ps1"))

    def order(self, text, *parts):
        at = -1
        for x in parts:
            m = re.compile(x).search(text, at + 1)
            self.assertIsNotNone(m, x)
            at = m.start()

    def test_brackets_pair_up(self):
        for text in (self.main, self.cohere):
            bare = re.sub(r"'[^'\n]*'|\"[^\"\n]*\"", "''", re.sub(r"(?m)#.*$", "", re.sub(r"'[^'\n]*'", "''", text)))
            self.assertNotIn('"', bare)
            stack = []
            for c in bare:
                if c in "([{":
                    stack.append(c)
                elif c in ")]}":
                    self.assertEqual(stack.pop() + c, {")": "()", "]": "[]", "}": "{}"}[c])
            self.assertEqual(stack, [])

    def test_folder_with_square_brackets(self):
        # Test-Path 같은 명령은 [ ] 를 찾는 꼴로 읽어서, 'D:\[모음]\Sorigul' 에서는 방금 만든 파일도 없다고 한다
        for text in (self.main, self.cohere):
            self.order(text, r"\ntry \{", r"if \(\$Base -match '\[\\\[\\\]\]'\) \{ throw '[^']*대괄호", r"Test-Path \$PyExe")

    def test_python_half_unpacked(self):
        # 풀다가 창을 닫으면 python.exe 만 있고 나머지가 없을 수 있다. 압축 파일은 다 푼 뒤에만 지우므로, 남아 있으면 다시 푼다
        self.order(self.main, r"\$zip = Join-Path", r"if \(\(Test-Path \$zip\) -or \(-not \(Test-Path \$PyExe\)\)\) \{", r"Expand-Archive .*-Force", r"Remove-Item -Path \$zip")

    def test_pip_half_installed(self):
        self.order(self.main, r"\$pipOk = \(Test-Path \$pipDir\) -and \(\(Invoke-Python @\('-m', 'pip', '--version'\)\) -eq 0\)", r"if \(-not \$pipOk\) \{", r"get-pip\.py")

    def test_old_visual_cpp(self):
        # msvcp140.dll 이 있기만 하면 넘어가므로, 오래된 판이라 부품이 열리지 않으면 몇 번을 다시 해도 같은 곳에서 멈춘다
        self.order(self.main, r"function Install-VcRuntime", r"vc_redist\.x64\.exe", r"Step 5", r"Invoke-Python \$check",
                   r"if \(\(\$code -ne 0\) -and \$hasVc\) \{", r"Install-VcRuntime", r"Invoke-Python \$check", r"if \(\$code -ne 0\) \{ throw")

    def test_two_setup_windows(self):
        self.order(self.main, r"New-Item -ItemType Directory -Force -Path \$Runtime", r"\[IO\.File\]::Open\(\(Join-Path \$Runtime 'setup\.lock'\), 'OpenOrCreate', 'ReadWrite', 'None'\)",
                   r"\$why = \$_\.Exception\.GetBaseException\(\)", r"\(\$why -is \[IO\.IOException\]\) -and \(\(\$why\.HResult -band 0xFFFF\) -eq 32\)\)\) \{ throw \}", r"이미 다른 창에서 설치하고 있어요", r"exit 1", r"Step 1")

    def test_failed_window_left_open(self):
        # 설치하지 못했다는 창은 Enter 를 누를 때까지 남아 있다. 그 창을 둔 채로 다시 실행하라는 대로 하면 설치가 되어야 한다: 쥐고 있던 파일을 먼저 놓는다
        self.order(self.main, r"\ncatch \{", r"if \(\$lock\) \{ try \{ \$lock\.Dispose\(\) \} catch \{ \} \}", r"설치하지 못했어요", r"Read-Host", r"exit 1")

    def test_enter_pressed_while_waiting(self):
        # 멈춘 것 같으면 Enter 를 누르라고 했다. 그 Enter 가 남아 있으면 마지막 글을 읽기도 전에 창이 닫힌다: 기다리기 전에 비운다
        for text in (self.main, self.cohere):
            lines = text.split("\n")
            asks = [i for i, line in enumerate(lines) if line.strip().startswith("Read-Host ")]
            self.assertTrue(asks)
            for i in asks:
                self.assertIn("$Host.UI.RawUI.FlushInputBuffer()", lines[i - 1], lines[i])

    def test_zip_held_by_a_scanner(self):
        self.order(self.main, r"Expand-Archive .*-Force", r"for \(\$i = 1; \$i -le 5; \$i\+\+\) \{", r"try \{ Remove-Item -Path \$zip -Force; break \} catch \{ Start-Sleep -Seconds 1 \}", r"Python 을 풀지 못했어요")

    def test_console_that_was_clicked(self):
        # 윈도우 10 의 검은 창은 안을 누르면 글자를 고르는 중이 되고, 그동안 글자를 찍는 프로그램이 멈춰 선다
        for text in (self.main, self.cohere):
            self.order(text, r"끝날 때까지 이 창을 닫지 마세요", r"창 안을 마우스로 누르면 설치가 멈춰", r"Step 1")


# ---------------------------------------------------------------- 켜기
class Start(unittest.TestCase):
    def setUp(self):
        self.opened, self.told = [], []
        s.PORT_FILE.unlink(missing_ok=True)
        for name, new in (("open_window", self.opened.append), ("monitor", lambda: None), ("ai_status_loop", lambda: None)):
            p = mock.patch.object(s, name, new)
            p.start()
            self.addCleanup(p.stop)

    def other(self, app, port):
        """따로 띄운 진짜 소리글."""
        env = {k: v for k, v in os.environ.items() if not k.startswith("SORIGUL_")}
        proc = subprocess.Popen([sys.executable, "-B", str(app / "sorigul.py"), "--no-browser", "--port", str(port)], env=dict(env, SORIGUL_FAKE="1"),
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(proc.wait)
        self.addCleanup(proc.kill)
        return proc

    def up(self, port):
        for _ in range(100):
            if ping(port):
                return
            time.sleep(0.1)
        self.fail("server did not start")

    def run_main(self, port):
        """main 을 돌려 (돌려준 값, 연 포트들). 연 서버는 바로 닫는다."""
        mine = []

        def serve(server, *a):
            mine.append(server.server_address[1])
            server.server_close()
        with mock.patch.object(s.Server, "serve_forever", serve):
            code = s.main(["--port", str(port)])
        return code, mine

    def test_clicked_twice_while_starting(self):
        # 둘이 함께 켜질 때: 빈 포트인지 물어본 뒤(윈도우에서는 1.5초) 포트를 잡기 전에 다른 소리글이 먼저 잡는다
        port, real, first = free_ports(3), s.already_running, []

        def asked(p):
            got = real(p)
            if not first:
                first.append(p)
                self.other(APP, port)
                self.up(port)
            return got
        make = s.Server.__init__

        def late(server, *a, **k):          # 포트를 먼저 잡아 보는 차례여도, 그 바로 앞에서 다른 소리글이 잡았다
            if not first:
                first.append(0)
                self.other(APP, port)
                self.up(port)
            make(server, *a, **k)
        with mock.patch.object(s, "already_running", asked), mock.patch.object(s.Server, "__init__", late):
            code, mine = self.run_main(port)
        self.assertEqual((code, mine), (0, []))        # 같은 기록을 두 프로그램이 따로 고치지 않는다
        self.assertEqual(self.opened, ["http://127.0.0.1:%d/" % port])

    def test_first_one_has_not_answered_yet(self):
        # 먼저 켜지던 것이 포트만 잡고 아직 답하지 못할 때 (남은 작업 파일을 치우는 중): 조금 기다린다
        port = free_ports(3)
        busy = s.Server(("127.0.0.1", port), s.Handler)
        self.addCleanup(busy.server_close)
        self.addCleanup(busy.shutdown)
        threading.Timer(2.0, busy.serve_forever).start()
        self.assertEqual(self.run_main(port), (0, []))
        self.assertEqual(self.opened, ["http://127.0.0.1:%d/" % port])

    def test_already_open(self):
        port = free_ports(3)
        self.other(APP, port)
        self.up(port)
        self.assertEqual(self.run_main(port), (0, []))
        self.assertEqual(self.opened, ["http://127.0.0.1:%d/" % port])

    def test_open_from_another_folder(self):
        # 한 PC 를 둘이 쓰면(윈도우는 사용자를 바꿔도 앞 사람의 프로그램이 켜져 있다) 같은 포트에 남의 소리글이 있다. 그 창을 열면 남의 기록이 보인다
        app = copy_app("옆 사람")
        port = free_ports(3)
        self.other(app, port)
        self.up(port)
        self.assertEqual(self.run_main(port), (0, [port + 1]))
        self.assertEqual(self.opened, ["http://127.0.0.1:%d/" % (port + 1)])
        self.assertNotIn(str(TMP), json.dumps(ping(port), ensure_ascii=False))      # 어느 폴더인지는 내보내지 않는다

    def test_next_port_after_the_other_folder_left(self):
        # 남의 소리글이 기본 포트를 쓰고 있어서 이쪽은 다음 포트에 켜져 있었는데, 남의 것이 먼저 꺼졌다. 내려 둔 창을 잊고 아이콘을 또 누르면
        # 빈 기본 포트가 바로 잡혀서, 한 폴더에 소리글이 둘 켜진다
        app = copy_app("먼저 쓰던 사람")
        port = free_ports(3)
        theirs = self.other(app, port)
        self.up(port)
        self.other(APP, port)
        self.up(port + 1)
        theirs.kill()
        theirs.wait()
        self.assertEqual(self.run_main(port), (0, []))
        self.assertEqual(self.opened, ["http://127.0.0.1:%d/" % (port + 1)])

    def test_port_file_left_by_a_crash(self):
        # 적어 둔 포트에 아무도 없으면(꺼질 때 지우지 않는다) 여느 때처럼 켜지고, 적어 둔 것을 고친다
        port = free_ports(3)
        s.keep_port(port + 2)
        self.assertEqual(self.run_main(port), (0, [port]))
        self.assertEqual(s.port_kept(), port)

    def test_older_server_without_the_mark(self):
        class Old(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = b'{"app": "sorigul", "version": "1.6.0"}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Old)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        self.assertTrue(s.already_running(srv.server_address[1]))

    def test_no_port_is_told(self):
        # 창 없이(pythonw) 도는 프로그램이 그냥 끝나면 두 번 눌러도 아무 일도 없는 것으로 보인다
        box = mock.Mock()
        import ctypes
        with mock.patch.object(s, "Server", side_effect=PermissionError(13, "forbidden")), mock.patch.object(s, "already_running", lambda p: None), \
                mock.patch.object(ctypes, "windll", types.SimpleNamespace(user32=types.SimpleNamespace(MessageBoxW=box)), create=True), \
                mock.patch.object(s.os, "name", "nt"):
            code = s.main(["--port", "47999"])
        self.assertEqual(code, 1)
        self.assertEqual(box.call_count, 1)
        self.assertIn("켜지 못했어요", box.call_args[0][1])


class Exited(Exception):
    pass


class Sleep(unittest.TestCase):
    """monitor 를 가짜 시계로 돌린다. 창은 살아 있으면 4초마다 묻는다 (index.html 의 poll)."""

    def run_monitor(self, sleeps, seen, bye=None, soft=None):
        """sleeps: sleep 한 번마다 지나간 시간(초)들. 끝까지 켜 있었으면 None, 꺼졌으면 몇 번째였는지."""
        clock = types.SimpleNamespace(now=1_800_000_000.0, n=0)

        def sleep(sec):
            if clock.n >= len(sleeps):
                raise StopIteration
            clock.now += sleeps[clock.n]
            clock.n += 1
            if seen(clock.n):
                s._last_seen = clock.now

        fake = types.SimpleNamespace(sleep=sleep, time=lambda: clock.now, strftime=time.strftime)
        with mock.patch.object(s, "time", fake), mock.patch.object(s, "_last_seen", clock.now), mock.patch.object(s, "_take_at", 0.0), \
                mock.patch.object(s, "_bye_at", None if bye is None else clock.now + bye), mock.patch.object(s.os, "_exit", side_effect=Exited), \
                mock.patch.object(s, "_bye_soft", None if soft is None else clock.now + soft):
            try:
                s.monitor()
            except StopIteration:
                return None
            except Exited:
                return clock.n

    def test_laptop_closed_for_an_hour(self):
        # 깨어나서 창이 다시 묻기 전에 이쪽이 먼저 시계를 보면, 한 시간 동안 창이 없었던 것으로 안다
        for asleep in (31 * 60, 3600, 9 * 3600):
            self.assertIsNone(self.run_monitor([2, 2, asleep, 2, 2], lambda n: n != 3), asleep)

    def test_still_ends_without_a_window(self):
        self.assertEqual(self.run_monitor([2] * 1000, lambda n: False), 901)        # 30분
        self.assertEqual(self.run_monitor([2, 3600] + [2] * 1000, lambda n: False), 903)      # 깨어난 뒤로 30분
        self.assertEqual(self.run_monitor([2] * 20, lambda n: False, bye=0), 4)      # 창을 닫음: 6초 뒤
        self.assertEqual(self.run_monitor([3600, 2], lambda n: False, bye=-1), 1)      # 창을 닫고 바로 잠들었다
        self.assertEqual(self.run_monitor([2] * 200, lambda n: False, soft=0), 76)      # 창 하나를 닫았고 남았다는 창은 묻지 않는다: 150초 뒤
        self.assertIsNone(self.run_monitor([2, 3600, 2, 2], lambda n: False, soft=0))      # 그사이 잠들었던 시간은 세지 않는다


class Awake(unittest.TestCase):
    """윈도우는 프로그램이 계산하느라 바쁜 것은 보지 않고, 키보드와 마우스를 쓴 지 오래되면 PC 를 재운다. 긴 녹음을 걸어 두고 자리를 비우면 거기서 멈춰 선다."""

    def calls(self, steps, name="nt"):
        """steps: 2초마다의 (받아쓰는 중인가, 글을 만드는 중인가). SetThreadExecutionState 를 부른 값들."""
        import ctypes
        call, n = mock.Mock(return_value=1), [0]
        job, ai = types.SimpleNamespace(active=False), types.SimpleNamespace(active=False)

        def sleep(sec):
            if n[0] >= len(steps):
                raise StopIteration
            job.active, ai.active = steps[n[0]]
            n[0] += 1
        fake = types.SimpleNamespace(sleep=sleep, time=lambda: 1_800_000_000.0 + n[0] * 2, strftime=time.strftime)
        with mock.patch.object(s, "time", fake), mock.patch.object(s, "_last_seen", fake.time()), mock.patch.object(s, "_take_at", 0.0), mock.patch.object(s, "_bye_at", None), \
                mock.patch.object(s, "_current", job), mock.patch.object(s, "_ai_job", ai), mock.patch.object(s.os, "name", name), \
                mock.patch.object(ctypes, "windll", types.SimpleNamespace(kernel32=types.SimpleNamespace(SetThreadExecutionState=call)), create=True):
            self.assertRaises(StopIteration, s.monitor)
        return [c[0][0] for c in call.call_args_list]

    def test_while_there_is_work(self):
        idle, hear, write = (False, False), (True, False), (False, True)
        on, off = 0x80000001, 0x80000000            # ES_CONTINUOUS 에 ES_SYSTEM_REQUIRED 를 더한 것, 뺀 것 (화면을 켜 두라는 것은 아니다)
        self.assertEqual(self.calls([idle, hear, hear, write, write, idle, idle]), [on, off])
        self.assertEqual(self.calls([idle, idle]), [])
        self.assertEqual(self.calls([hear, idle], name="posix"), [])


class TwoWindows(unittest.TestCase):
    """내려 둔 창이 있는데 아이콘을 또 누르면 창이 둘이 된다. 가려진 지 5분이 넘은 창은 브라우저가 1분에 한 번만 깨워 주므로,
    다른 창을 닫은 뒤 6초 안에 묻지 못한다. 그래도 그 창을 두고 꺼지면 안 된다."""

    def setUp(self):
        self.srv = s.Server(("127.0.0.1", 0), s.Handler)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)
        self.base = "http://127.0.0.1:%d" % self.srv.server_address[1]
        for name, v in (("_bye_at", None), ("_bye_soft", None), ("_last_seen", time.time()), ("_windows", 0)):
            p = mock.patch.object(s, name, v, create=True)
            p.start()
            self.addCleanup(p.stop)

    def window(self, method="GET"):
        urllib.request.urlopen(urllib.request.Request(self.base + "/", method=method), timeout=5).read()

    def bye(self):
        urllib.request.urlopen(self.base + "/api/bye", data=b"", timeout=5).read()
        return s._bye_at is not None

    def test_other_window_is_still_there(self):
        self.window()
        self.window()
        self.assertFalse(self.bye())
        self.assertTrue(self.bye())        # 마지막 창까지 닫으면 예전처럼 곧 꺼진다

    def test_counted_one_too_many(self):
        # 새로 고침을 잇달아 누르면 화면만 받아 가고 뜨지 못한 창이 세어진다. 창을 닫았는데 남았다는 창이 한 번도 묻지 않으면 없는 창이다
        self.window()
        self.window()
        self.assertFalse(self.bye())
        self.assertIsNotNone(s._bye_soft)
        urllib.request.urlopen(self.base + "/api/state", timeout=5).read()      # 남은 창이 묻는다
        self.assertIsNone(s._bye_soft)

    def test_another_folder_asking_is_not_a_window(self):
        # 다른 폴더의 소리글이 켜지면서 물어본 것으로 이쪽이 꺼지기를 미루면, 창도 없이 기본 포트를 쥐고 남는다
        self.window()
        self.assertTrue(self.bye())
        urllib.request.urlopen(self.base + "/api/ping?home=0123456789abcdef", timeout=5).read()
        self.assertIsNotNone(s._bye_at)
        urllib.request.urlopen(self.base + "/api/ping?home=" + s.home_mark(), timeout=5).read()
        self.assertIsNone(s._bye_at)

    def test_reload_and_odd_orders(self):
        self.window()
        self.window()                      # 새로 고침: 새 화면을 받아 간 뒤에 앞의 화면이 닫힌다고 알리기도 한다
        self.assertFalse(self.bye())
        self.assertTrue(self.bye())
        self.window()                      # 닫고 바로 다시 열었다
        self.assertIsNone(s._bye_at)
        self.assertTrue(self.bye())
        self.assertTrue(self.bye())        # 켜기 전부터 있던 창이 닫히기도 한다: 0 아래로 세지 않는다
        self.window()
        self.window("HEAD")
        self.assertTrue(self.bye())


# ---------------------------------------------------------------- 내려받기
class Tls(unittest.TestCase):
    """윈도우는 믿는 인증 기관을 처음부터 다 갖고 있지 않고, 윈도우에게 물어볼 때 하나씩 받아 둔다. 파이썬은 지금 있는 것만 읽는다.
    그 모습: 파이썬의 기본 목록에는 없는 기관이 만든 https 주소와, 그 기관을 아는 가짜 truststore."""

    @classmethod
    def setUpClass(cls):
        d = TMP / "tls"
        d.mkdir()
        (d / "www").mkdir()
        (d / "www" / "good.exe").write_bytes(b"MZ" + b"\0" * 5000)
        cls.cert = d / "cert.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(d / "key.pem"), "-out", str(cls.cert), "-days", "2",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], check=True, capture_output=True)

        class Quiet(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *a):
                pass

        class Srv(http.server.ThreadingHTTPServer):
            def handle_error(self, *a):         # 믿지 못하겠다며 끊은 연결
                pass
        cls.srv = Srv(("127.0.0.1", 0), lambda *a, **k: Quiet(*a, directory=str(d / "www"), **k))
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(cls.cert), str(d / "key.pem"))
        cls.srv.socket = ctx.wrap_socket(cls.srv.socket, server_side=True, do_handshake_on_connect=False)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = "https://127.0.0.1:%d" % cls.srv.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def windows(self):
        """윈도우인 척: truststore 는 시험 기관을 안다."""
        def context(protocol):
            self.assertEqual(protocol, ssl.PROTOCOL_TLS_CLIENT)
            c = ssl.SSLContext(protocol)
            c.load_verify_locations(str(self.cert))
            return c
        for p in (mock.patch.dict(sys.modules, truststore=types.SimpleNamespace(SSLContext=context)), mock.patch.object(s, "IS_WINDOWS", True),
                  mock.patch.object(s, "OLLAMA_SETUP_MIN_BYTES", 1000)):
            p.start()
            self.addCleanup(p.stop)

    def test_ai_program(self):
        dest = TMP / "tls" / "setup.exe"
        self.windows()
        self.assertEqual(s.download_setup(s.AiInstall("gemma3:4b"), [self.url + "/good.exe"], dest), 5002)

    def test_speaker_models(self):
        import hashlib
        data = b"MZ" + b"\0" * 5000
        h = hashlib.sha256(data).hexdigest()
        f = {"url": self.url + "/good.exe", "sha256": h, "bytes": len(data), "member": "", "out": "m.onnx", "out_sha256": h, "out_bytes": len(data)}
        self.windows()
        with mock.patch.object(s, "spk_dir", lambda: TMP / "tls" / "speakers"):
            s.spk_download(s.SpkInstall(), f, 0)
        self.assertEqual((TMP / "tls" / "speakers" / "m.onnx").read_bytes(), data)

    def test_cloud(self):
        self.windows()
        with mock.patch.object(s, "cloud_base", lambda: self.url):
            self.assertEqual(s.cloud_call(None, "GET", "/nothing", key="k" * 12)[0], 404)      # 답이 왔다

    def test_not_windows_or_no_truststore(self):
        if os.name != "nt":
            self.assertIsNone(s.tls_context())      # 리눅스와 맥은 예전 그대로
        with mock.patch.object(s, "IS_WINDOWS", True), mock.patch.dict(sys.modules, truststore=None):
            self.assertIsNone(s.tls_context())      # 부품이 없으면 예전 그대로 (확인을 빼지 않는다)

    @unittest.skipUnless(importlib.util.find_spec("truststore") and os.name != "nt", "truststore 가 없는 파이썬, 또는 진짜 윈도우 (시험 기관을 윈도우에 넣지 않는다)")
    def test_with_the_real_truststore(self):
        # 진짜 truststore 가 urlopen 과 HTTPSConnection 에 그대로 맞는지 (리눅스에서는 윈도우 대신 SSL_CERT_FILE 의 기관을 본다)
        dest = TMP / "tls" / "real.exe"
        with mock.patch.object(s, "IS_WINDOWS", True), mock.patch.object(s, "OLLAMA_SETUP_MIN_BYTES", 1000), \
                mock.patch.dict(os.environ, SSL_CERT_FILE=str(self.cert)), mock.patch.object(s, "cloud_base", lambda: self.url):
            self.assertEqual(s.download_setup(s.AiInstall("gemma3:4b"), [self.url + "/good.exe"], dest), 5002)
            self.assertEqual(s.cloud_call(None, "GET", "/nothing", key="k" * 12)[0], 404)

    def test_still_refuses_what_nobody_knows(self):
        with mock.patch.object(s, "IS_WINDOWS", True), mock.patch.object(s, "OLLAMA_SETUP_MIN_BYTES", 1000):      # 진짜 truststore (있으면): 이 기관을 모른다
            self.assertRaises(s.UserError, s.download_setup, s.AiInstall("gemma3:4b"), [self.url + "/good.exe"], TMP / "tls" / "no.exe")
        self.assertFalse((TMP / "tls" / "no.exe").exists())


class Held(unittest.TestCase):
    """다 받은 파일을 백신이 살펴보느라 잠깐 쥐고 있으면, 윈도우는 그동안 이름을 바꿔 주지 않는다."""

    def setUp(self):
        self.www = TMP / "held-www"
        self.www.mkdir(exist_ok=True)
        (self.www / "good.exe").write_bytes(b"MZ" + b"\0" * 5000)
        with tarfile.open(str(self.www / "m.tar.bz2"), "w:bz2") as tar:
            info = tarfile.TarInfo("m/model.onnx")
            info.size = 300
            tar.addfile(info, io.BytesIO(b"x" * 300))

        class Quiet(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *a):
                pass
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), lambda *a, **k: Quiet(*a, directory=str(self.www), **k))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        self.url = "http://127.0.0.1:%d/" % srv.server_address[1]
        real, self.tries = os.replace, []

        def replace(a, b):
            self.tries.append(str(b))
            if self.tries.count(str(b)) <= 2:
                raise PermissionError(13, "Access is denied", str(a), 5, str(b))
            return real(a, b)
        p = mock.patch.object(s.os, "replace", replace)
        p.start()
        self.addCleanup(p.stop)

    def test_ai_program(self):
        dest = TMP / "held.exe"
        with mock.patch.object(s, "OLLAMA_SETUP_MIN_BYTES", 1000):
            s.download_setup(s.AiInstall("gemma3:4b"), [self.url + "good.exe"], dest)       # 1GB 를 처음부터 다시 받지 않는다
        self.assertEqual(dest.stat().st_size, 5002)

    def test_speaker_models(self):
        import hashlib
        sha = lambda b: hashlib.sha256(b).hexdigest()       # noqa: E731
        packed, plain = (self.www / "m.tar.bz2").read_bytes(), (self.www / "good.exe").read_bytes()
        files = [{"url": self.url + "m.tar.bz2", "sha256": sha(packed), "bytes": len(packed), "member": "m/model.onnx", "out": "a.onnx", "out_sha256": sha(b"x" * 300), "out_bytes": 300},
                 {"url": self.url + "good.exe", "sha256": sha(plain), "bytes": len(plain), "member": "", "out": "b.onnx", "out_sha256": sha(plain), "out_bytes": len(plain)}]
        d = TMP / "held-speakers"
        with mock.patch.object(s, "spk_dir", lambda: d):
            for f in files:
                s.spk_download(s.SpkInstall(), f, 0)
        self.assertEqual(sorted(p.name for p in d.iterdir()), ["a.onnx", "b.onnx"])


class Clock(unittest.TestCase):
    def test_korean_in_strftime(self):
        # 윈도우의 파이썬은 strftime 의 꼴을 윈도우의 글자판(ANSI)으로 바꾼다. 한국어가 아닌 윈도우(cp1252)에서는 한글이 들어 있으면 오류다
        real = time.strftime

        def strftime(fmt, *a):
            try:
                fmt.encode("cp1252")
            except UnicodeEncodeError:
                raise UnicodeEncodeError("locale", fmt, 9, 11, "encoding error")
            return real(fmt, *a)
        s.WORK_DIR.mkdir(parents=True, exist_ok=True)
        p = s.WORK_DIR / ("a" * 32 + ".live.webm")
        p.write_bytes(b"sound")
        self.addCleanup(p.unlink)
        with mock.patch.object(s.time, "strftime", strftime):
            got = s.lost_live(set(), False)        # 꺼지는 바람에 남은 마이크 녹음: 잃어버리면 안 된다
        self.assertEqual([x["file"] for x in got], [p.name])
        self.assertRegex(got[0]["name"], r"^\d{4}-\d\d-\d\d 녹음\.webm$")


if __name__ == "__main__":
    runner = unittest.TextTestRunner(verbosity=2, stream=sys.stdout)
    res = runner.run(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]))
    failed = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - failed, failed))
    shutil.rmtree(str(TMP), ignore_errors=True)
    sys.exit(1 if failed else 0)
