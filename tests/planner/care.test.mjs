/* Versão 1.7.16 na tela: carga nova sem mexer no passado, feriados do administrador, relógio do aparelho, teste de aviso e backup automático. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

const opts = { skip };
let app;
before(async () => { if (!skip) app = await start({ now: "2026-12-21T10:00:00" }); });
after(async () => { await app?.stop(); await closeBrowser(); });
const add = (day, event_type, time) => app.call("POST", `/api/day/${day}/events`, { event_type, time });
const target = async (day) => (await app.call("GET", `/api/day/${day}`)).target_minutes;

test("editar uma marcação de depois da meia-noite pela tela", opts, async () => {
  await add("2026-12-18", "start", "20:00"); await add("2026-12-18", "stop", "02:00");
  const page = await app.open("#/day/2026-12-18");
  await page.click('.pt-o button:has-text("Fim")'); await page.fill("textarea[name=note]", "plantão"); await page.click("#ev-save"); await page.waitForSelector("dialog", { state: "detached" });
  await page.click('.pt-o button:has-text("Fim")'); await page.fill("#ev-form [name=time]", "02:30:00"); await page.click("#ev-save"); await page.waitForSelector("dialog", { state: "detached" });
  const last = (await app.call("GET", "/api/day/2026-12-18")).events.at(-1);
  assert.deepEqual([last.ts, last.note], ["2026-12-19T02:30:00", "plantão"]); assert.deepEqual(page.errors, []);
});

test("carga nova vale de hoje em diante, e dá para usar em tudo", opts, async () => {
  const page = await app.open("#/settings"); await page.fill("[data-wd='0']", "06:00"); await page.press("[data-wd='0']", "Tab");
  await page.waitForSelector('.ls:has-text("Até 20/12/2026 vale a carga anterior")');
  assert.match(await page.textContent('.ls:has-text("carga anterior")'), /Seg a Sex 08:00/);
  assert.deepEqual([await target("2026-12-14"), await target("2026-12-21")], [480, 360]);
  await page.click("#wd-past"); assert.equal(await page.textContent("#wd-past"), "Confirmar"); assert.equal(await target("2026-12-14"), 480);
  await page.click("#wd-past"); await page.waitForSelector("#wd-past", { state: "detached" });
  assert.equal(await target("2026-12-14"), 360); assert.deepEqual(page.errors, []);
});

test("feriados: o convidado só consulta; o administrador muda", opts, async () => {
  await app.call("POST", "/api/holidays", { date: "2026-12-24", name: "Véspera" }, app.admin);
  let page = await app.open("#/settings", { cookie: app.admin }); await page.waitForSelector("#hol-add"); assert.equal(await page.locator("[data-hdel]").count(), 1);
  page = await app.open("#/settings", { cookie: app.admin });
  await page.route("**/api/me", async (r) => { const x = await r.fetch(); await r.fulfill({ response: x, json: { ...await x.json(), admin: false, holidays: false } }); });
  await page.reload(); await page.waitForSelector('#hol-list:has-text("Véspera")');
  assert.equal(await page.locator("#hol-add, #import-br, [data-hdel]").count(), 0); assert.match(await page.textContent("body"), /Só o administrador inclui ou remove/); assert.deepEqual(page.errors, []);
});

test("relógio ou fuso diferente do servidor é avisado; igual, não", opts, async () => {
  let page = await app.open("", { timezoneId: "America/Manaus" }); await page.waitForSelector('#alerts:has-text("01:00 atrasado")');
  assert.deepEqual(page.errors, []);
  page = await app.open(); await page.waitForSelector("#timer"); await page.waitForLoadState("networkidle"); assert.doesNotMatch(await page.textContent("#alerts"), /relógio/);
});

test("teste de aviso que não chega mostra o motivo", opts, async () => {
  const page = await app.open("#/settings"); await page.waitForSelector("#wh-test");
  await page.route("**/api/settings/test-webhook", (r) => r.fulfill({ status: 502, contentType: "application/json", body: '{"detail":"O teste não chegou: o serviço não respondeu. Confira o endereço."}' }));
  await page.click("#wh-test"); await page.waitForSelector('#toast.err:has-text("O teste não chegou")');
});

test("backup automático aparece para o administrador e baixa", opts, async () => {
  let page = await app.open("#/settings", { cookie: app.admin }); await page.waitForSelector('.ls:has-text("Backup automático"):has-text("21/12/2026")');
  const [file] = await Promise.all([page.waitForEvent("download"), page.click('.ls:has-text("Backup automático") a')]);
  assert.equal(file.suggestedFilename(), "orbita-2026-12-21.db"); assert.deepEqual(page.errors, []);
  page = await app.open("#/settings"); await page.waitForSelector("#logout"); assert.equal(await page.locator('.ls:has-text("Backup automático")').count(), 0);
});
