/* Ponto > Dia não útil: pergunta o que é a data, zera a meta do dia e põe a data no calendário. Hoje é quinta, 10/12/2026. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => {
  if (skip) return;
  app = await start({ now: "2026-12-10T10:00:00" });
  await app.call("PUT", "/api/settings", { tags: ["Presencial", "dia não útil"] });
  await app.call("POST", "/api/holidays", { date: "2026-12-08", name: "Padroeira" }, app.admin);
  await workday(app, "2026-12-09", "start 08:00, stop 12:00", "dia não útil");
});
after(async () => { await app?.stop(); await closeBrowser(); });
const day = (d) => app.call("GET", `/api/day/2026-12-${d}`);
const events = async () => (await app.call("GET", "/api/planner/year/2026")).events;
const type = async (id) => (await app.call("GET", "/api/planner/year/2026")).types.find((t) => t.id === id).name;
const pressed = (page, on) => page.waitForSelector(`#off-day[aria-pressed=${on}]`);
const gone = (page) => page.waitForSelector("dialog", { state: "detached" });
const says = (page, words) => page.waitForSelector(`#toast:not([hidden]):has-text("${words}")`);

test("marca hoje, corrige, desfaz e volta a ser dia útil", opts, async () => {
  const page = await app.open("#/");
  await pressed(page, false);
  assert.deepEqual(await page.$$eval(".kf button", (b) => b.map((x) => x.textContent)), ["Presencial", "Dia não útil"], "a etiqueta de mesmo nome não repete o botão");
  await page.waitForSelector("#s-bank:not([hidden])"); const bank = await page.textContent("#s-bank dd");
  await page.click("#off-day"); await page.waitForSelector("dialog[open]");
  assert.equal(await page.$eval("#off-type", (s) => s.selectedOptions[0].text), "Feriado");
  await page.click("dialog .go"); assert.match(await page.textContent("dialog .err"), /o que é/); assert.equal((await events()).length, 0, "sem descrição não grava");
  await page.fill("#off-name", "  Aniversário da cidade "); await page.click("dialog .go"); await gone(page); await pressed(page, true);
  const [e] = await events();
  assert.deepEqual([e.title, e.start, e.end, e.no_target, e.status, await type(e.type_id)], ["Aniversário da cidade", "2026-12-10", "2026-12-10", true, "ok", "Feriado"]);
  assert.equal((await day("10")).target_minutes, 0);
  await page.waitForSelector('.bh:has-text("Aniversário da cidade")'); await page.waitForFunction(() => /Sem meta/.test(document.querySelector("#timer-sub").textContent));
  await page.waitForFunction((was) => { const b = document.querySelector("#s-bank"); return !b.hidden && b.querySelector("dd").textContent !== was; }, bank);

  await page.click("#off-day"); await page.waitForSelector("dialog[open]");
  assert.equal(await page.inputValue("#off-name"), "Aniversário da cidade");
  await page.fill("#off-name", "Recesso"); await page.selectOption("#off-type", { label: "Facultativo" }); await page.click("dialog .go"); await gone(page);
  await page.waitForSelector('.bh:has-text("Recesso")');
  const list = await events(); assert.equal(list.length, 1); assert.equal(await type(list[0].type_id), "Facultativo");

  await page.click("#off-day"); await page.click("#off-del"); await gone(page); await pressed(page, false);
  assert.equal((await day("10")).target_minutes, 480); assert.equal((await events()).length, 0);
  await page.click("#toast button"); await pressed(page, true); assert.equal((await events())[0].title, "Recesso");
  await page.click("#off-day"); await page.click("#off-del"); await gone(page); await pressed(page, false);
  await page.click("#off-day"); await page.fill("#off-name", "Engano"); await page.click("dialog .go"); await gone(page); await pressed(page, true);
  await page.click("#toast button"); await pressed(page, false); assert.equal((await events()).length, 0, "desfazer tira a data do calendário");
  assert.deepEqual(page.errors, []);
});

test("feriado e fim de semana só avisam; um dia antigo com a etiqueta é acertado pelo botão", opts, async () => {
  const page = await app.open("#/day/2026-12-08", { width: 390, height: 844 });
  await pressed(page, true); await page.click("#off-day"); await says(page, "Já é feriado: Padroeira");
  await page.goto(`${app.base}/#/day/2026-12-12`); await page.waitForSelector('.bh:has-text("Fim de semana")');
  await page.click("#off-day"); await says(page, "fim de semana");
  assert.equal(await page.locator("dialog").count(), 0); assert.equal((await events()).length, 0);

  await page.goto(`${app.base}/#/day/2026-12-09`); await page.waitForSelector('.bh:has-text("9 de dezembro")');
  await pressed(page, false); assert.equal((await day("09")).balance_seconds, -4 * 3600, "a etiqueta sozinha não zera a meta");
  await page.click("#off-day"); await page.fill("#off-name", "<b>Ponte</b>"); await page.click("dialog .go"); await gone(page); await pressed(page, true);
  await page.waitForSelector('.bh:has-text("<b>Ponte</b>")');
  assert.equal((await day("09")).balance_seconds, 4 * 3600, "o trabalhado vira extra");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0); assert.deepEqual(page.errors, []);
});

test("sábado com meta pode ser marcado; dentro de um período, abre o calendário sem apagar nada", opts, async () => {
  await app.call("PUT", "/api/settings", { weekday_targets: [480, 480, 480, 480, 480, 240, 0] });
  await app.call("POST", "/api/planner/events", { title: "Férias", start: "2026-12-14", end: "2026-12-18", status: "ok", no_target: true });
  const page = await app.open("#/day/2026-12-19"); await pressed(page, false);
  await page.click("#off-day"); await page.waitForSelector("dialog[open]"); await page.click("dialog [data-close]"); await gone(page);
  await page.goto(`${app.base}/#/day/2026-12-16`); await pressed(page, true);
  await page.click("#off-day"); await page.waitForFunction(() => location.hash === "#/ano"); await says(page, "Férias");
  assert.ok((await events()).some((e) => e.title === "Férias" && e.end === "2026-12-18"));
});

test("sem internet avisa e guarda o que foi escrito", opts, async () => {
  const page = await app.open("#/day/2026-12-11"); await pressed(page, false);
  await page.click("#off-day"); await page.fill("#off-name", "Ponte");
  await page.route("**/api/**", (r) => r.abort()); await page.click("dialog .go"); await says(page, "precisa de internet");
  assert.equal(await page.inputValue("#off-name"), "Ponte"); assert.ok(await page.isEnabled("dialog .go"));
  await page.unroute("**/api/**"); await page.click("dialog .go"); await gone(page); await pressed(page, true);
  assert.equal((await events()).filter((e) => e.title === "Ponte").length, 1);
});
