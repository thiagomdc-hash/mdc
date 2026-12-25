import assert from "node:assert/strict";
import { test } from "node:test";
import "../../app/static/dayline.js";

const at = (t, d = "2026-12-24") => new Date(`${d}T${t.length === 5 ? `${t}:00` : t}`);
const day = (events, target = 480) => ({ target_minutes: target, events: events.map(([event_type, t, d]) => ({ event_type, ts: `${d || "2026-12-24"}T${t}:00` })) });
const clock = (ms) => { const d = new Date(ms); return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":"); };
const line = (...a) => globalThis.dayLine(...a);

test("trabalhando: saída prevista, quanto falta e a pausa no lugar", () => {
  const l = line(day([["start", "08:04"], ["pause", "12:02"], ["resume", "13:01"]]), at("15:12:08"));
  assert.equal(l.state, "working");
  assert.equal(clock(l.start), "08:04"); assert.equal(clock(l.end), "17:03");
  assert.equal(l.left, 111); // minutos, para cima: 01:51
  assert.equal(l.pauses.length, 1);
  const total = 539; // 08:04 a 17:03, em minutos
  assert.ok(Math.abs(l.pauses[0].from - (238 / total) * 100) < 0.01);
  assert.ok(Math.abs(l.pauses[0].to - (297 / total) * 100) < 0.01);
  assert.ok(Math.abs(l.now - (428.13 / total) * 100) < 0.05);
  assert.equal(l.hours.length, 9); // 09:00 a 17:00
});

test("em pausa, a saída anda com o relógio", () => {
  const p = day([["start", "08:00"], ["pause", "12:00"]]);
  assert.equal(clock(line(p, at("12:10")).end), "16:10");
  const l = line(p, at("12:40"));
  assert.equal(clock(l.end), "16:40"); assert.equal(l.left, 240); assert.equal(l.state, "paused");
  assert.equal(l.pauses[0].to, l.now);
});

test("meta cumprida: a linha termina em agora", () => {
  const l = line(day([["start", "08:00"]]), at("16:12"));
  assert.equal(l.state, "done"); assert.equal(l.now, 100); assert.equal(clock(l.end), "16:12"); assert.equal(l.left, 0);
});

test("sem marcação, sem meta e encerrado", () => {
  assert.equal(line(day([]), at("08:00")).state, "empty");
  const free = line(day([["start", "08:00"]], 0), at("10:00"));
  assert.equal(free.state, "free"); assert.equal(free.now, 100); assert.equal(clock(free.end), "10:00");
  const closed = line(day([["start", "08:00"], ["stop", "16:30"]]), at("21:00"));
  assert.equal(closed.state, "closed"); assert.equal(clock(closed.end), "16:30"); assert.equal(closed.now, 100);
});

test("reaberto: o tempo fora fica marcado e não conta como trabalho", () => {
  const l = line(day([["start", "08:00"], ["stop", "12:00"], ["resume", "14:00"]]), at("15:00"));
  assert.equal(clock(l.end), "18:00"); assert.equal(l.left, 180);
  assert.deepEqual(l.pauses.map((p) => [p.from, p.to, p.away]), [[40, 60, true]]);
});

test("jornada que passa da meia-noite fica entre 0 e 100", () => {
  const l = line(day([["start", "22:00"], ["pause", "01:00", "2026-12-25"], ["resume", "02:00", "2026-12-25"]]), at("03:00", "2026-12-25"));
  assert.equal(clock(l.end), "07:00");
  for (const n of [l.now, ...l.hours.map((h) => h.at), ...l.pauses.flatMap((p) => [p.from, p.to])]) assert.ok(n >= 0 && n <= 100, String(n));
  assert.ok(l.now > l.pauses[0].to);
});

test("relógio do aparelho atrasado não quebra a linha", () => {
  const l = line(day([["start", "08:00"]]), at("07:59"));
  assert.equal(l.now, 0); assert.equal(l.left, 480); assert.equal(clock(l.end), "16:00");
});
