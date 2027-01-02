# -*- coding: utf-8 -*-
"""Windows check, run by .github/workflows/windows.yml with the Python that setup.ps1 installed.

The app was started the way a user starts it (the start .bat). This talks to it like the page does:
is it up, does a short recording become a record with its sound kept, and does a second start
find the first one instead of starting another. Prints plain ASCII; texts of the record are not printed.
usage: python win_smoke.py <the Sorigul folder> <a sound file>
"""
import json
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE = Path(sys.argv[1])
SOUND = Path(sys.argv[2])
PORT = 47615
URL = "http://127.0.0.1:%d" % PORT
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
failed = []


def note(kind, text):
    print("::%s title=windows::%s" % (kind, str(text).encode("ascii", "backslashreplace").decode("ascii")[:900]), flush=True)


def check(name, ok, detail=""):
    if ok:
        note("notice", "ok: %s %s" % (name, detail))
    else:
        failed.append(name)
        note("error", "%s FAILED %s" % (name, detail))
    return ok


def call(path, data=None, timeout=30):
    req = urllib.request.Request(URL + path, data=data, method="POST" if data is not None else "GET")
    try:
        with opener.open(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8"))
        except Exception:
            return e.code, {}


def servers():
    """How many pythonw.exe are running (the app is the only thing here that uses it)."""
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq pythonw.exe", "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
    return sum(1 for line in out.splitlines() if line.lower().startswith('"pythonw.exe"'))


def log_tail():
    try:
        lines = (BASE / "runtime" / "log.txt").read_text(encoding="utf-8", errors="replace").splitlines()[-60:]
    except Exception as e:
        lines = ["no log: %r" % e]
    for line in lines:
        print("log | " + line.encode("ascii", "backslashreplace").decode("ascii"), flush=True)


def main():
    ping = None
    for _ in range(90):
        try:
            code, ping = call("/api/ping", timeout=3)
            if code == 200:
                break
        except OSError:
            pass
        time.sleep(1)
    if not check("the app answers after the start file", bool(ping) and ping.get("app") == "sorigul", json.dumps(ping)):
        return
    check("one copy is running", servers() == 1, "pythonw x%d" % servers())
    port_file = BASE / "runtime" / "port"
    check("it wrote down its port", port_file.is_file() and port_file.read_text(encoding="ascii").strip() == str(PORT))

    # a second start: it has to find the first one and leave (it opens one more window, no second copy)
    subprocess.run(["cmd", "/c", str(BASE / "\uc18c\ub9ac\uae00 \uc2dc\uc791.bat")], stdin=subprocess.DEVNULL, timeout=120)
    time.sleep(12)
    check("a second start does not start a second copy", servers() == 1, "pythonw x%d" % servers())

    code, state = call("/api/state")
    check("state", code == 200 and state.get("version") == ping.get("version"), "version %s" % state.get("version"))

    # a short recording, with the engine the installer put in (this downloads the small model)
    q = urllib.parse.urlencode({"name": "\uc2dc\ud5d8 \ub179\uc74c" + SOUND.suffix, "quality": "fast", "lang": "en"})
    code, started = call("/api/start?" + q, data=SOUND.read_bytes(), timeout=120)
    if not check("a recording is taken", code == 200, "%s %s" % (code, json.dumps(started)[:300])):
        return
    status, job, last, seen = "", {}, "", []
    late = time.time() + 25 * 60
    while time.time() < late:
        code, state = call("/api/state")
        job = state.get("job") or {}
        status = job.get("status") or "none"
        if status != last:
            print("job: " + status, flush=True)
            seen.append(status)
            last = status
        # the page in the program's own window takes a finished job off the screen: "none" after work means it ended
        if status in ("done", "error", "cancelled") or (status == "none" and len(seen) > 1):
            break
        time.sleep(2)
    if not check("it is transcribed", status in ("done", "none") and "error" not in seen, "%s %s" % (" > ".join(seen), json.dumps(job)[:500])):
        return
    code, listed = call("/api/records")
    recs = listed.get("records") if isinstance(listed, dict) else listed
    if not check("one record", code == 200 and isinstance(recs, list) and len(recs) == 1, "%s records" % (len(recs) if isinstance(recs, list) else "?")):
        return
    code, rec = call("/api/record?id=" + urllib.parse.quote(recs[0]["id"]))
    rec = rec.get("record", rec)
    script = str(rec.get("script") or "")
    chars = len("".join(script.split()))
    check("the record opens", code == 200 and rec.get("id") == recs[0]["id"] and rec.get("has_segments") is True,
          "%d lines, %d letters, %.1f s, engine %s" % (len(script.splitlines()), chars, rec.get("duration") or 0, rec.get("engine")))
    check("it heard words", chars > 0, "%d letters" % chars)
    kept = [p for p in BASE.rglob(recs[0]["id"] + ".*") if p.suffix.lower() == SOUND.suffix.lower()]
    check("the sound is kept beside the record", len(kept) == 1 and kept[0].stat().st_size == SOUND.stat().st_size, "%d file(s)" % len(kept))
    check("the record file is on disk", any(p.suffix == ".json" for p in BASE.rglob(recs[0]["id"] + ".json")))
    check("still one copy", servers() == 1, "pythonw x%d" % servers())


try:
    main()
except Exception as e:
    failed.append("the check itself")
    note("error", "the check stopped: %r" % (e,))
if failed:
    log_tail()
    sys.exit(1)
print("WINDOWS SMOKE OK", flush=True)
