/* Relatórios > Cores: as cores das barras de "Horas por dia" são da conta. Hoje é 24/12/2026. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => {
  if (skip) return;
  app = await start({ now: "2026-12-24T16:20:00" });
  await workday(app, "2026-12-22", "start 08:00, pause 12:00, resume 13:00, stop 17:10");
  await workday(app, "2026-12-23", "start 08:00, pause 12:00, resume 13:00, stop 15:00");
  await workday(app, "2026-12-24", "start 08:00, pause 12:00, resume 13:00");
});
after(async () => { await app?.stop(); await closeBrowser(); });
const open = async (options) => { const page = await app.open("#/reports", options); await page.waitForSelector(".pt-ch"); return page; };
const bars = (page) => page.evaluate(() => ["22", "23", "24"].map((d) => getComputedStyle(document.querySelector(`.pt-ch [data-date="2026-12-${d}"] i`)).backgroundColor));
const legend = (page) => page.$$eval(".pt-g header p i", (l) => l.map((i) => getComputedStyle(i).backgroundColor));
const GREEN = "rgb(86, 125, 104)", PALE = "rgb(185, 199, 190)", GOLD = "rgb(237, 198, 98)", BLUE = "rgb(75, 103, 140)", SAND = "rgb(211, 170, 127)";
const pick = (page, bar, color) => page.check(`dialog [name=bar-${bar}][value="${color}"]`, { force: true });
const saved = async () => (await app.call("GET", "/api/settings")).bar_colors;

test("escolhe as cores com um exemplo na hora; só Salvar muda o relatório", opts, async () => {
  const page = await open(), sample = () => page.$eval("dialog .br-m .a i", (i) => getComputedStyle(i).backgroundColor);
  assert.deepEqual(await bars(page), [GREEN, PALE, GOLD]);
  await page.click("#bar-colors");
  assert.ok(await page.isChecked('dialog [name=bar-met][value="#567d68"]'), "a cor em uso vem marcada");
  await pick(page, "met", "#4b678c");
  assert.equal(await sample(), BLUE); assert.deepEqual(await bars(page), [GREEN, PALE, GOLD], "o relatório espera o Salvar");
  await page.click("dialog [data-close]"); await page.waitForSelector("dialog", { state: "detached" });
  assert.deepEqual(await saved(), {});

  await page.click("#bar-colors"); assert.equal(await sample(), GREEN, "cancelar esquece a escolha");
  await pick(page, "met", "#4b678c"); await page.fill('dialog [data-bar=below]', "#112233");
  await page.click("dialog .go"); await page.waitForSelector("dialog", { state: "detached" });
  assert.deepEqual(await bars(page), [BLUE, "rgb(17, 34, 51)", GOLD]); assert.deepEqual(await legend(page), [BLUE, "rgb(17, 34, 51)", GOLD]);
  assert.deepEqual(await saved(), { met: "#4b678c", below: "#112233", today: "#edc662", personal: "#2f7480" });
  await page.click("#bar-colors"); assert.ok(await page.isChecked("dialog fieldset:nth-of-type(2) .oc [type=radio]"), "cor própria volta marcada no fim");
  assert.deepEqual(page.errors, []);
});

test("a cor vale nos outros aparelhos e no Mês, e o padrão volta", opts, async () => {
  const phone = await open({ width: 390, height: 844 });
  assert.equal((await bars(phone))[0], BLUE);
  await app.call("PUT", "/api/settings", { bar_colors: { met: "#d3aa7f" } }); // trocada em outro aparelho, com o app aberto aqui
  await phone.click("#m-month"); await phone.waitForSelector(".pt-ch.m");
  await phone.waitForFunction((c) => getComputedStyle(document.querySelector('.pt-ch [data-date="2026-12-22"] i')).backgroundColor === c, SAND);
  assert.deepEqual(await bars(phone), [SAND, PALE, GOLD], "sem escolha, vale a cor padrão");
  await phone.click("#bar-colors");
  const rows = await phone.$$eval("dialog .br", (f) => f.map((x) => new Set([...x.querySelectorAll("label")].map((l) => l.offsetTop)).size));
  assert.deepEqual(rows, [1, 1, 1, 1], "as nove bolinhas em uma linha");
  await phone.click("dialog #bar-std"); await phone.click("dialog .go"); await phone.waitForSelector("dialog", { state: "detached" });
  assert.deepEqual(await bars(phone), [GREEN, PALE, GOLD]); assert.deepEqual(await saved(), {});
  const [title, button, key] = await phone.evaluate(() => [".pt-g h3", "#bar-colors", ".pt-g header p"].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()));
  assert.ok(key.top >= title.bottom && button.right <= 390 && button.height >= 44, "legenda embaixo do título, botão fácil de tocar");
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(phone.errors, []);
});

test("sem internet não salva e mantém a escolha; a cópia guardada abre com as cores certas", opts, async () => {
  const page = await open();
  await page.click("#bar-colors"); await pick(page, "met", "#4b678c"); await page.click("dialog .go"); await page.waitForSelector("dialog", { state: "detached" });
  await page.route("**/api/**", (r) => r.abort());
  await page.click("#m-month"); await page.click("#m-week"); await page.waitForSelector(".pt-ch.s");
  assert.equal((await bars(page))[0], BLUE, "a cópia guardada já tem a cor nova");
  await page.click("#bar-colors"); await pick(page, "met", "#d3aa7f"); await page.click("dialog .go");
  await page.waitForFunction(() => { const t = document.querySelector("#toast"); return !t.hidden && !t.textContent.includes("Cores salvas"); });
  assert.ok(await page.isVisible("dialog")); assert.ok(await page.isChecked('dialog [name=bar-met][value="#d3aa7f"]'));
  assert.ok(await page.isEnabled("dialog .go")); assert.equal((await saved()).met, "#4b678c");
});
