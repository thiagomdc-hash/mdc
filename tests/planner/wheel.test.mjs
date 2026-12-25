import test from "node:test";
import assert from "node:assert/strict";
import { markPath, monthMarks } from "../../app/static/planner/wheel.js";

const ctx = (o = {}) => ({ events: [], holidays: [], workPeriods: [], today: "2026-06-10", ...o });
const days = (marks, kind) => marks.filter((m) => m.kind === kind).map((m) => m.day);
const virada = { id: 7, start: "2026-12-28", end: "2027-01-05" };

test("data que cruza a virada aparece nos dois anos", () => {
  assert.deepEqual(days(monthMarks(2026, 12, ctx({ events: [virada] })), "event"), [28, 29, 30, 31]);
  assert.deepEqual(days(monthMarks(2027, 1, ctx({ events: [virada] })), "event"), [1, 2, 3, 4, 5]);
});

test("prioridade: data, feriado, fim de semana, trabalho, comum", () => {
  const all = ctx({
    events: [{ id: 1, start: "2026-12-05", end: "2026-12-05" }],
    holidays: [{ date: "2026-12-05", name: "x", kind: "holiday" }, { date: "2026-12-25", name: "Natal", kind: "holiday" }],
    workPeriods: [{ start: "2026-12-01", end: "2026-12-31" }],
  });
  const m = monthMarks(2026, 12, all);
  assert.equal(m[4].kind, "event");
  assert.equal(m[4].weekend, true, "sábado com data continua fim de semana");
  assert.equal(m[24].kind, "holiday");
  assert.equal(m[5].kind, "weekend");
  assert.equal(m[0].kind, "work");
  assert.equal(monthMarks(2026, 12, ctx())[0].kind, "plain");
});

test("duas datas no mesmo dia: vale a mais curta", () => {
  const long = { id: 1, start: "2026-12-20", end: "2026-12-31" }, short = { id: 2, start: "2026-12-24", end: "2026-12-24" };
  assert.equal(monthMarks(2026, 12, ctx({ events: [long, short] }))[23].event.id, 2);
});

test("números que ficam no celular", () => {
  const events = [{ id: 1, start: "2026-12-22", end: "2026-12-31" }];
  const keys = (today) => monthMarks(2026, 12, ctx({ events, today })).filter((m) => m.key).map((m) => m.day);
  assert.deepEqual(keys("2026-06-10"), [1, 5, 10, 15, 20, 22, 25, 30, 31]);
  assert.deepEqual(keys("2026-12-24"), [1, 5, 10, 15, 20, 22, 24, 30, 31], "vizinhos de hoje saem");
});

test("cada marca no centro do seu dia, sem encostar na vizinha", () => {
  for (const total of [28, 30, 31]) for (let i = 0; i < total; i++) {
    const d = markPath({ kind: "event", weekend: false }, i, total);
    const p = [...d.matchAll(/-?\d+\.\d+ -?\d+\.\d+/g)].map((m) => m[0].split(" ").map(Number));
    const [x, y] = [0, 1].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);
    const angle = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
    assert.ok(Math.abs(angle - (i + 0.5) * 360 / total) < 0.05, `dia ${i + 1} de ${total}`);
    const width = Math.hypot(p[0][0] - p[3][0], p[0][1] - p[3][1]), inner = Math.hypot(...p[0]);
    assert.ok(width < 2 * inner * Math.sin(Math.PI / total), "menor que o passo");
  }
});
