"""Agentes de IA: chaves por pessoa e o endereço /mcp, só de consulta."""
import json
import sqlite3
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from .test_api import event, item, ok, plan, sub


def make(c, **kw):
    return ok(c.post("/api/agents", json={"name": "Muse", "planner": True, "ponto": False, **kw}), 201)


@pytest.fixture()
def agent(main):
    """Cliente sem login nenhum: um agente só tem a chave."""
    return TestClient(main.app)


def rpc(c, key, method, params=None, **headers):
    body = {"jsonrpc": "2.0", "id": 7, "method": method, "params": params or {}}
    return c.post("/mcp", json=body, headers={"Authorization": f"Bearer {key}", **headers})


def call(c, key, tool, **args):
    out = ok(rpc(c, key, "tools/call", {"name": tool, "arguments": args}))["result"]
    assert json.loads(out["content"][0]["text"]) == out["structuredContent"] if not out.get("isError") else True
    return out


def tools(c, key):
    return [t["name"] for t in ok(rpc(c, key, "tools/list"))["result"]["tools"]]


def test_key_is_shown_once_and_stored_hashed(main, client):
    made = make(client)
    assert made["key"].startswith("orb_") and len(made["key"]) >= 40
    listed = ok(client.get("/api/agents"))
    assert listed == [{"id": made["id"], "name": "Muse", "planner": True, "ponto": False, "propose": False, "last_used": None}]
    with main.db() as conn:
        assert made["key"] not in str([tuple(r) for r in conn.execute("SELECT * FROM agent_keys")])


def test_needs_name_and_something_to_see(client):
    for body in ({"name": " ", "planner": True}, {"name": "Muse"}, {"name": "x" * 41, "planner": True}):
        assert client.post("/api/agents", json=body).status_code == 422
    for _ in range(10):
        make(client)
    assert client.post("/api/agents", json={"name": "Muse", "planner": True}).status_code == 409


def test_only_a_logged_person_manages_keys(main, client, agent):
    key = make(client)["key"]
    for headers in ({}, {"Authorization": "Bearer tok"}, {"Authorization": f"Bearer {key}"}, {"X-API-Key": "tok"}):
        assert agent.get("/api/agents", headers=headers).status_code in (401, 403)
        assert agent.post("/api/agents", json={"name": "x", "planner": True}, headers=headers).status_code in (401, 403)


def test_handshake(client, agent):
    key = make(client)["key"]
    r = ok(rpc(agent, key, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}))
    assert r["id"] == 7 and r["result"]["protocolVersion"] == "2025-06-18"
    assert r["result"]["serverInfo"]["name"] == "Orbita" and "tools" in r["result"]["capabilities"]
    assert ok(rpc(agent, key, "initialize", {"protocolVersion": "1999-01-01"}))["result"]["protocolVersion"] == "2025-11-25"
    note = agent.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"}, headers={"X-API-Key": key})
    assert note.status_code == 202 and note.content == b""
    assert ok(rpc(agent, key, "ping"))["result"] == {}
    assert ok(rpc(agent, key, "nada"))["error"]["code"] == -32601
    assert agent.get("/mcp", headers={"Authorization": f"Bearer {key}"}).status_code == 405
    assert rpc(agent, key, "ping").headers["cache-control"] == "no-store"


@pytest.mark.parametrize("raw", [b"{", b"[]", b"3", b'"x"', b"null", b'{"id":1}', b'{"jsonrpc":"2.0","id":1,"method":5}', b"\xff"])
def test_bad_messages(client, agent, raw):
    key = make(client)["key"]
    r = agent.post("/mcp", content=raw, headers={"Authorization": f"Bearer {key}"})
    assert r.status_code == 400 and r.json()["error"]["code"] in (-32700, -32600)


def test_too_big(client, agent):
    key = make(client)["key"]
    assert agent.post("/mcp", content=b" " * 200_000, headers={"Authorization": f"Bearer {key}"}).status_code == 413


@pytest.mark.parametrize("params", [[], {"name": 3}, {"name": "consultar_datas", "arguments": []}, {}])
def test_bad_params(client, agent, params):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params}
    r = ok(agent.post("/mcp", json=body, headers={"Authorization": f"Bearer {make(client)['key']}"}))
    assert r["error"]["code"] == -32602


def test_scope(client, agent):
    planner, ponto, both = make(client)["key"], make(client, planner=False, ponto=True)["key"], make(client, ponto=True)["key"]
    assert tools(agent, planner) == ["consultar_datas", "consultar_planos"]
    assert tools(agent, ponto) == ["consultar_ponto_do_dia", "consultar_horas"]
    assert tools(agent, both) == tools(agent, planner) + tools(agent, ponto)
    r = ok(rpc(agent, planner, "tools/call", {"name": "consultar_horas", "arguments": {}}))
    assert r["error"]["code"] == -32602 and "result" not in r
    listed = ok(rpc(agent, both, "tools/list"))["result"]["tools"]
    assert all(t["annotations"]["readOnlyHint"] is True and t["inputSchema"]["type"] == "object" for t in listed)


def test_dates(client, agent):
    key = make(client)["key"]
    event(client, title="Viagem", start="2026-12-28", end="2027-01-05", note="de carro", status="unsure")
    event(client, title="Longe", start="2027-08-01", end="2027-08-01")
    ok(client.post("/api/planner/work-periods", json={"name": "Projeto", "start": "2026-12-01", "end": "2026-12-31"}), 201)
    out = call(agent, key, "consultar_datas")["structuredContent"]
    assert (out["hoje"], out["inicio"], out["fim"]) == ("2026-12-24", "2026-12-24", "2027-03-24")
    assert out["datas"] == [{"titulo": "Viagem", "tipo": None, "inicio": "2026-12-28", "fim": "2027-01-05", "recorrencia": "nenhuma",
                             "situacao": "Em dúvida", "observacao": "de carro"}]
    assert out["periodos_de_trabalho"][0]["nome"] == "Projeto"
    assert {"data": "2026-12-25", "nome": "Natal", "facultativo": False} in out["feriados"]
    assert all("2026-12-24" <= h["data"] <= "2027-03-24" for h in out["feriados"])
    assert call(agent, key, "consultar_datas", inicio="2027-08-01", fim="2027-08-01")["structuredContent"]["datas"][0]["titulo"] == "Longe"


def test_plans(client, agent):
    key = make(client)["key"]
    p = plan(client, name="Estudos")
    i = item(client, p, title="Inglês", status="doing", start="2026-12-01", end="2026-12-30", note="todo dia")
    sub(client, i, title="Aula 1", start="2026-12-02", end="2026-12-03", done=True, note="ditado", checks=[{"text": "Ler", "done": True}])
    item(client, p, title="Violão")
    out = call(agent, key, "consultar_planos")["structuredContent"]
    assert out == {"ano": 2026, "categorias": [{"nome": "Estudos", "planos": [
        {"titulo": "Inglês", "situacao": "Andamento", "inicio": "2026-12-01", "prazo": "2026-12-30", "observacao": "todo dia",
         "subitens": [{"titulo": "Aula 1", "feito": True, "inicio": "2026-12-02", "prazo": "2026-12-03",
                       "observacao": "ditado", "checklist": [{"tarefa": "Ler", "feito": True}]}]},
        {"titulo": "Violão", "situacao": "A fazer", "inicio": None, "prazo": None, "observacao": "", "subitens": []}]}]}
    assert call(agent, key, "consultar_planos", ano=2030)["structuredContent"]["categorias"] == []


def test_hours(main, client, agent, monkeypatch):
    key = make(client, planner=False, ponto=True)["key"]
    empty = call(agent, key, "consultar_ponto_do_dia")["structuredContent"]
    assert (empty["data"], empty["situacao"], empty["trabalhado"], empty["marcacoes"]) == ("2026-12-24", "não iniciada", "00:00", [])
    monkeypatch.setattr(main, "now_local", lambda: datetime(2026, 12, 24, 8, 0))
    client.post("/api/action/play")
    monkeypatch.setattr(main, "now_local", lambda: datetime(2026, 12, 24, 12, 0))
    day = call(agent, key, "consultar_ponto_do_dia")["structuredContent"]
    assert (day["situacao"], day["trabalhado"], day["meta"], day["saldo"], day["saida_prevista"]) == ("em andamento", "04:00", "08:00", "-04:00", "16:00")
    assert day["marcacoes"] == [{"tipo": "início", "hora": "08:00"}]
    hours = call(agent, key, "consultar_horas")["structuredContent"]
    assert (hours["inicio"], hours["fim"], hours["trabalhado"], hours["dias_trabalhados"]) == ("2026-12-01", "2026-12-24", "04:00", 1)
    assert hours["banco_de_horas"].startswith("-") and [d["data"] for d in hours["dias"]] == ["2026-12-24"]


@pytest.mark.parametrize("tool,args", [
    ("consultar_datas", {"inicio": "ontem"}), ("consultar_datas", {"inicio": "2026-12-10", "fim": "2026-12-01"}),
    ("consultar_datas", {"inicio": "2020-01-01", "fim": "2026-01-01"}), ("consultar_datas", {"inicio": 5}),
    ("consultar_datas", {"inicio": "9999-12-31"}), ("consultar_planos", {"ano": "x"}), ("consultar_planos", {"ano": True}),
    ("consultar_planos", {"ano": 10**30}), ("consultar_horas", {"inicio": "2026-13-01"}), ("consultar_ponto_do_dia", {"data": "x"})])
def test_bad_arguments_are_explained(client, agent, tool, args):
    out = call(agent, make(client, ponto=True)["key"], tool, **args)
    assert out["isError"] is True and out["content"][0]["text"]


def test_each_person_sees_only_their_own(main, client, other, agent):
    mine, theirs = make(client, ponto=True), make(other, ponto=True)
    event(client, title="Só minha")
    client.post("/api/action/play")
    span = {"inicio": "2026-01-01", "fim": "2026-12-31"}
    assert len(call(agent, mine["key"], "consultar_datas", **span)["structuredContent"]["datas"]) == 1
    assert call(agent, theirs["key"], "consultar_datas", **span)["structuredContent"]["datas"] == []
    assert call(agent, theirs["key"], "consultar_ponto_do_dia")["structuredContent"]["situacao"] == "não iniciada"
    assert [a["id"] for a in ok(other.get("/api/agents"))] == [theirs["id"]]
    assert other.delete(f"/api/agents/{mine['id']}").status_code == 404
    assert rpc(agent, mine["key"], "ping").status_code == 200


def test_reading_never_writes(main, other, agent):
    """Conta que nunca abriu o Planner nem o Ponto: consultar não cria nada, e o banco recusa gravação."""
    key = make(other, ponto=True)["key"]
    rpc(agent, key, "ping")

    def dump():
        conn = sqlite3.connect(main.DB_PATH)
        out = list(conn.iterdump())
        conn.close()
        return out
    before = dump()
    for tool in tools(agent, key):
        call(agent, key, tool)
    assert dump() == before


def test_key_opens_nothing_else(client, agent):
    key = make(client, ponto=True)["key"]
    for path in ("/api/status", "/api/planner/year/2026", "/api/settings", "/api/backup", "/api/me", "/api/report?start=2026-12-01&end=2026-12-02"):
        for headers in ({"Authorization": f"Bearer {key}"}, {"X-API-Key": key}):
            assert agent.get(path, headers=headers).status_code in (401, 403), path
    assert agent.post("/api/action/play", headers={"Authorization": f"Bearer {key}"}).status_code == 401


def test_who_gets_in(main, client, agent):
    ping = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
    r = agent.post("/mcp", json=ping)
    assert r.status_code == 401 and r.headers["www-authenticate"].startswith("Bearer")
    assert client.post("/mcp", json=ping).status_code == 401  # o login do navegador não vale aqui
    assert rpc(agent, "tok", "ping").status_code == 401
    key = make(client)["key"]
    assert agent.post(f"/mcp?token={key}", json=ping).status_code == 401  # na URL a chave iria parar nos registros


def test_switch_off_and_last_use(main, client, agent):
    made = make(client)
    assert rpc(agent, made["key"], "ping").status_code == 200
    assert ok(client.get("/api/agents"))[0]["last_used"] == "2026-12-24T12:00:00"
    ok(client.delete(f"/api/agents/{made['id']}"))
    assert rpc(agent, made["key"], "ping").status_code == 401 and ok(client.get("/api/agents")) == []


def test_losing_access_cuts_the_key(main, client, other, agent):
    key = make(other)["key"]
    owner_api = {"Authorization": "Bearer tok"}
    ok(agent.delete("/api/users/b@example.com", headers=owner_api))
    assert rpc(agent, key, "ping").status_code == 401
    ok(agent.post("/api/users", json={"email": "b@example.com"}, headers=owner_api), 201)
    assert rpc(agent, key, "ping").status_code == 401  # convidar de novo não religa chaves antigas


def test_wrong_keys_are_blocked_but_not_the_right_one(client, agent):
    good = make(client)["key"]
    codes = [rpc(agent, f"orb_errada{n}", "ping").status_code for n in range(25)]
    assert codes[0] == 401 and codes[-1] == 429
    assert rpc(agent, good, "ping").status_code == 200  # agentes de pessoas diferentes saem do mesmo endereço
