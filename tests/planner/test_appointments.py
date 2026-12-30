"""Compromissos criados no Orbita: junto das reuniões, separados por conta, com ou sem calendário ligado."""
import pytest

A = {"title": "Dentista", "place": "Centro", "date": "2026-12-24", "start": "15:00", "end": "16:00"}
BASE = "/api/planner/appointments"


def week(client, start="2026-12-21"):
    return client.get(f"/api/planner/agenda?start={start}").json()


def test_create_change_and_delete_without_a_calendar(client):
    made = client.post(BASE, json=A)
    assert made.status_code == 201 and made.json() == {"id": 1, **A}
    data = week(client)
    assert data["calendar"] is None
    assert data["meetings"] == [{"id": 1, "title": "Dentista", "place": "Centro", "start": "2026-12-24T15:00", "end": "2026-12-24T16:00", "all_day": False}]
    assert client.put(f"{BASE}/1", json={**A, "date": "2026-12-28", "start": "23:00", "end": "00:00"}).status_code == 200
    assert week(client)["meetings"] == []
    assert week(client, "2026-12-28")["meetings"][0]["end"] == "2026-12-29T00:00"
    assert client.delete(f"{BASE}/1").status_code == 200
    assert week(client, "2026-12-28")["meetings"] == [] and client.delete(f"{BASE}/1").status_code == 404


@pytest.mark.parametrize("wrong", [{"end": "15:00"}, {"end": "14:00"}, {"start": "25:00"}, {"date": "2026-02-30"}, {"title": "  "}])
def test_refuses_what_makes_no_sense(client, wrong):
    assert client.post(BASE, json={**A, **wrong}).status_code == 422
    assert week(client)["meetings"] == []


def test_a_repeated_request_records_once(client):
    for _ in range(2):
        assert client.post(BASE, json=A, headers={"Idempotency-Key": "k"}).json()["id"] == 1
    assert len(week(client)["meetings"]) == 1


def test_each_account_has_its_own(main, client, other):
    client.post(BASE, json=A)
    assert week(other)["meetings"] == []
    assert other.put(f"{BASE}/1", json=A).status_code == 404 and other.delete(f"{BASE}/1").status_code == 404
    with main.db() as conn:
        owner = conn.execute("SELECT owner FROM planner_appointments").fetchone()[0]
        main.planner.forget_calendar(conn, owner)  # desligar o Outlook não apaga o que foi criado aqui
        assert conn.execute("SELECT COUNT(*) FROM planner_appointments").fetchone()[0] == 1
        main.planner.forget_appointments(conn, owner)
    assert week(client)["meetings"] == []


def test_goes_and_comes_with_the_export(client, other):
    client.post(BASE, json=A)
    data = client.get("/api/planner/export").json()
    assert data["appointments"] == [A]
    assert other.post("/api/planner/import", json=data).status_code in (200, 201)
    assert week(other)["meetings"][0]["title"] == "Dentista"
    assert other.post("/api/planner/import", json=data).status_code == 409


def test_the_week_brings_the_dates_of_the_year(client):
    for body in ({"title": "Viagem", "start": "2026-12-26", "end": "2027-01-02"}, {"title": "Desistiu", "start": "2026-12-22", "end": "2026-12-22", "status": "cancelled"},
                 {"title": "Ana", "start": "2020-12-23", "end": "2020-12-23", "yearly": True}):
        assert client.post("/api/planner/events", json=body).status_code == 201
    assert [(d["title"], d["start"]) for d in week(client)["dates"]] == [("Ana", "2026-12-23"), ("Viagem", "2026-12-26")]
    assert [d["title"] for d in week(client, "2026-12-28")["dates"]] == ["Viagem"]
