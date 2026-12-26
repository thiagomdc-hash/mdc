"""Sugestões dos agentes: eles propõem, a pessoa aprova no Orbita."""
import sqlite3

import pytest

from .test_agents import agent, call, make, rpc, tools  # noqa: F401 (agent é fixture)
from .test_api import event, item, items, ok, plan, sub, year

URL = "/api/agents/suggestions"
NEW = ["propor_nova_data", "propor_mudar_data", "propor_novo_plano", "propor_mudar_plano", "propor_novo_subitem", "propor_mudar_subitem"]


@pytest.fixture()
def key(client):
    return make(client, propose=True)["key"]


def propose(c, key, tool, **args):
    out = call(c, key, tool, **args)
    assert not out.get("isError"), out
    assert "aprov" in out["structuredContent"]["mensagem"]
    return out["structuredContent"]["sugestao"]


def refused(c, key, tool, **args):
    out = call(c, key, tool, **args)
    assert out.get("isError") is True, out
    return out["content"][0]["text"]


def pending(c):
    return ok(c.get(URL))


def approve(c, n, code=200):
    return ok(c.post(f"{URL}/{n}/approve"), code)


def undo(c, n, code=200):
    return ok(c.post(f"{URL}/{n}/undo"), code)


def test_only_with_permission(client, agent):
    plain, writer = make(client)["key"], make(client, propose=True)
    assert writer["propose"] is True
    assert not set(NEW) & set(tools(agent, plain))
    assert tools(agent, writer["key"]) == ["consultar_datas", "consultar_planos", *NEW, "consultar_sugestoes"]
    assert ok(rpc(agent, plain, "tools/call", {"name": NEW[0], "arguments": {"titulo": "x", "inicio": "2027-01-01"}}))["error"]["code"] == -32602
    listed = {t["name"]: t["annotations"] for t in ok(rpc(agent, writer["key"], "tools/list"))["result"]["tools"]}
    assert [listed[n]["readOnlyHint"] for n in ("consultar_datas", *NEW)] == [True] + [False] * 6
    assert client.post("/api/agents", json={"name": "x", "ponto": True, "propose": True}).status_code == 422  # propor exige ver o Planner


def test_ids_only_for_who_proposes(client, agent, key):
    e, p = event(client, start="2026-12-30", end="2026-12-30"), plan(client)
    i = item(client, p)
    s = sub(client, i)
    dates = call(agent, key, "consultar_datas")["structuredContent"]
    plans = call(agent, key, "consultar_planos")["structuredContent"]["categorias"][0]["planos"][0]
    assert (dates["datas"][0]["id"], plans["id"], plans["subitens"][0]["id"]) == (e["id"], i["id"], s["id"])
    assert "Férias" in dates["tipos"]


def test_new_date_waits_for_approval(client, agent, key):
    n = propose(agent, key, "propor_nova_data", titulo="Dentista", inicio="2027-01-12", tipo="prazo", observacao="às 15h")
    assert year(client, 2027)["events"] == []
    assert pending(client) == [{"id": n, "agent": "Muse", "kind": "Nova data", "title": "Dentista", "stale": None, "created_at": "2026-12-24T12:00:00",
                                "rows": [{"label": None, "old": None, "new": "12/01/2027"}, {"label": "Tipo", "old": None, "new": "Prazo"},
                                         {"label": "Observação", "old": None, "new": "às 15h"}]}]
    approve(client, n)
    made = year(client, 2027)["events"][0]
    assert (made["title"], made["start"], made["end"], made["note"], made["status"]) == ("Dentista", "2027-01-12", "2027-01-12", "às 15h", "tbd")
    assert pending(client) == []
    assert ok(client.post(f"{URL}/{n}/approve"), 409)
    assert len(year(client, 2027)["events"]) == 1
    undo(client, n)
    assert year(client, 2027)["events"] == []
    undo(client, n, 409)


def test_change_date(client, agent, key):
    e = event(client, title="Viagem", start="2026-12-28", end="2027-01-05", note="de carro", status="unsure")
    n = propose(agent, key, "propor_mudar_data", id=e["id"], inicio="2026-12-29", situacao="certo")
    got = pending(client)[0]
    assert (got["kind"], got["title"]) == ("Mudar data", "Viagem")
    assert got["rows"] == [{"label": "Data", "old": "28/12/2026 a 05/01/2027", "new": "29/12/2026 a 06/01/2027"},
                           {"label": "Situação", "old": "Em dúvida", "new": "Certo"}]
    approve(client, n)
    assert year(client)["events"] == [{**e, "start": "2026-12-29", "end": "2027-01-06", "status": "ok"}]
    undo(client, n)
    assert year(client)["events"] == [e]


def test_new_plan(client, agent, key):
    p = plan(client, name="Estudos")
    n = propose(agent, key, "propor_novo_plano", categoria="estudos", titulo="Fotografia", inicio="2026-11-05", prazo="2026-12-30",
                subitens=[{"titulo": "Aula 1", "inicio": "2026-11-05", "prazo": "2026-11-06"}, {"titulo": "Aula 2"}])
    got = pending(client)[0]
    assert (got["kind"], got["title"]) == ("Novo plano em Estudos", "Fotografia")
    assert [r["new"] for r in got["rows"]] == ["A fazer", "05/11/2026 a 30/12/2026", "Aula 1 (05/11/2026 a 06/11/2026); Aula 2"]
    approve(client, n)
    assert [(i["title"], [s["title"] for s in i["subitems"]]) for i in items(client)] == [("Fotografia", ["Aula 1", "Aula 2"])]
    undo(client, n)
    assert items(client) == [] and [x["id"] for x in year(client)["plans"]] == [p["id"]]


def test_new_plan_in_new_category(client, agent, key):
    a = propose(agent, key, "propor_novo_plano", categoria="Casa", titulo="Pintar", ano=2027)
    b = propose(agent, key, "propor_novo_plano", categoria="casa", titulo="Jardim", ano=2027)
    assert year(client, 2027)["plans"] == [] and pending(client)[0]["kind"] == "Novo plano em Casa, categoria nova"
    approve(client, a), approve(client, b)
    assert [(p["name"], len(p["items"])) for p in year(client, 2027)["plans"]] == [("Casa", 2)]
    undo(client, a)  # a categoria tem outro plano: fica
    assert [(p["name"], len(p["items"])) for p in year(client, 2027)["plans"]] == [("Casa", 1)]
    c = propose(agent, key, "propor_novo_plano", categoria="Saúde", titulo="Exames", ano=2027)
    approve(client, c), undo(client, c)
    assert [p["name"] for p in year(client, 2027)["plans"]] == ["Casa"]


def test_change_plan(client, agent, key):
    i = item(client, plan(client), title="Ler", start="2026-12-01", end="2026-12-31", note="n")
    sub(client, i, title="Livro 1", start="2026-12-01", end="2026-12-10")
    n = propose(agent, key, "propor_mudar_plano", id=i["id"], prazo="2027-01-31", situacao="Andamento", observacao="n")
    assert pending(client)[0]["rows"] == [{"label": "Prazo", "old": "01/12/2026 a 31/12/2026", "new": "01/12/2026 a 31/01/2027"},
                                          {"label": "Situação", "old": "A fazer", "new": "Andamento"}]
    approve(client, n)
    now = items(client)[0]
    assert (now["title"], now["note"], now["start"], now["end"], now["status"], len(now["subitems"])) == ("Ler", "n", "2026-12-01", "2027-01-31", "doing", 1)
    assert "Livro 1" in refused(agent, key, "propor_mudar_plano", id=i["id"], inicio="2026-12-05")
    assert "Livro 1" in refused(agent, key, "propor_mudar_plano", id=i["id"], prazo=None)
    free = item(client, plan(client, name="Outra"), start="2026-12-01", end="2026-12-31")
    approve(client, propose(agent, key, "propor_mudar_plano", id=free["id"], prazo=None))
    assert [(x["start"], x["end"]) for x in items(client) if x["id"] == free["id"]] == [(None, None)]


def test_subitems(client, agent, key):
    i = item(client, plan(client), title="Inglês")
    n = propose(agent, key, "propor_novo_subitem", plano_id=i["id"], titulo="Aula 1")
    assert (pending(client)[0]["kind"], pending(client)[0]["title"]) == ("Novo subitem em Inglês", "Aula 1")
    approve(client, n)
    s = items(client)[0]["subitems"][0]
    m = propose(agent, key, "propor_mudar_subitem", id=s["id"], feito=True)
    assert pending(client)[0]["rows"] == [{"label": "Feito", "old": "não", "new": "sim"}]
    approve(client, m)
    assert items(client)[0]["subitems"][0]["done"] is True
    undo(client, m), undo(client, n)
    assert items(client)[0]["subitems"] == []


def test_subitem_note_in_topics(client, agent, key):
    s = sub(client, item(client, plan(client)), note="comprar tinta e ligar para o pintor", checks=[{"text": "Medir", "done": True}])
    now = lambda: items(client)[0]["subitems"][0]  # noqa: E731
    n = propose(agent, key, "propor_mudar_subitem", id=s["id"], observacao="• Comprar tinta\n• Ligar para o pintor\n", checklist=["Comprar  tinta", "medir"])
    assert pending(client)[0]["rows"] == [
        {"label": "Observações", "old": "comprar tinta e ligar para o pintor", "new": "• Comprar tinta\n• Ligar para o pintor", "block": True},
        {"label": "Tarefas a acrescentar", "old": None, "new": "• Comprar tinta", "block": True}]
    assert now()["note"] == s["note"]
    approve(client, n)
    assert (now()["note"], now()["title"]) == ("• Comprar tinta\n• Ligar para o pintor", s["title"])
    assert now()["checks"] == [{"text": "Medir", "done": True}, {"text": "Comprar tinta", "done": False}]
    undo(client, n)
    assert (now()["note"], now()["checks"]) == (s["note"], s["checks"])


def test_checklist_never_loses_tasks(client, agent, key):
    s = sub(client, item(client, plan(client)), checks=[{"text": "Medir", "done": True}])
    for tasks in ([], ["MEDIR"]):  # nada de novo: não é uma forma de limpar a lista
        assert "Nada muda" in refused(agent, key, "propor_mudar_subitem", id=s["id"], checklist=tasks)
    assert "lista de textos" in refused(agent, key, "propor_mudar_subitem", id=s["id"], checklist="Pintar")
    assert "lista de textos" in refused(agent, key, "propor_mudar_subitem", id=s["id"], checklist=[{"texto": "Pintar"}])
    assert refused(agent, key, "propor_mudar_subitem", id=s["id"], checklist=["a" * 201]) == "'checklist' passa do limite de 200 letras."
    assert refused(agent, key, "propor_mudar_subitem", id=s["id"], checklist=[" "]) == "'checklist' está vazio ou tem um valor inválido."
    assert refused(agent, key, "propor_mudar_subitem", id=s["id"], checklist=[f"t{n}" for n in range(100)]) == "'checklist' passa do limite de 100."
    assert refused(agent, key, "propor_mudar_subitem", id=s["id"], observacao="a" * 2001) == "'observacao' passa do limite de 2000 letras."
    n = propose(agent, key, "propor_mudar_subitem", id=s["id"], checklist=["Pintar"])
    ok(client.put(f"/api/planner/plan-subitems/{s['id']}", json={"title": s["title"], "checks": [{"text": "Medir", "done": False}]}))
    assert pending(client)[0]["stale"] == "changed"  # a pessoa mexeu na lista: não grava por cima
    approve(client, n, 409)


def test_new_subitems_show_everything(client, agent, key):
    i = item(client, plan(client, name="Casa"))
    n = propose(agent, key, "propor_novo_subitem", plano_id=i["id"], titulo="Pintura", observacao="• Azul", checklist=["Lixar", "Pintar"])
    assert pending(client)[0]["rows"] == [{"label": "Observações", "old": None, "new": "• Azul", "block": True},
                                          {"label": "Checklist", "old": None, "new": "• Lixar\n• Pintar", "block": True}]
    approve(client, n)
    made = items(client)[0]["subitems"][0]
    assert (made["note"], [c["text"] for c in made["checks"]]) == ("• Azul", ["Lixar", "Pintar"])
    propose(agent, key, "propor_novo_plano", titulo="Reforma", categoria="Casa", subitens=[{"titulo": "Sala", "observacao": "• Piso", "checklist": ["Medir"]}, {"titulo": "Cozinha"}])
    rows = pending(client)[0]["rows"]
    assert [(r["label"], r["new"]) for r in rows if r.get("block")] == [("Observações de Sala", "• Piso"), ("Checklist de Sala", "• Medir")]


def test_item_changed_meanwhile(client, agent, key):
    e = event(client, title="Viagem", start="2026-12-28", end="2026-12-28")
    n = propose(agent, key, "propor_mudar_data", id=e["id"], titulo="Praia")
    body = {k: e[k] for k in ("title", "note", "type_id", "start", "end", "status")}
    ok(client.put(f"/api/planner/events/{e['id']}", json={**body, "note": "outra coisa"}))
    assert pending(client)[0]["stale"] is None  # mudou outro campo: a sugestão ainda vale e não o apaga
    ok(client.put(f"/api/planner/events/{e['id']}", json={**body, "title": "Serra", "note": "outra coisa"}))
    assert pending(client)[0]["stale"] == "changed"
    approve(client, n, 409)
    assert year(client)["events"][0]["title"] == "Serra"
    ok(client.put(f"/api/planner/events/{e['id']}", json={**body, "note": "outra coisa"}))
    approve(client, n)
    assert (year(client)["events"][0]["title"], year(client)["events"][0]["note"]) == ("Praia", "outra coisa")
    ok(client.put(f"/api/planner/events/{e['id']}", json={**body, "title": "Lago"}))
    undo(client, n, 409)
    gone = propose(agent, key, "propor_mudar_data", id=e["id"], titulo="x")
    ok(client.delete(f"/api/planner/events/{e['id']}"))
    assert pending(client)[0]["stale"] == "gone"
    approve(client, gone, 409)


def test_refuse_and_history(client, agent, key):
    a = propose(agent, key, "propor_nova_data", titulo="A", inicio="2027-01-01")
    b = propose(agent, key, "propor_nova_data", titulo="B", inicio="2027-01-01")
    c = propose(agent, key, "propor_nova_data", titulo="C", inicio="2027-01-01")
    ok(client.post(f"{URL}/refuse", json={"ids": [a, b]}))
    approve(client, a, 409), approve(client, c), undo(client, a, 409)
    who = ok(client.get("/api/agents"))[0]["id"]
    history = ok(client.get(f"/api/agents/{who}/history"))
    assert [(h["title"], h["status"]) for h in history] == [("C", "approved"), ("B", "refused"), ("A", "refused")]
    seen = call(agent, key, "consultar_sugestoes")["structuredContent"]["sugestoes"]
    assert [(s["sugestao"], s["situacao"]) for s in seen] == [(c, "aprovada"), (b, "recusada"), (a, "recusada")]


def test_repeat_and_limit(client, agent, key):
    first = propose(agent, key, "propor_nova_data", titulo="A", inicio="2027-01-01")
    assert propose(agent, key, "propor_nova_data", titulo="A", inicio="2027-01-01") == first  # o agente repetiu o pedido
    for n in range(49):
        propose(agent, key, "propor_nova_data", titulo=f"B{n}", inicio="2027-01-01")
    assert "50" in refused(agent, key, "propor_nova_data", titulo="Mais uma", inicio="2027-01-01")
    assert len(pending(client)) == 50


@pytest.mark.parametrize("tool,args", [
    ("propor_nova_data", {}), ("propor_nova_data", {"titulo": "x"}), ("propor_nova_data", {"titulo": " ", "inicio": "2027-01-01"}),
    ("propor_nova_data", {"titulo": "x" * 121, "inicio": "2027-01-01"}), ("propor_nova_data", {"titulo": 5, "inicio": "2027-01-01"}),
    ("propor_nova_data", {"titulo": "x", "inicio": "12/01/2027"}), ("propor_nova_data", {"titulo": "x", "inicio": "2027-01-02", "fim": "2027-01-01"}),
    ("propor_nova_data", {"titulo": "x", "inicio": "2027-01-01", "tipo": "Nada"}), ("propor_nova_data", {"titulo": "x", "inicio": "2027-01-01", "situacao": "Feito"}),
    ("propor_nova_data", {"titulo": "x", "inicio": "2027-01-01", "hora": "15h"}), ("propor_nova_data", {"titulo": "x", "inicio": None}),
    ("propor_mudar_data", {"titulo": "x"}), ("propor_mudar_data", {"id": 999, "titulo": "x"}), ("propor_mudar_data", {"id": True, "titulo": "x"}),
    ("propor_mudar_data", {"id": 10**30, "titulo": "x"}), ("propor_mudar_data", {"id": 1}), ("propor_mudar_data", {"id": 1, "titulo": "Consulta"}),
    ("propor_mudar_data", {"id": 1, "fim": None}), ("propor_novo_plano", {"titulo": "x"}), ("propor_novo_plano", {"titulo": "x", "categoria": " "}),
    ("propor_novo_plano", {"titulo": "x", "categoria": "c", "ano": 3000}), ("propor_novo_plano", {"titulo": "x", "categoria": "c", "subitens": "a"}),
    ("propor_novo_plano", {"titulo": "x", "categoria": "c", "subitens": [{"titulo": "s", "prazo": "2026-01-01"}]}),
    ("propor_novo_plano", {"titulo": "x", "categoria": "c", "subitens": ["s"]}), ("propor_novo_subitem", {"plano_id": 7, "titulo": "x"}),
    ("propor_mudar_subitem", {"id": 1, "feito": "sim"})])
def test_wrong_proposals_are_explained(client, agent, key, tool, args):
    event(client)
    text = refused(agent, key, tool, **args)
    assert text and "Traceback" not in text and "validation" not in text and "Input should" not in text
    assert pending(client) == []


def test_other_people(client, other, agent, key):
    e = event(client)
    theirs = make(other, propose=True)["key"]
    refused(agent, theirs, "propor_mudar_data", id=e["id"], titulo="x")
    n = propose(agent, key, "propor_mudar_data", id=e["id"], titulo="x")
    approve(other, n, 404), undo(other, n, 404)
    ok(other.post(f"{URL}/refuse", json={"ids": [n]}))
    who = ok(client.get("/api/agents"))[0]["id"]
    assert pending(other) == [] and len(pending(client)) == 1 and other.get(f"/api/agents/{who}/history").status_code == 404


def test_only_the_person_approves(client, agent, key):
    n = propose(agent, key, "propor_nova_data", titulo="A", inicio="2027-01-01")
    for headers in ({"Authorization": f"Bearer {key}"}, {"X-API-Key": key}, {"Authorization": "Bearer tok"}, {}):
        for path in (f"{URL}/{n}/approve", f"{URL}/{n}/undo", f"{URL}/refuse"):
            assert agent.post(path, json={"ids": [n]}, headers=headers).status_code in (401, 403)
        assert agent.get(URL, headers=headers).status_code in (401, 403)
    assert len(pending(client)) == 1


def test_switching_off_drops_what_was_waiting(client, agent):
    made = make(client, propose=True)
    propose(agent, made["key"], "propor_nova_data", titulo="A", inicio="2027-01-01")
    ok(client.delete(f"/api/agents/{made['id']}"))
    assert pending(client) == []


def test_database_from_the_previous_version(main, client):
    """A 1.5.0 criou agent_keys sem a permissão de propor: as chaves de lá seguem só consultando."""
    conn = sqlite3.connect(main.DB_PATH)
    conn.executescript("""DROP TABLE agent_suggestions; DROP TABLE agent_keys;
        CREATE TABLE agent_keys (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
            planner INTEGER NOT NULL, ponto INTEGER NOT NULL, created_at TEXT NOT NULL, last_used TEXT);
        INSERT INTO agent_keys (owner, name, key_hash, planner, ponto, created_at) VALUES ('google:conta@example.com', 'Antigo', 'h', 1, 0, '2026-12-24T10:00:00');""")
    conn.close()
    main.init_db(), main.init_db()
    assert [(a["name"], a["propose"]) for a in ok(client.get("/api/agents"))] == [("Antigo", False)]


def test_two_screens_open_the_day_together(main, client, monkeypatch):
    """Quem perde a corrida para criar o dia usa o que o outro criou."""
    real = main.get_settings

    def slow(conn, owner):
        with main.db() as rival:
            rival.execute("INSERT OR IGNORE INTO daily_sessions (owner, work_date, status, created_at, updated_at) VALUES (?, '2026-12-24', 'idle', 'x', 'x')", (owner,))
        return real(conn, owner)
    monkeypatch.setattr(main, "get_settings", slow)
    with main.db() as conn:
        assert main.get_or_create_session(conn, "pin", "2026-12-24")["work_date"] == "2026-12-24"
