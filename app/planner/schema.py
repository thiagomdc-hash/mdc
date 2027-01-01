"""Tabelas do Planner. Ficam no mesmo banco do Ponto, sempre com o prefixo `planner_`."""
from __future__ import annotations

import sqlite3

from . import appointments, meetings, routines
from .rules import BIRTHDAY, RESTFUL


SCHEMA = """
CREATE TABLE IF NOT EXISTS planner_settings (
    owner        TEXT PRIMARY KEY,                    -- mesmo dono usado no Ponto: 'google:email'
    first_month  INTEGER NOT NULL DEFAULT 1 CHECK (first_month BETWEEN 1 AND 12),
    week_start   INTEGER NOT NULL DEFAULT 0 CHECK (week_start IN (0, 1))   -- 0 = domingo
);

-- Inclusões já respondidas: um pedido repetido depois de uma resposta perdida não grava de novo.
CREATE TABLE IF NOT EXISTS planner_requests (
    owner       TEXT NOT NULL,
    key         TEXT NOT NULL,                        -- sorteada pela tela
    answer      TEXT NOT NULL,                        -- JSON
    created_at  TEXT NOT NULL,
    PRIMARY KEY (owner, key)
);

CREATE TABLE IF NOT EXISTS planner_types (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    owner     TEXT NOT NULL,
    name      TEXT NOT NULL,
    color     TEXT NOT NULL,
    kind      TEXT CHECK (kind IN ('holiday', 'optional')),                -- controla os feriados automáticos
    position  INTEGER NOT NULL DEFAULT 0,
    pause_routines  INTEGER NOT NULL DEFAULT 0 CHECK (pause_routines IN (0, 1)),  -- os dias deste tipo diminuem a meta das rotinas
    UNIQUE (owner, name)
);

CREATE TABLE IF NOT EXISTS planner_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT NOT NULL,
    type_id     INTEGER REFERENCES planner_types(id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    note        TEXT NOT NULL DEFAULT '',
    start_date  TEXT NOT NULL,                        -- YYYY-MM-DD
    end_date    TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'tbd' CHECK (status IN ('tbd', 'ok', 'cancelled', 'unsure')),
    no_target   INTEGER NOT NULL DEFAULT 0 CHECK (no_target IN (0, 1)),  -- folga: dias sem meta no Ponto
    yearly      INTEGER NOT NULL DEFAULT 0 CHECK (yearly IN (0, 1)),     -- repete todo ano; as datas são as da primeira vez
    CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS planner_idx_events ON planner_events(owner, start_date, end_date);

CREATE TABLE IF NOT EXISTS planner_work_periods (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT NOT NULL,
    name        TEXT NOT NULL,
    start_date  TEXT NOT NULL,
    end_date    TEXT NOT NULL,
    CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS planner_plan_categories (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    owner     TEXT NOT NULL,
    year      INTEGER NOT NULL,
    name      TEXT NOT NULL,
    color     TEXT NOT NULL,
    position  INTEGER NOT NULL DEFAULT 0,
    UNIQUE (owner, year, name)
);

CREATE TABLE IF NOT EXISTS planner_plan_items (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    owner        TEXT NOT NULL,
    category_id  INTEGER NOT NULL REFERENCES planner_plan_categories(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    note         TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'partial', 'stopped', 'done')),  -- 'partial' não é mais gravado (1.7.26)
    start_date   TEXT,
    end_date     TEXT,
    position     INTEGER NOT NULL DEFAULT 0,
    personal     INTEGER NOT NULL DEFAULT 0 CHECK (personal IN (0, 1)),  -- no Ponto, não conta para a empresa
    CHECK ((start_date IS NULL) = (end_date IS NULL) AND (end_date IS NULL OR end_date >= start_date))
);
CREATE INDEX IF NOT EXISTS planner_idx_items ON planner_plan_items(category_id, position);

CREATE TABLE IF NOT EXISTS planner_plan_subitems (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT NOT NULL,
    item_id     INTEGER NOT NULL REFERENCES planner_plan_items(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    start_date  TEXT,
    end_date    TEXT,
    done        INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    position    INTEGER NOT NULL DEFAULT 0,
    note        TEXT NOT NULL DEFAULT '',
    checks      TEXT NOT NULL DEFAULT '[]',  -- [{"text": ..., "done": ...}], na ordem da tela
    CHECK ((start_date IS NULL) = (end_date IS NULL) AND (end_date IS NULL OR end_date >= start_date))
);
CREATE INDEX IF NOT EXISTS planner_idx_subitems ON planner_plan_subitems(item_id, position);
"""


def init(conn: sqlite3.Connection) -> None:
    """Cria o que falta. Só acrescenta tabelas e colunas: nunca toca nas do Ponto."""
    conn.executescript(SCHEMA)
    conn.executescript(meetings.SCHEMA)
    conn.executescript(routines.SCHEMA)
    conn.executescript(appointments.SCHEMA)
    if "pause_routines" not in {c[1] for c in conn.execute("PRAGMA table_info(planner_types)")}:  # banco da 1.7.12 ou anterior
        conn.execute("ALTER TABLE planner_types ADD COLUMN pause_routines INTEGER NOT NULL DEFAULT 0 CHECK (pause_routines IN (0, 1))")
        conn.execute(f"UPDATE planner_types SET pause_routines = 1 WHERE name IN ({', '.join('?' * len(RESTFUL))})", RESTFUL)
    if "no_target" not in {c[1] for c in conn.execute("PRAGMA table_info(planner_events)")}:  # banco da 1.7.3 ou anterior
        conn.execute("ALTER TABLE planner_events ADD COLUMN no_target INTEGER NOT NULL DEFAULT 0 CHECK (no_target IN (0, 1))")
    if "yearly" not in {c[1] for c in conn.execute("PRAGMA table_info(planner_events)")}:  # banco da 1.7.10 ou anterior
        conn.execute("ALTER TABLE planner_events ADD COLUMN yearly INTEGER NOT NULL DEFAULT 0 CHECK (yearly IN (0, 1))")
        # o tipo novo entra uma vez nas contas que já existem; quem excluir não o recebe de volta
        conn.execute("INSERT OR IGNORE INTO planner_types (owner, name, color, position) SELECT s.owner, ?, ?, "
                     "(SELECT COALESCE(MAX(position), -1) + 1 FROM planner_types t WHERE t.owner = s.owner) FROM planner_settings s", BIRTHDAY)
    if "personal" not in {c[1] for c in conn.execute("PRAGMA table_info(planner_plan_items)")}:  # banco da 1.7.6 ou anterior
        conn.execute("ALTER TABLE planner_plan_items ADD COLUMN personal INTEGER NOT NULL DEFAULT 0 CHECK (personal IN (0, 1))")
        if "personal" in {c[1] for c in conn.execute("PRAGMA table_info(planner_plan_categories)")}:  # 1.7.5 e 1.7.6: era da categoria
            conn.execute("UPDATE planner_plan_items SET personal = 1 WHERE category_id IN (SELECT id FROM planner_plan_categories WHERE personal = 1)")
    conn.execute("UPDATE planner_plan_items SET status = 'doing' WHERE status = 'partial'")  # banco da 1.7.26 ou anterior
    have = {c[1] for c in conn.execute("PRAGMA table_info(planner_plan_subitems)")}
    for name, default in (("note", "''"), ("checks", "'[]'")):  # banco da 1.7.1 ou anterior
        if name not in have:
            conn.execute(f"ALTER TABLE planner_plan_subitems ADD COLUMN {name} TEXT NOT NULL DEFAULT {default}")
