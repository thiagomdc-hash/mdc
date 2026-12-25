import test from "node:test";
import assert from "node:assert/strict";
import { rulerRows } from "../../app/static/planner/ruler.js";
import { dayColumns, timelineRows } from "../../app/static/planner/timeline.js";

const ev = (id, start, end = start) => ({ id, start, end });
const flat = (rows) => rows.map((r) => [r.event.id, r.from, r.to, r.style]);

test("régua: barra a partir de 5 dias, nome à esquerda no fim do mês", () => {
  const out = [ev(3, "2026-10-29", "2026-10-31"), ev(2, "2026-10-23", "2026-10-28"), ev(1, "2026-10-12")];
  assert.deepEqual(flat(rulerRows(out, 2026, 10)), [[1, 12, 12, "tag"], [2, 23, 28, "bar"], [3, 29, 31, "tag-left"]]);
  const long = { ...ev(4, "2026-12-24", "2026-12-26"), title: "Visita da família" }, short = { ...ev(5, "2026-12-17"), title: "Consulta" };
  assert.deepEqual(flat(rulerRows([long, short], 2026, 12)), [[5, 17, 17, "tag"], [4, 24, 26, "tag-left"]], "o nome não é cortado na borda");
  const virada = [ev(9, "2026-12-28", "2027-01-05")];
  assert.deepEqual(flat(rulerRows(virada, 2026, 12)), [[9, 28, 31, "tag-left"]]);
  assert.deepEqual(flat(rulerRows(virada, 2027, 1)), [[9, 1, 5, "bar"]]);
});

const short = (rows) => rows.map((r) => (r.kind === "today" ? ["today", r.day] : [r.kind, r.from, r.to]));

test("cronograma: hoje dentro de uma data vem depois dela", () => {
  const rows = timelineRows([ev(1, "2026-09-05", "2026-09-08")], [], 2026, 9, "2026-09-06");
  assert.deepEqual(short(rows), [["free", 1, 4], ["event", 5, 8], ["today", 6], ["free", 9, 30]]);
  assert.equal(rows[0].days, 4);
});

test("cronograma: hoje parte o intervalo livre em dois", () => {
  const rows = timelineRows([ev(1, "2026-09-20")], [], 2026, 9, "2026-09-10");
  assert.deepEqual(short(rows), [["free", 1, 9], ["today", 10], ["free", 11, 19], ["event", 20, 20], ["free", 21, 30]]);
});

test("cronograma: mês vazio, feriado junto da data e data do mês anterior", () => {
  assert.deepEqual(short(timelineRows([], [], 2027, 3, "2026-12-24")), [["free", 1, 31]]);
  const natal = [{ date: "2026-12-25", name: "Natal", kind: "holiday" }];
  const same = timelineRows([ev(1, "2026-12-25")], natal, 2026, 12, "2026-01-01").filter((r) => r.kind !== "free");
  assert.equal(same.length, 1);
  assert.equal(same[0].holiday, "Natal");
  const apart = timelineRows([ev(1, "2026-12-24", "2026-12-26")], natal, 2026, 12, "2026-01-01").filter((r) => r.kind !== "free");
  assert.deepEqual(apart.map((r) => r.kind), ["event", "holiday"]);
  assert.equal(timelineRows([ev(1, "2026-08-28", "2026-09-03")], [], 2026, 9, "2026-01-01")[0].from, 1);
});

test("grade dos dias", () => {
  const nov = [{ date: "2026-11-15", name: "República", kind: "holiday" }], cinzas = [{ date: "2026-02-18", name: "Cinzas", kind: "optional" }];
  const cols = dayColumns([ev(1, "2026-11-03", "2026-11-04")], nov, 2026, 11, "2026-11-10");
  assert.equal(cols[14].kind, "holiday");
  assert.equal(cols[13].kind, "weekend");
  assert.deepEqual(cols.filter((c) => c.marked).map((c) => c.day), [3, 4, 15]);
  assert.deepEqual(cols.filter((c) => c.today).map((c) => c.day), [10]);
  const fev = dayColumns([], cinzas, 2026, 2, "2026-11-10");
  assert.equal(fev.length, 28);
  assert.equal(fev[17].kind, "work");
});
