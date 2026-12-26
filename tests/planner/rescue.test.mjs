/* Falhas achadas na varredura: jornada esquecida aberta e fila do aparelho quando outra conta entra. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

const opts = { skip };
after(closeBrowser);
const alone = async (now, run) => { const app = await start({ now }); try { await run(app); } finally { await app.stop(); } };
const until = async (check, what) => { for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };
const DAY = "/api/day/2026-12-18";
const add = (a, event_type, time) => a.call("POST", `${DAY}/events`, { event_type, time });
const enter = async (page, a, cookie) => { await page.context().clearCookies(); if (cookie) await page.context().addCookies([{ name: "ponto_session", value: cookie, url: a.base }]); };

for (const width of [1280, 390]) test(`jornada esquecida pede a hora em que terminou (${width} px)`, opts, () => alone("2026-12-21T08:00:00", async (a) => {
  await add(a, "start", "08:00");
  const page = await a.open("", { width }); await page.waitForSelector("#ask-end");
  assert.match(await page.textContent("#alerts"), /sexta, 18 de dezembro ficou aberta/);
  assert.match(await page.textContent("#hd"), /Ficou aberta/); assert.doesNotMatch(await page.textContent("body"), /ir embora|Trabalhando(?! em)/);
  assert.ok(await page.isDisabled("#b-pause") && await page.isDisabled("#b-play"));
  await page.click("#b-stop"); await page.waitForSelector("#end-form");
  assert.equal(await page.inputValue("#end-form [name=time]"), "16:00"); // 8 h de meta
  await page.fill("#end-form [name=time]", "07:30"); await page.click("#end-save");
  assert.match(await page.textContent("#end-err"), /depois da última marcação, às 08:00/);
  await page.selectOption("#end-form [name=day]", "2026-12-19"); await page.fill("#end-form [name=time]", "01:30"); await page.click("#end-save");
  await until(async () => (await a.call("GET", DAY)).state === "closed", "não encerrou");
  const day = await a.call("GET", DAY); assert.deepEqual([day.worked_seconds, day.events.at(-1).source], [17.5 * 3600, "manual"]);
  await page.waitForSelector("#b-play:enabled"); assert.equal(await page.textContent("#b-play"), "Iniciar");
  assert.deepEqual(await a.call("GET", "/api/conflicts"), []); assert.deepEqual(page.errors, []);
}));

test("jornada esquecida: sem internet, em pausa e com projeto pessoal contando", opts, () => alone("2026-12-21T08:00:00", async (a) => {
  await add(a, "start", "08:00"); await add(a, "pause", "17:00");
  await a.call("POST", "/api/sync", { events: [{ client_id: "pessoal-01", action: "personal", ts: "2026-12-18T17:00:00" }] });
  const page = await a.open(); await page.waitForSelector("#ask-end");
  await page.context().setOffline(true);
  await page.click("#ask-end"); await page.fill("#end-form [name=time]", "19:00"); await page.click("#end-save");
  await page.waitForSelector('#b-play:has-text("Iniciar")'); await page.click("#b-play"); await page.waitForSelector('#st-label:has-text("Trabalhando")');
  await page.context().setOffline(false);
  await until(async () => (await a.call("GET", "/api/status?full=1")).work_date === "2026-12-21", "o dia novo não chegou");
  const day = await a.call("GET", DAY); assert.deepEqual([day.state, day.worked_seconds], ["closed", 9 * 3600]);
  assert.deepEqual(day.tasks.filter((t) => t.kind !== "company").map((t) => [t.kind, t.ts]), [["personal", "2026-12-18T17:00:00"], ["personal_stop", "2026-12-18T19:00:00"]]);
  assert.deepEqual(await a.call("GET", "/api/conflicts"), []); assert.deepEqual(page.errors, []);
}));

test("turno que vira a noite continua encerrando pelo botão", opts, () => alone("2026-12-19T06:00:00", async (a) => {
  await add(a, "start", "22:00");
  const page = await a.open(); await page.click("#b-stop"); await page.click("#st-end");
  await until(async () => (await a.call("GET", DAY)).worked_seconds === 8 * 3600, "não encerrou");
}));

test("marcação sem internet fica com a conta que marcou, mesmo se outra entrar", opts, () => alone("2026-12-18T10:00:00", async (a) => {
  const page = await a.open(), events = async (cookie) => (await a.call("GET", DAY, undefined, cookie)).events.length;
  await page.waitForSelector("#b-play"); await page.context().setOffline(true); await page.click("#b-play");
  await page.waitForSelector('#sync-pill:has-text("1 marcação esperando")');
  const pin = (await page.context().cookies()).find((c) => c.name === "ponto_session").value;
  await enter(page, a, null); await page.context().setOffline(false); await page.waitForSelector("#login-form"); // sessão vencida
  await enter(page, a, a.admin); await page.reload();
  await page.waitForSelector('#b-play:has-text("Iniciar")'); assert.ok(await page.isHidden("#sync-pill")); // nada da outra conta à vista
  await page.click("#b-play"); await until(async () => await events(a.admin) === 1, "a marcação desta conta não saiu");
  assert.equal(await events(pin), 0);
  await enter(page, a, null); await page.reload(); await page.waitForSelector("#login-form"); await enter(page, a, pin); await page.reload();
  await until(async () => await events(pin) === 1, "a marcação guardada não voltou"); assert.equal(await events(a.admin), 1);
  await page.waitForSelector("#sync-pill", { state: "hidden" }); assert.deepEqual(page.errors, []);
}));
