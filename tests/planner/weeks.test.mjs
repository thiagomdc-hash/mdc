import test from "node:test";
import assert from "node:assert/strict";
import { itemState, subState, weekColors, weekGrid } from "../../app/static/planner/weeks.js";

const TODAY = "2026-12-24";
const sub = (start, end, done = false) => ({ start, end, done });

test("2026 com a semana no domingo tem 53 semanas", () => {
  assert.equal(weekGrid(2026, 0).count, 53);
  assert.equal(weekGrid(2028, 0).count, 54, "bissexto que começa no sábado");
});

test("a cor da semana vem dos subitens", () => {
  const g = weekGrid(2026, 0);
  const item = { status: "partial", start: "2026-08-10", end: "2026-12-28", subitems: [
    sub("2026-08-10", "2026-08-31", true), sub("2026-11-16", "2026-12-18"), sub("2026-12-10", "2026-12-28")] };
  const c = weekColors(item, g, TODAY);
  assert.equal(c.length, 53);
  assert.equal(c[g.of("2026-08-03")], "");
  assert.equal(c[g.of("2026-08-10")], "done");
  assert.equal(c[g.of("2026-12-16")], "late");
  assert.equal(c[g.of(TODAY)], "doing");
  assert.equal(c[52], "next");
  assert.equal(g.of(TODAY), 51);
});

test("item feito fica todo concluído; vencido, todo atrasado", () => {
  const g = weekGrid(2026, 0), item = { status: "done", start: "2026-02-02", end: "2026-02-20", subitems: [sub("2026-02-02", "2026-02-05")] };
  assert.deepEqual([...new Set(weekColors(item, g, TODAY).filter(Boolean))], ["done"]);
  assert.deepEqual([...new Set(weekColors({ ...item, status: "doing", subitems: [] }, g, TODAY).filter(Boolean))], ["late"]);
});

test("situação de item e subitem", () => {
  const item = { status: "doing", start: "2026-12-01", end: "2026-12-23", subitems: [] };
  assert.equal(itemState(item, TODAY), "late");
  assert.equal(itemState({ ...item, end: TODAY }, TODAY), "open", "quem termina hoje não está atrasado");
  assert.equal(subState(item, { start: null, end: null, done: false }, TODAY), "late", "sem prazo próprio, vale o do item");
  assert.equal(subState({ ...item, status: "done" }, sub("2026-12-01", "2026-12-02"), TODAY), "open");
  assert.equal(subState(item, sub("2026-12-01", "2026-12-02", true), TODAY), "done");
});
