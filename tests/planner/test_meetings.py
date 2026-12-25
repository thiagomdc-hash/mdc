"""Agenda de reuniões: leitura do .ics, link guardado sem voltar pela API e separação entre contas."""
from datetime import date
from zoneinfo import ZoneInfo

import pytest

from app.planner import meetings

URL = "https://outlook.office365.com/owa/calendar/segredo/calendar.ics"
SP = ZoneInfo("America/Sao_Paulo")
ZONE = """BEGIN:VTIMEZONE
TZID:E. South America Standard Time
BEGIN:STANDARD
DTSTART:16010101T000000
TZOFFSETFROM:-0300
TZOFFSETTO:-0300
END:STANDARD
END:VTIMEZONE
"""
BR = "TZID=E. South America Standard Time"


def ics(*events, zone=ZONE):
    body = "".join(f"BEGIN:VEVENT\nDTSTAMP:20261201T000000Z\n{e}\nEND:VEVENT\n" for e in events)
    return f"BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:x\n{zone}{body}END:VCALENDAR\n".replace("\n", "\r\n").encode()


def read(*events, first=date(2026, 12, 21), last=date(2026, 12, 27), **kw):
    return [(r["title"], r["start"], r["end"]) for r in meetings.parse(ics(*events, **kw), first, last, SP)]


def ev(uid, title, start, end, extra=""):
    return f"UID:{uid}\nSUMMARY:{title}\nDTSTART;{BR}:{start}\nDTEND;{BR}:{end}" + (f"\n{extra}" if extra else "")


def test_series_with_a_moved_a_removed_and_a_cancelled_day():
    got = read(
        ev("a", "Alinhamento", "20261102T083000", "20261102T090000", f"RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH\nEXDATE;{BR}:20261222T083000"),
        ev("a", "Alinhamento mais tarde", "20261223T100000", "20261223T103000", f"RECURRENCE-ID;{BR}:20261223T083000"),
        ev("a", "Alinhamento", "20261224T083000", "20261224T090000", f"RECURRENCE-ID;{BR}:20261224T083000\nSTATUS:CANCELLED"))
    assert got == [("Alinhamento", "2026-12-21T08:30", "2026-12-21T09:00"),
                   ("Alinhamento mais tarde", "2026-12-23T10:00", "2026-12-23T10:30")]


def test_every_kind_of_clock_becomes_local_time():
    assert read("UID:1\nSUMMARY:UTC\nDTSTART:20261222T173000Z\nDTEND:20261222T180000Z",
                "UID:2\nSUMMARY:Sem fuso\nDTSTART:20261222T080000\nDTEND:20261222T090000",
                "UID:3\nSUMMARY:Lisboa\nDTSTART;TZID=Europe/Lisbon:20261222T150000\nDTEND;TZID=Europe/Lisbon:20261222T160000",
                ev("4", "Nome do Windows", "20261222T160000", "20261222T170000"), zone="") == [
        ("Sem fuso", "2026-12-22T08:00", "2026-12-22T09:00"), ("Lisboa", "2026-12-22T12:00", "2026-12-22T13:00"),
        ("UTC", "2026-12-22T14:30", "2026-12-22T15:00"), ("Nome do Windows", "2026-12-22T16:00", "2026-12-22T17:00")]


def test_all_day_overnight_and_untitled():
    rows = meetings.parse(ics("UID:1\nSUMMARY:Treinamento\nDTSTART;VALUE=DATE:20261222\nDTEND;VALUE=DATE:20261224",
                              ev("2", "Virada", "20261220T230000", "20261221T010000"), f"UID:3\nDTSTART;{BR}:20261223T090000"),
                          date(2026, 12, 21), date(2026, 12, 27), SP)
    assert [(r["title"], r["start"], r["end"], r["all_day"]) for r in rows] == [
        ("Virada", "2026-12-20T23:00", "2026-12-21T01:00", False), ("Treinamento", "2026-12-22T00:00", "2026-12-24T00:00", True),
        ("Sem título", "2026-12-23T09:00", "2026-12-23T09:00", False)]


def test_place_is_short_and_never_a_link():
    for text, place in {"Reunião do Microsoft Teams": "Teams", "Microsoft Teams Meeting": "Teams", "https://teams.microsoft.com/l/abc": "Teams",
                        "Sala 2; Microsoft Teams Meeting": "Sala 2; Microsoft Teams Meeting", "Sala 2 https://us02web.zoom.us/j/1?pwd=x": "Sala 2",
                        "https://meet.google.com/abc": "Google Meet", "https://exemplo.com/x": "", "": ""}.items():
        assert meetings._place(text) == place


def test_repeating_every_second_does_not_explode():
    assert read(ev("1", "Bomba", "20261222T080000", "20261222T080100", "RRULE:FREQ=SECONDLY")) == [("Bomba", "2026-12-22T08:00", "2026-12-22T08:01")]
    many = ",".join(map(str, range(60)))
    assert len(read(ev("1", "Bomba", "20261222T080000", "20261222T080100", f"RRULE:FREQ=DAILY;BYMINUTE={many};BYSECOND={many}"))) == 6


@pytest.mark.parametrize("url,text", [
    ("http://exemplo.com/a.ics", "https"), ("file:///etc/passwd", "https"), ("https://[", ""), ("https://outlook.office365.com/x/calendar.html", "HTML"),
    ("https://127.0.0.1/a.ics", "endereço"), ("https://169.254.169.254/latest", "endereço")])
def test_bad_links_are_refused_before_any_request(client, monkeypatch, url, text):
    monkeypatch.setattr(meetings._opener, "open", lambda *a, **k: pytest.fail("não podia pedir"))
    r = client.put("/api/planner/calendar", json={"url": url})
    assert r.status_code == 422 and text in str(r.json()["detail"])
    assert client.get("/api/planner/agenda/today").json()["calendar"] is None


def test_redirect_to_the_inside_is_not_followed(monkeypatch):
    seen = []

    def opened(request, timeout):
        seen.append(request.full_url)
        raise meetings.urllib.error.HTTPError(request.full_url, 302, "", {"Location": "https://localhost/x"}, None)
    monkeypatch.setattr(meetings._opener, "open", opened)
    with pytest.raises(meetings.Unavailable):
        meetings.fetch(URL, lambda url: "localhost" not in url)
    assert seen == [URL]


@pytest.fixture()
def feed(monkeypatch):
    """O calendário publicado: troque `body` para mudar a agenda, ou ponha uma exceção."""
    class Feed:
        body = ics(ev("1", "Conversa com cliente", "20261224T143000", "20261224T150000", "LOCATION:Microsoft Teams Meeting"),
                   ev("2", "Semana que vem", "20261229T090000", "20261229T100000"))
        asked = 0
    feed = Feed()

    def fetch(url, is_safe):
        feed.asked += 1
        if isinstance(feed.body, Exception):
            raise feed.body
        return feed.body
    monkeypatch.setattr(meetings, "fetch", fetch)
    return feed


def titles(client, start="2026-12-21", days=7):
    return [m["title"] for m in client.get(f"/api/planner/agenda?start={start}&days={days}").json()["meetings"]]


def test_connect_read_and_disconnect(client, other, feed):
    r = client.put("/api/planner/calendar", json={"url": URL.replace("https", "webcal")})
    assert r.status_code == 200 and r.json()["host"] == "outlook.office365.com" and r.json()["error"] == ""
    today = client.get("/api/planner/agenda/today").json()
    assert today["meetings"] == [{"title": "Conversa com cliente", "place": "Teams", "start": "2026-12-24T14:30", "end": "2026-12-24T15:00", "all_day": False}]
    assert titles(client) == ["Conversa com cliente"] and titles(client, "2026-12-28") == ["Semana que vem"]
    assert [h["name"] for h in client.get("/api/planner/agenda?start=2026-12-21").json()["holidays"]] == ["Natal"]
    # o link não volta em lugar nenhum, e a outra conta não vê nada
    for path in ("agenda/today", "agenda?start=2026-12-21", "year/2026", "export"):
        assert "segredo" not in client.get(f"/api/planner/{path}").text
    assert other.get("/api/planner/agenda?start=2026-12-21").json()["calendar"] is None and titles(other) == []
    # as reuniões não entram nas datas do Planner nem nas metas do Ponto
    assert client.get("/api/planner/year/2026").json()["events"] == []
    assert client.delete("/api/planner/calendar").status_code == 200
    assert client.get("/api/planner/agenda?start=2026-12-21").json()["calendar"] is None and titles(client) == []


def test_a_link_that_fails_keeps_the_one_that_worked(client, feed):
    client.put("/api/planner/calendar", json={"url": URL})
    feed.body = b"<html>entre com a sua conta</html>"
    r = client.put("/api/planner/calendar", json={"url": "https://exemplo.com/outro.ics"})
    assert r.status_code == 422 and ".ics" in r.json()["detail"]
    assert client.get("/api/planner/agenda/today").json()["calendar"]["host"] == "outlook.office365.com" and titles(client)


def test_sync_replaces_and_a_failure_keeps_the_last_copy(main, client, feed):
    client.put("/api/planner/calendar", json={"url": URL})
    feed.body = ics(ev("1", "Mudou", "20261224T160000", "20261224T170000"))
    main.calendars.sync_all()
    assert titles(client) == ["Mudou"]
    feed.body = meetings.Unavailable("O calendário não respondeu.")
    main.calendars.sync_all()
    info = client.get("/api/planner/agenda/today").json()["calendar"]
    assert info["error"] == "O calendário não respondeu." and titles(client) == ["Mudou"]
    feed.body = ics()
    assert client.post("/api/planner/calendar/sync").json()["error"] == "" and titles(client) == []


def test_an_unchanged_calendar_is_not_read_twice(main, client, feed, monkeypatch):
    client.put("/api/planner/calendar", json={"url": URL})
    feed.body = feed.body.replace(b"DTSTAMP:20261201", b"DTSTAMP:20261224")
    monkeypatch.setattr(meetings, "parse", lambda *a: pytest.fail("não precisava abrir"))
    main.calendars.sync_all()
    assert feed.asked == 2 and titles(client) == ["Conversa com cliente"]


def test_disconnecting_while_it_reads_wins(main, client, feed, monkeypatch):
    client.put("/api/planner/calendar", json={"url": URL})

    def fetch(url, is_safe):
        client.delete("/api/planner/calendar")
        return ics(ev("1", "Tarde demais", "20261224T160000", "20261224T170000"))
    monkeypatch.setattr(meetings, "fetch", fetch)
    main.calendars.sync("pin")
    assert titles(client) == []


def test_removing_a_person_forgets_the_calendar(main, other, feed):
    other.put("/api/planner/calendar", json={"url": URL})
    with main.db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM planner_calendars").fetchone()[0] == 1
    main.app.dependency_overrides[main.require_admin] = lambda: "google:adm"
    assert main.app and other.delete("/api/users/b@example.com").status_code == 200
    main.app.dependency_overrides.clear()
    with main.db() as conn:
        assert [conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("planner_calendars", "planner_meetings")] == [0, 0]


def test_needs_login(main):
    from fastapi.testclient import TestClient
    c = TestClient(main.app)
    assert [c.get("/api/planner/agenda/today").status_code, c.put("/api/planner/calendar", json={"url": URL}).status_code] == [401, 401]
