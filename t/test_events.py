# -*- coding: utf-8 -*-
"""일정 파일(.ics) 시험: 읽기(접힌 줄, 이스케이프, 종일, UTC, 시간대, 되풀이, 빼는 날, 취소, 한도), 다시 가져오기,
할 일의 기한을 날짜로 읽기, 할 일을 일정 파일로 내보내기, 그리고 서버의 /api/events*, /api/record/tasks* 흐름.

시험에 쓰는 일정과 사람 이름은 모두 지어낸 것이다. 이 기기의 시간대는 서울로 고정한다.
쓰는 법: venv/bin/python -I t/test_events.py   (끝에 "RESULT: n passed, m failed")
"""
import datetime
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from unittest import mock

os.environ["TZ"] = "Asia/Seoul"
if hasattr(time, "tzset"):      # 윈도우에는 없다: 거기서는 PC 의 시간대가 서울이어야 한다 (.github/workflows/windows.yml 이 맞춘다)
    time.tzset()
ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-events-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

TODAY = datetime.date(2026, 12, 12)     # 토요일
s.events_today = lambda: TODAY


def ics(*events, head=()):
    """일정마다 줄의 묶음. UID 와 SUMMARY 가 없으면 채운다."""
    out = ["BEGIN:VCALENDAR", "VERSION:2.0"] + list(head)
    for i, ev in enumerate(events):
        ev = list(ev)
        if not any(x.startswith("UID") for x in ev):
            ev.append("UID:u%d@test" % i)
        if not any(x.startswith("SUMMARY") for x in ev):
            ev.append("SUMMARY:화분 모임 %d" % i)
        out += ["BEGIN:VEVENT"] + ev + ["END:VEVENT"]
    return ("\r\n".join(out + ["END:VCALENDAR"]) + "\r\n").encode("utf-8")


def read(*events, **kw):
    return s.read_ics(ics(*events, **kw), TODAY)


def starts(*lines, **kw):
    return sorted(e["start"] for e in read(lines, **kw)["events"])


class Parse(unittest.TestCase):
    def test_folding_even_inside_a_letter(self):
        line = "SUMMARY:아주 긴 이름의 초록 화분 나눔 모임과 물 주기 연습"
        raw = line.encode("utf-8")
        folded = b"\r\n ".join(raw[i:i + 20] for i in range(0, len(raw), 20))      # 글자 가운데에서도 접힌다
        body = ics(["DTSTART:20261212T140000"]).replace("SUMMARY:화분 모임 0".encode("utf-8"), folded)
        self.assertEqual(s.read_ics(body, TODAY)["events"][0]["title"], line[8:])
        self.assertEqual(s.read_ics(body.replace(b"\r\n", b"\n"), TODAY)["events"][0]["title"], line[8:])
        self.assertEqual(s.read_ics(b"\xef\xbb\xbf" + body, TODAY)["events"][0]["title"], line[8:])
        self.assertEqual(s.read_ics(ics(["DTSTART:20261212"]).decode("utf-8").encode("cp949"), TODAY)["events"][0]["title"], "화분 모임 0")

    def test_escapes_people_and_nested_alarm(self):
        e = read(["DTSTART:20261212T140000", "DTEND:20261212T153000", r"SUMMARY:받침\, 흙\; 물 \\ 점검\n둘째 줄", r"LOCATION:3층\, 온실",
                  r"DESCRIPTION:첫 줄\n둘째 줄\, 끝", 'ORGANIZER;CN="한들, 바람":mailto:a@example.com',
                  "ATTENDEE;ROLE=REQ-PARTICIPANT;CN=이하늘;PARTSTAT=ACCEPTED:mailto:b@example.com", "ATTENDEE;CN=이하늘:mailto:b@example.com",
                  "ATTENDEE;CN=noeul@example.com:mailto:noeul@example.com", "ATTENDEE:mailto:nobody@example.com",
                  "ATTENDEE;CUTYPE=ROOM;CN=온실 방:mailto:room@example.com",
                  "BEGIN:VALARM", "DESCRIPTION:알림 글", "SUMMARY:알림 이름", "END:VALARM"])["events"][0]
        self.assertEqual(e["title"], "받침, 흙; 물 \\ 점검 둘째 줄")
        self.assertEqual((e["place"], e["note"]), ("3층, 온실", "첫 줄\n둘째 줄, 끝"))
        self.assertEqual(e["people"], ["한들, 바람", "이하늘", "noeul"])
        self.assertEqual((e["start"], e["end"], e["all_day"]), ("2026-12-12T14:00", "2026-12-12T15:30", False))
        self.assertEqual(len(read(["DTSTART:20261212", "DESCRIPTION:" + "가" * 900])["events"][0]["note"]), 500)

    def test_all_day_duration_and_ends(self):
        def one(*lines):
            e = read(lines)["events"][0]
            return e["start"], e["end"], e["all_day"], s.event_last(e)
        self.assertEqual(one("DTSTART;VALUE=DATE:20261224"), ("2026-12-24", "2026-12-24", True, "2026-12-24"))
        self.assertEqual(one("DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261225"), ("2026-12-24", "2026-12-24", True, "2026-12-24"))
        self.assertEqual(one("DTSTART:20261224", "DTEND:20261227"), ("2026-12-24", "2026-12-26", True, "2026-12-26"))
        self.assertEqual(one("DTSTART:20261224T220000", "DURATION:PT1H30M"), ("2026-12-24T22:00", "2026-12-24T23:30", False, "2026-12-24"))
        self.assertEqual(one("DTSTART:20261224T220000", "DTEND:20261225T000000")[3], "2026-12-24")
        self.assertEqual(one("DTSTART:20261224T220000")[1], "2026-12-24T22:00")
        self.assertEqual(one("DTSTART:20261224T220000", "DTEND:20261224T200000")[1], "2026-12-24T22:00")

    def test_utc_and_zones(self):
        def one(line, head=()):
            r = read([line], head=head)
            return r["events"][0]["start"], r["events"][0]["tz_guess"], r["tz_unknown"]
        self.assertEqual(one("DTSTART:20261212T160000Z"), ("2026-12-13T01:00", False, 0))
        self.assertEqual(one("DTSTART;TZID=Asia/Seoul:20261212T160000"), ("2026-12-12T16:00", False, 0))
        self.assertEqual(one('DTSTART;TZID="Asia/Shanghai":20261212T160000'), ("2026-12-12T17:00", False, 0))
        self.assertEqual(one("DTSTART;TZID=/any.example/x/Asia/Tokyo:20261212T160000"), ("2026-12-12T16:00", False, 0))
        self.assertEqual(one("DTSTART;TZID=Moon/Crater:20261212T160000"), ("2026-12-12T16:00", True, 1))
        # 시간대 자료가 없으면(윈도우 설치판, 웹판) 이 기기의 시각으로 읽고 표시한다. 서울 같은 곳은 그래도 맞다
        with mock.patch.dict(sys.modules, {"zoneinfo": None}):
            self.assertEqual(one("DTSTART;TZID=America/New_York:20261212T160000"), ("2026-12-12T16:00", True, 1))
            self.assertEqual(one("DTSTART;TZID=Asia/Seoul:20261212T160000"), ("2026-12-12T16:00", False, 0))
            own = ["BEGIN:VTIMEZONE", "TZID:Garden Time", "BEGIN:STANDARD", "DTSTART:16010101T000000", "TZOFFSETFROM:+0530", "TZOFFSETTO:+0530",
                   "END:STANDARD", "END:VTIMEZONE"]
            self.assertEqual(one("DTSTART;TZID=Garden Time:20261212T160000", own), ("2026-12-12T19:30", False, 0))
            dst = own[:-1] + ["BEGIN:DAYLIGHT", "TZOFFSETTO:+0630", "END:DAYLIGHT", "END:VTIMEZONE"]
            self.assertEqual(one("DTSTART;TZID=Garden Time:20261212T160000", dst), ("2026-12-12T16:00", True, 1))

    def test_windows_without_zone_data(self):
        """윈도우 설치판: zoneinfo 는 있지만 시간대 자료(tzdata 꾸러미, 시스템의 자료 폴더)가 없다. 새 파이썬에서 그 모습 그대로 읽어 본다."""
        body = ics(["UID:a@test", "DTSTART;TZID=Asia/Seoul:20261212T160000"], ["UID:b@test", "DTSTART;TZID=Korea Standard Time:20261212T160000"],
                   ["UID:c@test", "DTSTART;TZID=Asia/Shanghai:20261212T160000"], ["UID:d@test", "DTSTART:20261212T160000Z"],
                   ["UID:e@test", "DTSTART;TZID=America/New_York:20261212T160000"],
                   ["UID:f@test", "DTSTART;TZID=Asia/Seoul:20261207T090000", "RRULE:FREQ=WEEKLY;COUNT=2"])
        code = """if 1:
            import json, sys
            sys.modules["tzdata"] = None
            sys.path.insert(0, sys.argv[1])
            import zoneinfo
            zoneinfo.reset_tzpath(to=[])
            try:
                zoneinfo.ZoneInfo("Asia/Seoul")
                raise SystemExit("zone data is still there")
            except zoneinfo.ZoneInfoNotFoundError:
                pass
            import datetime, sorigul as s
            r = s.read_ics(sys.stdin.buffer.read(), datetime.date(2026, 12, 12))
            print(json.dumps([sorted([e["uid"][0], e["start"], e["tz_guess"]] for e in r["events"]), r["tz_unknown"]]))
        """
        out = subprocess.run([sys.executable, "-I", "-c", code, str(APP)], input=body, stdout=subprocess.PIPE, timeout=60)
        self.assertEqual(out.returncode, 0)
        self.assertEqual(json.loads(out.stdout), [[
            ["a", "2026-12-12T16:00", False], ["b", "2026-12-12T16:00", False], ["c", "2026-12-12T17:00", False], ["d", "2026-12-13T01:00", False],
            ["e", "2026-12-12T16:00", True], ["f", "2026-12-07T09:00", False], ["f", "2026-12-14T09:00", False]], 1])

    def test_zone_data(self):
        try:
            import zoneinfo
            zoneinfo.ZoneInfo("America/New_York")
        except Exception:
            self.skipTest("이 컴퓨터에 시간대 자료가 없음")
        self.assertEqual(starts("DTSTART;TZID=America/New_York:20261212T200000"), ["2026-12-13T10:00"])
        # 여름 시간으로 바뀌어도 그곳의 아침 9시: 우리 시각은 23시에서 22시로
        got = starts("DTSTART;TZID=America/New_York:20270308T090000", "RRULE:FREQ=WEEKLY;COUNT=2")
        self.assertEqual(got, ["2027-03-08T23:00", "2027-03-15T22:00"])

    def test_daily(self):
        self.assertEqual(starts("DTSTART:20261210T090000", "RRULE:FREQ=DAILY;COUNT=3"), ["2026-12-10T09:00", "2026-12-11T09:00", "2026-12-12T09:00"])
        self.assertEqual(starts("DTSTART:20261210", "RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261215"), ["2026-12-10", "2026-12-12", "2026-12-14"])
        got = starts("DTSTART:20200101T090000", "RRULE:FREQ=DAILY")
        self.assertEqual((got[0], got[-1], len(got)), ("2026-11-12T09:00", "2027-06-10T09:00", 211))      # -30일 ~ +180일
        # 횟수는 창 밖의 때까지 센다: 11월 1일부터 20번이면 11월 20일이 끝
        self.assertEqual(starts("DTSTART:20261101T090000", "RRULE:FREQ=DAILY;COUNT=20")[-1], "2026-11-20T09:00")

    def test_weekly(self):
        self.assertEqual(starts("DTSTART:20261207T090000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4"),
                         ["2026-12-07T09:00", "2026-12-09T09:00", "2026-12-14T09:00", "2026-12-16T09:00"])
        self.assertEqual(starts("DTSTART:20261209T090000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=3"),
                         ["2026-12-09T09:00", "2026-12-14T09:00", "2026-12-16T09:00"])
        self.assertEqual(starts("DTSTART:20261207T090000", "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270104T000000Z"),
                         ["2026-12-07T09:00", "2026-12-21T09:00", "2027-01-04T09:00"])          # UTC 자정 = 서울 9시
        self.assertEqual(starts("DTSTART:20261207T090000", "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270103T235959Z")[-1], "2026-12-21T09:00")
        # 오래전에 시작한 일정: 건너뛰어 세도 횟수가 맞다
        start = datetime.date(2024, 1, 2)       # 화요일
        days = [start + datetime.timedelta(days=i) for i in range(1500) if (start + datetime.timedelta(days=i)).weekday() in (1, 3)]
        n = sum(1 for d in days if d <= datetime.date(2026, 12, 15))
        got = starts("DTSTART:20240102T100000", "RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=%d" % n)
        self.assertEqual((got[0], got[-1]), ("2026-11-12T10:00", "2026-12-15T10:00"))
        # 한 주의 시작: 두 주에 한 번이고 일요일에 시작하는 주면 일요일이 다음 월요일과 같은 주
        self.assertEqual(starts("DTSTART:20261208", "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3;BYDAY=TU,SU;WKST=MO"), ["2026-12-08", "2026-12-13", "2026-12-22"])
        self.assertEqual(starts("DTSTART:20261208", "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3;BYDAY=TU,SU;WKST=SU"), ["2026-12-08", "2026-12-20", "2026-12-22"])

    def test_monthly(self):
        self.assertEqual(starts("DTSTART:20261031T090000", "RRULE:FREQ=MONTHLY;COUNT=4"),       # 31일이 없는 달은 건너뛴다
                         ["2026-12-31T09:00", "2027-01-31T09:00", "2027-03-31T09:00"])
        self.assertEqual(starts("DTSTART:20261215", "RRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;UNTIL=20270415"), ["2026-12-15", "2027-02-15", "2027-04-15"])

    def test_exdate_and_changed_days(self):
        rule = ["DTSTART;TZID=Asia/Seoul:20261207T090000", "RRULE:FREQ=WEEKLY;COUNT=5", "UID:w@test"]
        self.assertEqual(starts(*rule, "EXDATE;TZID=Asia/Seoul:20261214T090000,20261221T090000", "EXDATE:20270104T000000Z"),
                         ["2026-12-07T09:00", "2026-12-28T09:00"])
        self.assertEqual(starts(*rule, "EXDATE;VALUE=DATE:20261214")[1], "2026-12-21T09:00")
        self.assertEqual(starts("DTSTART:20261210", "RRULE:FREQ=DAILY;COUNT=3", "EXDATE;VALUE=DATE:20261211"), ["2026-12-10", "2026-12-12"])
        moved = ["DTSTART:20261215T130000", "RECURRENCE-ID;TZID=Asia/Seoul:20261214T090000", "UID:w@test", "SUMMARY:옮긴 모임"]
        off = ["DTSTART:20261221T090000", "RECURRENCE-ID:20261221T000000Z", "UID:w@test", "STATUS:CANCELLED"]
        r = read(moved, rule, off)
        self.assertEqual(sorted((e["start"], e["title"] == "옮긴 모임") for e in r["events"]),
                         [("2026-12-07T09:00", False), ("2026-12-15T13:00", True), ("2026-12-28T09:00", False), ("2027-01-04T09:00", False)])

    def test_rules_we_do_not_know(self):
        for rule in ("RRULE:FREQ=YEARLY", "RRULE:FREQ=MONTHLY;BYDAY=2TU", "RRULE:FREQ=WEEKLY;BYDAY=MO;BYHOUR=9", "RRULE:FREQ=HOURLY",
                     "RRULE:FREQ=DAILY;INTERVAL=0", "RRULE:nonsense", "RDATE:20261220"):
            r = read(["DTSTART:20261208", rule])
            self.assertEqual(([e["start"] for e in r["events"]], r["skipped_rules"]), (["2026-12-08"], 1), rule)
        r = read(["DTSTART:20200101", "RRULE:FREQ=DAILY;COUNT=3"])
        self.assertEqual((r["events"], r["out_of_range"], r["skipped_rules"]), ([], 1, 0))

    def test_cancelled_bad_and_not_a_calendar(self):
        r = read(["DTSTART:20261208", "STATUS:CANCELLED"], ["DTSTART:99999999"], ["SUMMARY:때가 없음"], ["DTSTART:20261209"])
        self.assertEqual((len(r["events"]), r["cancelled"], r["bad"]), (1, 1, 2))
        for raw, msg in ((b"hello", s.EVENTS_BAD), (b"", s.EVENTS_BAD), (b"\xff\x00\xfe", s.EVENTS_BAD), (ics(), s.EVENTS_EMPTY)):
            with self.assertRaises(s.UserError) as c:
                s.read_ics(raw, TODAY)
            self.assertEqual(str(c.exception), msg)

    def test_repeat_cap_keeps_the_nearest(self):
        r = read(*[["DTSTART:20261212T%02d0000" % h, "RRULE:FREQ=DAILY"] for h in range(8, 12)])
        self.assertEqual((len(r["events"]), r["capped"]), (s.EVENTS_REPEAT_MAX, 181 * 4 - s.EVENTS_REPEAT_MAX))
        self.assertEqual(max(e["start"] for e in r["events"])[:10], "2027-04-15")

    def test_old_start_is_quick(self):
        body = ics(*[["DTSTART:19000101T090000", "RRULE:FREQ=%s" % f] for f in ("DAILY", "WEEKLY", "MONTHLY") * 200])
        t = time.time()
        s.read_ics(body, TODAY)
        self.assertLess(time.time() - t, 10)


class Store(unittest.TestCase):
    def setUp(self):
        s.clear_events()

    def test_import_again_updates(self):
        body = ics(["DTSTART:20261212T140000", "UID:a@test"], ["DTSTART:20261207T090000", "RRULE:FREQ=WEEKLY;COUNT=3", "UID:w@test"])
        r = s.import_events(body)
        self.assertEqual((r["added"], r["updated"], r["removed"], r["total"]), (4, 0, 0, 4))
        self.assertEqual(json.loads(s.EVENTS_PATH.read_text(encoding="utf-8")).keys(), {"events"})
        r = s.import_events(body)
        self.assertEqual((r["added"], r["updated"], r["removed"], r["total"]), (0, 4, 0, 4))
        # 시각을 옮긴 일정은 그 자리에서 바뀌고, 이어 둔 기록은 남는다
        rid = "20261212-140000-abcdef"
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        (s.RECORDS_DIR / (rid + ".json")).write_text("{}", encoding="utf-8")
        a = next(e for e in s.load_events() if e["uid"] == "a@test")
        s.link_event(a["id"], rid)
        r = s.import_events(ics(["DTSTART:20261213T100000", "UID:a@test"], ["DTSTART:20261208T090000", "RRULE:FREQ=WEEKLY;COUNT=2", "UID:w@test"]))
        self.assertEqual((r["added"], r["updated"], r["removed"], r["total"]), (2, 1, 3, 3))
        got = s.events_view("2026-12-13", "2026-12-13")["events"]
        self.assertEqual([(e["id"], e["start"], e["rid"]) for e in got], [(a["id"], "2026-12-13T10:00", rid)])
        (s.RECORDS_DIR / (rid + ".json")).unlink()
        self.assertEqual(s.events_view("2026-12-13", "2026-12-13")["events"][0]["rid"], "")     # 기록을 지우면 보내지 않는다
        # 취소된 때만 온 파일은 그때만 뺀다. 이어 둔 일정은 취소돼도 남긴다
        r = s.import_events(ics(["DTSTART:20261215T090000", "RECURRENCE-ID:20261215T090000", "UID:w@test", "STATUS:CANCELLED"],
                                ["DTSTART:20261213T100000", "UID:a@test", "STATUS:CANCELLED"]))
        self.assertEqual((r["cancelled"], r["removed"], r["total"]), (2, 1, 2))
        self.assertEqual([e["start"] for e in s.load_events()], ["2026-12-08T09:00", "2026-12-13T10:00"])

    def test_past_days_stay_when_the_window_moves(self):
        body = ics(["DTSTART:20261113", "RRULE:FREQ=WEEKLY"])
        s.import_events(body)
        with mock.patch.object(s, "events_today", lambda: TODAY + datetime.timedelta(days=30)):
            r = s.import_events(body)
        self.assertEqual(r["removed"], 0)
        self.assertEqual(s.load_events()[0]["start"], "2026-11-13")

    def test_total_limit_keeps_near_and_linked(self):
        s.import_events(ics(["DTSTART:20200101", "UID:old@test"]))
        far = s.load_events()[0]
        far["rid"] = "20200101-000000-abcdef"
        s._write_list(s.EVENTS_PATH, "events", [far])
        rows = [["DTSTART:%s" % (TODAY + datetime.timedelta(days=i)).strftime("%Y%m%d"), "UID:n%d@test" % i] for i in range(2100)]
        r = s.import_events(ics(*rows))
        self.assertEqual((r["total"], r["dropped"]), (s.EVENTS_KEEP, 101))
        got = s.load_events()
        self.assertEqual((got[0]["uid"], got[1]["start"], got[-1]["uid"]), ("old@test", "2026-12-12", "n1998@test"))

    def test_range_clear_and_broken_file(self):
        s.import_events(ics(["DTSTART:20261210", "DTEND:20261213", "UID:a@test"], ["DTSTART:20261212T230000", "DTEND:20261213T000000", "UID:b@test"],
                            ["DTSTART:20261214", "RRULE:FREQ=DAILY;COUNT=2", "UID:c@test"]))
        day = lambda k: [e["uid"][0] for e in s.events_view(k, k)["events"]]      # noqa: E731
        self.assertEqual([day("2026-12-%02d" % d) for d in range(9, 17)], [[], ["a"], ["a"], ["a", "b"], [], ["c"], ["c"], []])
        self.assertEqual(s.events_view()["total"], 4)
        s.clear_events(uid="c@test")
        s.clear_events(eid=s.load_events()[0]["id"])
        self.assertEqual([e["uid"] for e in s.load_events()], ["b@test"])
        self.assertRaises(KeyError, s.clear_events, "없음")
        self.assertRaises(KeyError, s.link_event, "없음", "")
        s.EVENTS_PATH.write_text("{broken", encoding="utf-8")
        self.assertEqual(s.load_events(), [])
        s.EVENTS_PATH.write_text('{"events": [3, {"id": "x"}]}', encoding="utf-8")
        self.assertEqual(s.load_events(), [])


class Due(unittest.TestCase):
    BASE = datetime.date(2026, 12, 9)       # 수요일

    def check(self, cases, base=None):
        for text, want in cases.items():
            got = s.parse_due(text, base or self.BASE)
            self.assertEqual(got.isoformat() if got else None, want, text)

    def test_dates(self):
        self.check({"12월 24일": "2026-12-24", "12월24일까지": "2026-12-24", "12/24": "2026-12-24", "12/24(목) 오전 10시": "2026-12-24",
                    "2026-12-24": "2026-12-24", "2027.1.5": "2027-01-05", "2027년 1월 5일": "2027-01-05", "12.24": "2026-12-24", "12. 24.(목)": "2026-12-24",
                    "1월 5일": "2027-01-05", "12월 9일": "2026-12-09", "12월 8일": "2027-12-08", "내년 3월 2일": "2027-03-02", "24일까지": "2026-12-24",
                    "3일": "2027-01-03", "다음 달 5일": "2027-01-05", "이번 달 20일": "2026-12-20", "2월 29일": "2028-02-29",
                    "12월 20일~24일": "2026-12-24", "12월 20일 ~ 12월 24일": "2026-12-24", "12월 28일부터 1월 3일": "2027-01-03",
                    "１２월 ２４일": "2026-12-24"})

    def test_relative(self):
        self.check({"금요일까지": "2026-12-11", "금요일": "2026-12-11", "수요일": "2026-12-09", "화요일": "2026-12-15",
                    "다음 주 월요일": "2026-12-14", "다음주 금요일까지": "2026-12-18", "이번 주 금요일": "2026-12-11", "차주 화요일": "2026-12-15",
                    "다다음 주 월요일": "2026-12-21", "오늘": "2026-12-09", "내일까지": "2026-12-10", "모레": "2026-12-11", "내일모레": "2026-12-11",
                    "3일 안에": "2026-12-12", "2주 뒤": "2026-12-23", "일주일 이내": "2026-12-16"})

    def test_not_a_date(self):
        self.check({t: None for t in ("", "-", "미정", "다음 주", "이번 달 말", "연말", "빠른 시일 안에", "즉시", "13월 40일", "2월 30일", "1/2/3", "3일 전", "1일 1회",
                                      "매주 금요일", "지난 금요일", "다음 금요일", "2일차", "3만원", "1분기", "3시까지", "12월 중")})

    def test_rows(self):
        rec = {"id": "20261209-100000-abcdef", "date": "2026-12-09", "title": "화분 회의", "docs": {"tasks": {"text":
               "담당자 | 할 일 | 기한 | 시각\n---|---|---|---\n- 하늘 | ★ **받침** 사기 | 금요일 | [00:30]\n| 노을 | 창고 치우기 | - | - |\n"
               "바람 | 12월 24일까지 견적서 보내기 | - | [01:00]\n미정 | 12월 24일 행사 준비하기 | - | -\n바다 | 5시까지 전화하기 | 조만간 | -\n그냥 줄"}}}
        got = s.dated_tasks(rec)
        self.assertEqual([(x["n"], x["who"], x["what"], x["date"]) for x in got],
                         [(1, "하늘", "받침 사기", "2026-12-11"), (2, "노을", "창고 치우기", ""), (3, "바람", "12월 24일까지 견적서 보내기", "2026-12-24"),
                          (4, "미정", "12월 24일 행사 준비하기", ""), (5, "바다", "5시까지 전화하기", "")])
        rec["date"] = ""                         # 날짜 칸을 비웠으면 만든 날로
        rec["created"] = datetime.datetime(2026, 12, 20, 9).timestamp()
        self.assertEqual(s.dated_tasks(rec)[0]["date"], "2026-12-25")


class Export(unittest.TestCase):
    REC = {"id": "20261209-100000-abcdef", "date": "2026-12-09", "title": "화분, 받침; 회의 \\ 1", "docs": {"tasks": {"text":
           "하늘 | 초록 받침, 큰 것; 작은 것 \\ 모두 아주 넉넉하게 골라서 창고 앞에 차례대로 쌓아 두고 사진 찍어 보내기 | 금요일 | -\n노을 | 물 주기 | - | -\n바람 | 전화하기 | 12/24 | -"}}}

    def test_shape(self):
        raw = s.tasks_ics(self.REC).encode("utf-8")
        self.assertTrue(raw.startswith(b"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Sorigul//") and raw.endswith(b"END:VCALENDAR\r\n"))
        self.assertNotIn(b"\n", raw.replace(b"\r\n", b""))
        lines = raw.split(b"\r\n")
        self.assertLessEqual(max(map(len, lines)), 75)
        self.assertTrue(any(x.startswith(b" ") for x in lines))
        for x in lines:
            x.decode("utf-8")                    # 글자 가운데에서 접지 않는다
        text = raw.decode("utf-8")
        self.assertEqual(text.count("BEGIN:VEVENT"), 2)
        self.assertNotIn("VTODO", text)
        self.assertIn("UID:20261209-100000-abcdef-task-1@sorigul\r\n", text)
        self.assertIn("UID:20261209-100000-abcdef-task-3@sorigul\r\n", text)     # 날짜 없는 일을 건너뛰어도 번호는 그대로
        self.assertIn("DTSTART;VALUE=DATE:20261211\r\nDTEND;VALUE=DATE:20261212\r\n", text)

    def test_round_trip(self):
        got = s.read_ics(s.tasks_ics(self.REC).encode("utf-8"), TODAY)["events"]
        rows = [x for x in s.dated_tasks(self.REC) if x["date"]]
        self.assertEqual([(e["title"], e["start"], e["end"], e["all_day"]) for e in got], [("%s: %s" % (x["who"], x["what"]), x["date"], x["date"], True) for x in rows])
        self.assertEqual(got[0]["note"], "소리글 기록: 화분, 받침; 회의 \\ 1\n적힌 기한: 금요일")


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = TMP / "srv"
        shutil.copytree(APP, cls.home / "Sorigul" / "app", ignore=shutil.ignore_patterns("__pycache__"))
        with socket.socket() as k:
            k.bind(("127.0.0.1", 0))
            port = k.getsockname()[1]
        cls.base = "http://127.0.0.1:%d" % port
        cls.proc = subprocess.Popen([sys.executable, str(cls.home / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=dict(os.environ, SORIGUL_OLLAMA="http://127.0.0.1:9"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                if cls.call("/api/ping")[0] == 200:
                    return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.kill()
        cls.proc.wait()

    @classmethod
    def call(cls, path, body=None, raw=False):
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(cls.base + path, data=body, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                code, head, data = r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            code, head, data = e.code, e.headers, e.read()
        return (code, head, data) if raw else (code, json.loads(data))

    def test_1_import_list_clear(self):
        code, r = self.call("/api/events/import", ics(["DTSTART:20261212T140000", "UID:a@test"], ["DTSTART:20261212", "RRULE:FREQ=YEARLY", "UID:y@test"]))
        self.assertEqual((code, r["ok"], r["added"], r["skipped_rules"], r["total"]), (200, True, 2, 1, 2))
        self.assertTrue((self.home / "Sorigul" / "기록" / "_events.json").is_file())
        code, r = self.call("/api/events?from=2026-12-12&to=2026-12-12")
        self.assertEqual((code, [e["uid"] for e in r["events"]], r["total"], r["max"]), (200, ["y@test", "a@test"], 2, 2000))
        self.assertEqual(self.call("/api/events?from=2026-12-13")[1]["events"], [])
        self.assertEqual(self.call("/api/events?from=2026-13-01")[0], 400)
        self.assertEqual(self.call("/api/events?to=20261212")[0], 400)
        self.assertEqual(self.call("/api/events/import", b"x")[0], 400)
        code, r = self.call("/api/events/import", b"BEGIN:VCALENDAR\n" + b"x" * (2 * 1024 * 1024))
        self.assertEqual((code, r["error"]), (400, s.EVENTS_TOO_BIG))
        self.assertEqual(self.call("/api/events/clear", b"x")[0], 400)
        self.assertEqual(self.call("/api/events/clear", {"id": 3})[0], 400)
        self.assertEqual(self.call("/api/events/clear", {"id": "없음"})[0], 404)
        self.assertEqual(self.call("/api/events/clear", {"uid": "y@test"}), (200, {"ok": True, "total": 1}))
        self.assertEqual(self.call("/api/records")[1]["records"], [])           # 일정 파일은 기록으로 세지 않는다

    def test_2_record_from_an_event(self):
        ev = self.call("/api/events")[1]["events"][0]
        q = urllib.parse.urlencode({"name": "가나다.m4a", "quality": "fast", "title": "화분/받침 모임", "event": ev["id"]})
        self.assertEqual(self.call("/api/start?" + q, (ROOT / "t" / "short.mp3").read_bytes())[0], 200)
        for _ in range(150):
            job = self.call("/api/state")[1]["job"]
            if job["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        self.assertEqual(job["status"], "done")
        rec = self.call("/api/record?id=" + job["record_id"])[1]
        self.assertEqual((rec["title"], rec["filename"]), ("화분/받침 모임", "가나다.m4a"))
        saved = json.loads((self.home / "Sorigul" / "기록" / (job["record_id"] + ".json")).read_text(encoding="utf-8"))
        self.assertEqual(saved["title_by"], "user")
        self.assertEqual(self.call("/api/events")[1]["events"][0]["rid"], job["record_id"])
        type(self).rid = job["record_id"]
        for body, code in (({"id": ev["id"]}, 400), ({"id": ev["id"], "rid": "../x"}, 404), ({"id": "없음", "rid": ""}, 404), ({"id": ev["id"], "rid": ""}, 200)):
            self.assertEqual(self.call("/api/events/link", body)[0], code, body)
        self.assertEqual(self.call("/api/events")[1]["events"][0]["rid"], "")
        self.assertEqual(self.call("/api/events/link", {"id": ev["id"], "rid": self.rid})[0], 200)
        self.assertEqual(self.call("/api/events")[1]["events"][0]["rid"], self.rid)

    def test_3_tasks_file(self):
        u = "?id=" + self.rid
        code, r = self.call("/api/record/tasks/dates" + u)
        self.assertEqual((code, r), (200, {"dated": 0, "undated": 0, "tasks": []}))
        self.assertEqual(self.call("/api/record/tasks.ics" + u)[0], 404)
        self.call("/api/record/save" + u, {"date": "2026-12-09", "docs": {"tasks": "하늘 | 받침 사기 | 금요일 | -\n노을 | 물 주기 | - | -"}})
        r = self.call("/api/record/tasks/dates" + u)[1]
        self.assertEqual((r["dated"], r["undated"], r["tasks"][0]["date"]), (1, 1, "2026-12-11"))
        code, head, data = self.call("/api/record/tasks.ics" + u, raw=True)
        self.assertEqual((code, head["Content-Type"]), (200, "text/calendar; charset=utf-8"))
        self.assertIn("tasks.ics", head["Content-Disposition"])
        self.assertEqual(data.count(b"BEGIN:VEVENT"), 1)
        for p in ("tasks.ics", "tasks/dates"):
            self.assertEqual(self.call("/api/record/%s?id=20200101-000000-000000" % p)[0], 404)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
