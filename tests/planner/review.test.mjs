/* Falhas achadas na revisão (1.7.17): conta trocada no mesmo aparelho, jornada esquecida atrás de uma nova e Ajustes de convidado. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

const opts = { skip };
after(closeBrowser);
const alone = async (now, run) => { const app = await start({ now }); try { await run(app); } finally { await app.stop(); } };
const until = async (check, what) => { for (let i = 0; i < 80; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };
const FRIDAY = "/api/day/2026-12-18", MONDAY = "/api/day/2026-12-21";
const add = (a, day, event_type, time) => a.call("POST", `${day}/events`, { event_type, time });
const account = (page) => page.evaluate(() => localStorage.getItem("ponto-conta"));
const pinLogin = async (page) => { await page.fill("#pin", "1234"); await page.click("#login-form button"); };

test("outra aba entra com outra conta: esta aba passa para ela antes de marcar", opts, () => alone("2026-12-21T08:00:00", async (a) => {
  const one = await a.open("", { cookie: a.admin }); await one.waitForSelector("#b-play:enabled"); await until(async () => await account(one), "sem conta");
  const two = await one.context().newPage(); await two.goto(`${a.base}/#/settings`); await two.click("#logout"); await two.waitForSelector("#pin");
  await pinLogin(two); await until(async () => await account(two) === "pin", "não trocou a conta");
  await until(async () => await one.evaluate(() => S.owner) === "pin", "a primeira aba ficou na conta antiga");
  await one.waitForSelector("#b-play:enabled"); await one.click("#b-play");
  await until(async () => (await a.call("GET", MONDAY)).state === "working", "a marcação não chegou à conta que está aberta");
  assert.equal((await a.call("GET", MONDAY, undefined, a.admin)).events.length, 0); assert.deepEqual(one.errors, []);
}));

test("a conta mudou sem aviso: a resposta do servidor corrige a tela", opts, () => alone("2026-12-21T08:00:00", async (a) => {
  const page = await a.open("", { cookie: a.admin }); await page.waitForSelector("#b-play:enabled"); await until(async () => await account(page), "sem conta");
  const pin = (await (await fetch(`${a.base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"pin":"1234"}' })).headers.get("set-cookie")).match(/ponto_session=([^;]+)/)[1];
  await page.context().clearCookies(); await page.context().addCookies([{ name: "ponto_session", value: pin, url: a.base }]);
  await page.click("#upd"); await until(async () => await account(page) === "pin", "a tela não percebeu a troca");
  await page.waitForSelector("#b-play:enabled"); await page.click("#b-play");
  await until(async () => (await a.call("GET", MONDAY)).state === "working", "não gravou na conta aberta");
  assert.equal((await a.call("GET", MONDAY, undefined, a.admin)).events.length, 0); assert.deepEqual(page.errors, []);
}));

test("entrou com sinal fraco: só marca depois de saber de quem é a conta", opts, () => alone("2026-12-21T08:00:00", async (a) => {
  const page = await a.open("", { cookie: null }); await page.waitForSelector("#pin");
  await page.evaluate(() => localStorage.setItem("ponto-conta", "google:admin@example.com")); await page.reload(); await page.waitForSelector("#pin");
  await page.route("**/api/me", (r) => r.abort());
  await pinLogin(page); await page.waitForSelector("#b-play:enabled"); assert.equal(await account(page), "pin"); // a entrada pelo PIN já diz a conta
  // volta do Google sem conseguir conferir quem entrou
  await page.evaluate(() => { localStorage.setItem("ponto-conta", "google:admin@example.com"); localStorage.setItem("ponto-entrada", "2"); }); await page.reload();
  await page.waitForSelector("#who-retry"); assert.equal(await page.locator("#b-play").count(), 0);
  await page.unroute("**/api/me"); await page.click("#who-retry"); await page.waitForSelector("#b-play:enabled");
  assert.equal(await account(page), "pin"); assert.deepEqual(page.errors, []);
}));

test("sessão vencida e sem internet: continua marcando na última conta", opts, () => alone("2026-12-21T08:00:00", async (a) => {
  const page = await a.open(); await page.waitForSelector("#b-play:enabled"); await until(async () => await account(page) === "pin", "sem conta");
  await page.evaluate(() => localStorage.setItem("ponto-entrada", "1")); await page.route("**/api/**", (r) => r.abort()); await page.reload();
  await page.waitForSelector("#b-play:enabled"); await page.click("#b-play"); await page.waitForSelector('#sync-pill:has-text("1 marcação esperando")');
}));

for (const width of [1280, 390]) test(`jornada esquecida atrás de uma nova: pede o fim e fica fora do saldo (${width} px)`, opts, () => alone("2026-12-21T09:00:00", async (a) => {
  await add(a, FRIDAY, "start", "08:00"); await add(a, MONDAY, "start", "08:00");
  const page = await a.open("", { width }); await page.waitForSelector("#ask-end");
  assert.match(await page.textContent("#alerts"), /sexta, 18 de dezembro ficou aberta/); assert.match(await page.textContent("#st-label"), /Trabalhando/);
  assert.match((await page.textContent("#s-bank dd")).trim(), /^-(111:00|110:59)$/); // 13 dias sem marcação e 7 h que faltam hoje; a sexta não entra
  assert.ok(await page.isEnabled("#b-pause"));
  await page.click("#ask-end"); assert.match(await page.textContent("dialog"), /sexta, 18 de dezembro/);
  await page.goto(`${a.base}/#/reports`); await page.waitForSelector("#hist"); await page.click("#m-month"); await page.waitForSelector('#hist [data-date="2026-12-18"]');
  assert.match(await page.textContent('#hist [data-date="2026-12-18"]'), /08:00.*falta o fim/); assert.match(await page.textContent("#rep-body"), /Falta o fim de 1 dia/);
  await page.click('#hist [data-date="2026-12-18"]'); await page.waitForSelector("#day-end"); assert.doesNotMatch(await page.textContent("main"), /\d{2,}:\d\d trabalhando|7\d:00/);
  await page.click("#day-end"); await page.selectOption("#end-form [name=day]", "2026-12-18"); await page.fill("#end-form [name=time]", "17:00"); await page.click("#end-save");
  await until(async () => (await a.call("GET", FRIDAY)).worked_seconds === 9 * 3600, "não encerrou a sexta");
  await page.waitForSelector("#day-end", { state: "detached" }); assert.match(await page.textContent("main"), /\+01:00/);
  assert.equal((await a.call("GET", MONDAY)).state, "working"); // a de hoje segue
  await page.goto(`${a.base}/#/`); await page.waitForSelector("#b-pause:enabled"); await page.waitForSelector("#ask-end", { state: "detached" });
  assert.deepEqual(await a.call("GET", "/api/conflicts"), []); assert.deepEqual(page.errors, []);
}));

test("o fim informado não pode passar do começo da jornada seguinte", opts, () => alone("2026-12-19T23:00:00", async (a) => {
  await add(a, FRIDAY, "start", "05:00"); await add(a, "/api/day/2026-12-19", "start", "08:00");
  const page = await a.open(); await page.click("#ask-end");
  await page.selectOption("#end-form [name=day]", "2026-12-19"); await page.fill("#end-form [name=time]", "09:00"); await page.click("#end-save");
  assert.match(await page.textContent("#end-err"), /antes da jornada seguinte, que começou às 08:00/);
  assert.equal((await a.call("GET", "/api/day/2026-12-19")).events.length, 1);
}));

test("turno da noite em pausa depois da meia-noite: o dia sugerido é o da pausa", opts, () => alone("2026-12-19T16:00:00", async (a) => {
  await add(a, FRIDAY, "start", "22:00"); await add(a, FRIDAY, "pause", "00:30");
  const page = await a.open(); await page.click("#ask-end");
  assert.equal(await page.inputValue("#end-form [name=day]"), "2026-12-19");
  await page.fill("#end-form [name=time]", "02:00"); await page.click("#end-save");
  await until(async () => (await a.call("GET", FRIDAY)).state === "closed", "não encerrou");
  assert.equal((await a.call("GET", FRIDAY)).worked_seconds, 2.5 * 3600);
}));

test("backup do banco só aparece para o administrador", opts, () => alone("2026-12-21T08:00:00", async (a) => {
  const guest = await a.open("#/settings"); await guest.waitForSelector("#logout");
  assert.equal(await guest.locator('a[href="/api/backup"]').count(), 0); assert.match(await guest.textContent("main"), /Exportação/); assert.doesNotMatch(await guest.textContent("main"), /[Bb]ackup/);
  const admin = await a.open("#/settings", { cookie: a.admin }); await admin.waitForSelector('a[href="/api/backup"]');
}));

test("Planner: o dia sem o fim fica fora da meta do mês e é avisado", opts, () => alone("2026-12-21T09:00:00", async (a) => {
  await add(a, "/api/day/2026-12-17", "start", "08:00"); await add(a, "/api/day/2026-12-17", "stop", "16:00"); await add(a, FRIDAY, "start", "08:00");
  const page = await a.open("#/ano"); await page.waitForSelector(".hb"); assert.match(await page.textContent(".hb"), /Falta o fim de 1 dia/); assert.doesNotMatch(await page.textContent(".hb"), /7\d:/);
}));
