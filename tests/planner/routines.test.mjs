/* Rotinas: onde o treino cabe, a fila do aparelho e as telas Hoje e Agenda. */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
await import("../../app/static/routines.js");
const R = globalThis.ROUTINES, NOW = { date: "2026-12-22", min: 14 * 60 + 10 };
const DAY = (n) => `2026-12-${n}`;
const routine = (more = {}) => ({ id: 1, name: "Academia", color: "#7b5a7e", goal: 3, target: 3, minutes: 60, prefer: "any", marks: [], invite: 0, makeup: false, state: "", ...more });
const semana = (items, more = {}) => ({ start: DAY(21), items, off: [], rest: [DAY(25), DAY(26), DAY(27)], leave: null, ...more });
const meet = (day, from, to) => ({ title: "x", place: "", start: `${DAY(day)}T${from}`, end: `${DAY(day)}T${to}`, all_day: false });
const days = (s) => Object.entries(s.days).map(([d, x]) => `${+d.slice(8)} ${R.clock(x.from)}`);
const one = (r, meetings = [], more, now = NOW) => R.suggest(semana([r], more), meetings, now)[1];
beforeEach(() => store.clear());

test("espalha os treinos pela semana, a partir de agora", () => {
  assert.deepEqual(days(one(routine())), ["22 17:00", "24 17:00", "26 08:00"]);
  assert.deepEqual(days(one(routine({ marks: [{ date: DAY(21), start: null, minutes: 60 }] }))), ["23 17:00", "25 08:00"]); // longe do que já fez
  assert.deepEqual(days(one(routine({ target: 0 }))), []);
  assert.deepEqual(R.spread([DAY(22), DAY(23), DAY(24)], 2, []), [DAY(22), DAY(24)]);
  assert.deepEqual(days(one(routine(), [], {}, { date: DAY(28), min: 0 })), []); // semana encerrada
});

test("desvia das reuniões com folga e segue a preferência", () => {
  const at = (r, meetings, more, now) => days(one(routine({ target: 1, ...r }), meetings, more, now))[0];
  assert.equal(at({}, [meet(22, "16:30", "17:00")]), "22 17:15");
  assert.equal(at({}, [meet(22, "18:00", "19:00")]), "22 19:15"); // 17:00 encostaria na reunião das 18h
  assert.equal(at({ prefer: "lunch", minutes: 40 }), "23 12:00");
  assert.equal(at({ prefer: "lunch", minutes: 40 }, [meet(23, "12:00", "12:30")]), "23 12:45");
  assert.equal(at({ prefer: "morning" }), "23 06:00");
  assert.equal(at({}, [], { leave: "18:20" }), "22 18:30");
  assert.equal(at({}, [], { leave: "16:00" }), "22 16:00");
  assert.equal(at({ prefer: "evening" }, [], { leave: "24:00" }), "23 17:00");
  assert.equal(at({}, [{ ...meet(22, "00:00", "00:00"), end: `${DAY(23)}T00:00`, all_day: true }]), "22 17:00"); // dia inteiro não ocupa horário
  assert.equal(at({}, [{ ...meet(22, "16:00", "00:00"), end: `${DAY(23)}T07:00` }]), "23 17:00"); // vira a noite
  assert.equal(at({ prefer: "evening" }, [], {}, { date: DAY(26), min: 0 }), "26 17:00");
  assert.equal(at({}, [], { off: [22, 23].map(DAY) }), "24 17:00");
});

test("duas rotinas não disputam o mesmo horário", () => {
  const s = R.suggest(semana([routine({ target: 1 }), routine({ id: 2, target: 1 })]), [], NOW);
  assert.deepEqual([days(s[1]), days(s[2])], [["22 17:00"], ["22 18:15"]]);
});

test("avisa quando restam poucos dias", () => {
  const sunday = { date: DAY(26), min: 0 };
  assert.equal(one(routine({ target: 2 }), [], {}, sunday).urgent, true); assert.equal(one(routine({ target: 1 }), [], {}, sunday).urgent, false);
  const say = (r, meetings, date = NOW.date, now = NOW, more) => R.detail(r, one(r, meetings, more, now), date, now)[0];
  assert.equal(say(routine({ target: 2 }), [], DAY(26), sunday), "cabe das 08:00 às 09:00, para fechar a semana");
  assert.equal(say(routine(), []), "cabe das 17:00 às 18:00");
  assert.equal(say(routine({ target: 1 }), [meet(22, "14:00", "21:00")]), "sem horário livre hoje");
  assert.equal(say(routine({ target: 2, marks: [{ date: DAY(21), start: null, minutes: 60 }] }), []), "cabe quarta, 17:00 às 18:00");
  assert.equal(say(routine({ target: 1, marks: [{ date: DAY(22), start: "12:10", minutes: 40 }] }), []), "feito hoje, 12:10 às 12:50");
  assert.equal(say(routine({ target: 1, marks: [{ date: DAY(21), start: "12:10", minutes: 40 }] }), []), "meta da semana completa");
  assert.equal(say(routine({ target: 0, state: "off" }), []), "dias de folga: não conta nesta semana");
});

test("a fila guarda o último estado e vale até uma leitura mais nova", async () => {
  const data = { start: DAY(21), items: [routine({ marks: [{ date: DAY(21), start: null, minutes: 60 }] })], off: [], rest: [], leave: null };
  const marks = (at) => R.week(data, DAY(21), at).items[0].marks.map((m) => `${m.date.slice(8)} ${m.start}`);
  R.toggle(R.week(data, DAY(21)), 1, DAY(22), NOW); assert.deepEqual(marks(), ["21 null", "22 13:10"]);
  R.toggle(R.week(data, DAY(21)), 1, DAY(21), NOW); assert.deepEqual(marks(), ["22 13:10"]);
  R.toggle(R.week(data, DAY(21)), 1, DAY(23), NOW); assert.deepEqual(marks(), ["22 13:10"]); // amanhã ainda não
  const calls = [], fetchWas = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("sem rede"); };
    assert.equal((await R.flush([1])).sent, 0); assert.ok(R.waiting(1, DAY(22)));
    globalThis.fetch = async (url, o) => { calls.push(`${o.method} ${url.split("/").slice(4).join("/")} ${o.body || ""}`); return new Response("{}"); };
    assert.equal((await R.flush([9])).sent, 0); // de outra conta: não envia nem apaga
    assert.equal((await R.flush([1])).sent, 2); assert.equal((await R.flush([1])).sent, 0);
    assert.deepEqual(calls, [`PUT 1/marks/${DAY(22)} {"start":"13:10","minutes":60}`, `DELETE 1/marks/${DAY(21)} `]);
    assert.deepEqual(marks(0), ["22 13:10"]); // cópia antiga: continua valendo
    assert.deepEqual(marks(Date.now() + 1000), ["21 null"]); // leitura mais nova manda
    globalThis.fetch = async () => Response.json({ detail: "Esse dia ainda não chegou." }, { status: 422 });
    R.put(1, DAY(22), null); assert.equal((await R.flush([1])).error, "Esse dia ainda não chegou."); assert.ok(!R.waiting(1, DAY(22)));
  } finally { globalThis.fetch = fetchWas; }
});

test("cópia da semana passada ainda serve para marcar", () => {
  const old = { start: DAY(14), items: [routine({ target: 1, state: "off", invite: 2, marks: [{ date: DAY(15), start: null, minutes: 60 }] })], off: [DAY(14)], rest: [], leave: "17:00" };
  const w = R.week(old, DAY(21));
  assert.deepEqual([w.items[0].target, w.items[0].marks, w.items[0].invite, w.items[0].state, w.off, w.leave], [3, [], 0, "", [], null]);
});

test("nomes não viram código", () => {
  const w = semana([routine({ name: "<img src=x onerror=1>" })]);
  assert.doesNotMatch(R.rows(w, R.suggest(w, [], NOW), NOW.date, NOW), /<img/);
});

// ------------------------------------------------------------ telas: terça, 22/12, 14:10
const opts = { skip };
let app, bare;
before(async () => {
  if (skip) return;
  [app, bare] = await Promise.all([start({ now: "2026-12-22T14:10:00" }), start({ now: "2026-12-22T14:10:00" })]);
  await workday(app, "2026-12-22", "start 08:00, pause 12:00, resume 13:00");
  await app.agenda([["2026-12-22", "17:30", "18:00", "Fechamento"], ["2026-12-23", "10:00", "11:00", "Fornecedor"]]);
  const gym = await app.call("POST", "/api/planner/routines", { name: "Academia", color: "#7b5a7e", goal: 3, minutes: 60, prefer: "evening" });
  await app.call("POST", "/api/planner/routines", { name: "Corrida", color: "#2f7480", goal: 2, minutes: 40, prefer: "morning" });
  await app.call("POST", "/api/planner/routines", { name: "Leitura", color: "#a57d2f", goal: 5, minutes: 30, prefer: "evening" });
  await app.call("PUT", `/api/planner/routines/${gym.id}/marks/2026-12-21`, { start: "18:00", minutes: 60 });
});
after(async () => { if (!skip) { await Promise.all([app.stop(), bare.stop()]); await closeBrowser(); } });
const words = (page, sel) => page.$$eval(sel, (all) => all.map((e) => e.textContent.trim()));
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const marks = async (a = app) => (await a.call("GET", "/api/planner/agenda/today")).routines.items[0].marks.map((m) => `${m.date.slice(8)} ${m.start}`);
const touching = (page, sel) => page.evaluate((s) => {
  const all = [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => [e.textContent.slice(0, 20), e.getBoundingClientRect()]);
  return all.flatMap(([a, x], i) => all.slice(i + 1).filter(([, y]) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 0.5 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 0.5).map(([b]) => `${a} / ${b}`));
}, sel);

test("Hoje mostra as rotinas e marca com um toque", opts, async () => {
  for (const width of [1280, 800, 390]) {
    const page = await app.open("#/", { width }); await page.waitForSelector("#rt li");
    assert.deepEqual(await words(page, "#rt li em"), ["1 de 3", "0 de 2", "0 de 5"], `${width}`);
    const said = await words(page, "#rt li small");
    assert.equal(said[0], "cabe quarta, 17:00 às 18:00"); // fez ontem: pula um dia
    assert.equal(said[2], "cabe das 18:15 às 18:45"); // depois da saída e da reunião das 17:30
    assert.ok(await sideways(page) <= 0); assert.deepEqual(await touching(page, ".pt-c section"), []); assert.deepEqual(await touching(page, "#rt button, #rt em"), []);
    const place = await page.evaluate(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return { hero: b("#hero, .pt-h").bottom, rt: b("#rt").top, rn: b("#rn").top, sum: b("#rt + section").bottom }; });
    if (width === 390) assert.ok(place.rt >= place.hero - 1 && place.rt < place.rn); else assert.ok(place.rt >= place.sum - 1);
    assert.deepEqual(page.errors, []); await page.close();
  }
  const page = await app.open("#/", { width: 390 }); await page.waitForSelector("#rt li");
  const sent = page.waitForResponse((r) => r.url().endsWith("/marks/2026-12-22"));
  await page.tap("#rt .rt-c"); await sent;
  assert.deepEqual([(await words(page, "#rt li em"))[0], (await words(page, "#rt li small"))[0], await page.getAttribute("#rt .rt-c", "aria-checked")], ["2 de 3", "feito hoje, 13:10 às 14:10", "true"]);
  assert.deepEqual(await marks(), ["21 18:00", "22 13:10"]);
  await page.tap("#rt .rt-n"); await page.waitForSelector("#rs"); await page.fill("#rs", "12:15"); await page.tap("#f .go");
  await page.waitForFunction(() => /12:15 às 13:15/.test(document.querySelector("#rt").textContent)); assert.deepEqual(await marks(), ["21 18:00", "22 12:15"]);
  const undone = page.waitForResponse((r) => r.request().method() === "DELETE"); await page.tap("#rt .rt-c"); await undone;
  assert.equal((await words(page, "#rt li em"))[0], "1 de 3"); assert.deepEqual(await marks(), ["21 18:00"]); assert.deepEqual(page.errors, []);
});

test("sem internet marca, sobrevive ao recarregar e envia depois", opts, async () => {
  const page = await app.open("#/", { width: 390, workers: "allow" }); await page.waitForSelector("#rt li");
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForFunction(async () => (await caches.match("/routines.js")) && (await caches.match("/app.js")));
  await page.context().setOffline(true);
  await page.tap("#rt .rt-c"); await page.waitForFunction(() => /2 de 3/.test(document.querySelector("#rt").textContent));
  assert.match((await words(page, "#rt li small"))[0], /esperando internet/); assert.deepEqual(await marks(), ["21 18:00"]);
  await page.reload(); await page.waitForSelector("#rt li"); assert.equal((await words(page, "#rt li em"))[0], "2 de 3");
  await page.tap("#rt [data-a=rt-new]"); await page.waitForSelector("#f #ft"); await page.fill("#ft", "Leitura"); await page.tap("#f .go");
  await page.waitForFunction(() => /conexão/i.test(document.querySelector("#f").textContent)); await page.keyboard.press("Escape");
  const sent = page.waitForResponse((r) => r.url().endsWith("/marks/2026-12-22") && r.ok());
  await page.context().setOffline(false); await sent;
  assert.deepEqual(await marks(), ["21 18:00", "22 13:10"]); assert.deepEqual(page.errors, []);
  await app.call("DELETE", "/api/planner/routines/1/marks/2026-12-22");
});

test("Agenda: feito, sugestões, dia escolhido e nada encostado", opts, async () => {
  for (const width of [1280, 800, 390]) {
    const page = await app.open("#/agenda", { width }); await page.waitForSelector(".re-r li");
    assert.ok(await sideways(page) <= 0); assert.deepEqual(await touching(page, ".re-b"), []); assert.deepEqual(await touching(page, ".re-r button, .re-r em"), []);
    assert.equal(await page.locator(".re-c .sg").count(), 1); assert.deepEqual(page.errors, []); await page.close();
  }
  const page = await app.open("#/agenda"); await page.waitForSelector(".re-b.rt");
  assert.deepEqual(await words(page, ".re-b.rt:not(.sg) b"), ["Academia"]); assert.equal(await page.locator(".re-b.sg").count(), 9);
  await page.locator('.re-b.sg[data-v="3|2026-12-22"]').click(); await page.waitForSelector("#f .go"); assert.match(await page.textContent("#f"), /18:15 às 18:45/);
  const read = page.waitForResponse((r) => r.url().endsWith("/3/marks/2026-12-22")); await page.click("#f .go"); await read; await page.waitForSelector('.re-b.rt:not(.sg)[data-v="3|2026-12-22"]');
  const unread = page.waitForResponse((r) => r.request().method() === "DELETE"); await page.click(".re-r li:nth-child(3) .rt-c"); await unread;
  await page.click(".re-r li:first-child .rt-n"); await page.waitForSelector("#rz"); await page.click("#f [data-a=close]"); // sem treino no dia: abre a rotina
  const sent = page.waitForResponse((r) => r.url().endsWith("/marks/2026-12-22")); await page.click(".re-r li:first-child .rt-c"); await sent;
  await page.waitForSelector('.re-b.rt:not(.sg)[data-v="1|2026-12-22"]');
  // desmarcar pela janela e desfazer
  await page.click('.re-b.rt:not(.sg)[data-v="1|2026-12-22"]'); await page.click("#f [data-a=del]");
  await page.waitForSelector('.re-b.rt:not(.sg)[data-v="1|2026-12-22"]', { state: "detached" }); assert.deepEqual(await marks(), ["21 18:00"]);
  await page.click("#toast button"); await page.waitForSelector('.re-b.rt:not(.sg)[data-v="1|2026-12-22"]'); assert.deepEqual(await marks(), ["21 18:00", "22 13:10"]);
  await app.call("DELETE", "/api/planner/routines/1/marks/2026-12-22");
  // dia passado: marca sem horário; dia futuro: não marca
  await page.click(".re-h button >> nth=0"); await page.waitForFunction(() => /segunda, 21/.test(document.querySelector(".re-r h3").textContent));
  await page.click(".re-r li:nth-child(2) .rt-c"); await page.waitForFunction(() => /1 de 2/.test(document.querySelector(".re-r").textContent)); assert.match((await words(page, ".re-r li small"))[1], /feito, sem horário/);
  await page.click(".re-h button >> nth=3"); await page.waitForFunction(() => /quinta, 24/.test(document.querySelector(".re-r h3").textContent)); assert.ok(await page.isDisabled(".re-r .rt-c"));
  assert.deepEqual(page.errors, []); await app.call("DELETE", "/api/planner/routines/2/marks/2026-12-21");
});

test("sem Outlook e sem rotina: cria a primeira e a Agenda funciona", opts, async () => {
  const home = await bare.open("#/"); await home.waitForSelector(".pt-d"); assert.equal(await home.locator("#rt").count(), 0);
  const page = await bare.open("#/agenda", { width: 390 }); await page.waitForSelector(".re-0");
  await page.tap("[data-a=rt-new]"); await page.waitForSelector("#rg"); await page.tap("#f .go"); await page.waitForFunction(() => /Dê um nome/.test(document.querySelector("#f").textContent));
  await page.fill("#ft", "Natação"); await page.selectOption("#rg", "2"); await page.selectOption("#rp", "lunch"); await page.tap("#f .go");
  await page.waitForSelector(".re-r li"); assert.deepEqual(await words(page, ".re-r li em"), ["0 de 2"]); assert.match(await page.textContent(".re-c"), /0 de 2/);
  assert.match(await page.textContent(".re-l"), /Ligar a agenda/); assert.ok(await sideways(page) <= 0);
  await page.tap(".re-r .rt-n"); await page.waitForSelector("#rz"); await page.tap("#f [data-a=del]"); assert.match(await page.textContent("#f"), /sem volta/);
  await page.check("#rz"); await page.tap("#f .go"); await page.waitForSelector(".re-0");
  await page.evaluate(() => { location.hash = "#/ano"; }); await page.waitForSelector("[data-a=settings]"); await page.locator("[data-a=settings]").first().tap(); await page.waitForSelector("[data-a=rt-edit]");
  assert.match(await page.textContent("[data-a=rt-edit]"), /em pausa/); await page.tap("[data-a=rt-edit]"); await page.waitForSelector("#rz");
  await page.tap("#f [data-a=del]"); await page.tap("#f [data-a=del]"); await page.waitForFunction(() => !document.querySelector("dialog[open] #rz"));
  assert.deepEqual((await bare.call("GET", "/api/planner/year/2026")).routines, []); assert.deepEqual(page.errors, []);
});

test("convite para repor aparece em Hoje e soma 1 só nesta semana", opts, async () => {
  const [old] = await Promise.all([start({ now: "2026-12-22T14:10:00", data: { app: "planner", version: 1, settings: { first_month: 1, week_start: 0 }, types: [], events: [], work_periods: [], plans: [],
    routines: [{ name: "Academia", color: "#7b5a7e", goal: 3, minutes: 60, prefer: "any", paused: false, since: "2026-12-07", goals: [{ week: "2026-12-07", goal: 3 }], marks: ["15", "17"].map((d) => ({ date: `2026-12-${d}`, start: null, minutes: 60 })), makeups: [] }] } })]);
  try {
    const page = await old.open("#/", { width: 390 }); await page.waitForSelector(".rt-i"); assert.match(await page.textContent(".rt-i"), /Faltou 1 na semana passada/);
    assert.ok(await sideways(page) <= 0); assert.deepEqual(await touching(page, "#rt button, #rt em, #rt .rt-i>span"), []);
    await page.tap("[data-a=rt-yes]"); await page.waitForFunction(() => /0 de 4/.test(document.querySelector("#rt").textContent)); assert.equal(await page.locator(".rt-i").count(), 0);
    await page.tap("#toast button"); await page.waitForSelector(".rt-i"); await page.tap("[data-a=rt-no]"); await page.waitForSelector(".rt-i", { state: "detached" });
    assert.equal((await words(page, "#rt em"))[0], "0 de 3"); assert.deepEqual(page.errors, []);
  } finally { await old.stop(); }
});
