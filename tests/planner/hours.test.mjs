/* Horas do Ponto no Planner: por dia, na barra do mês, e folga sem meta. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => {
  if (skip) return;
  app = await start({ now: "2027-01-08T15:00:00" });
  for (const [d, end] of [[4, "17:30"], [5, "17:00"], [6, "16:00"], [7, "18:00"]]) await workday(app, `2027-01-0${d}`, `start 08:00, pause 12:00, resume 13:00, stop ${end}`);
  await workday(app, "2027-01-08", "start 08:00, pause 12:00, resume 13:00, stop 15:00");
});
after(async () => { await app?.stop(); await closeBrowser(); });
const day = (d) => `.mx .st0 [data-d="2027-01-${d}"]`;

for (const width of [1280, 390, 320]) test(`horas por dia e barra do mês (${width})`, opts, async () => {
  const page = await app.open("#/ano", { width });
  await page.waitForSelector(".hb");
  assert.deepEqual(await page.$$eval(".mx .st0 em", (l) => l.map((e) => [e.textContent, e.className])),
    [["8:30", "ps"], ["8:00", "ps"], ["7:00", ""], ["9:00", "ps"], ["6:00", ""]]);
  assert.match(await page.getAttribute(day("04"), "aria-label"), /8:30 no Ponto/);
  // 1º de janeiro é feriado: a meta até hoje são cinco dias
  assert.match(await page.innerText(".hb"), /-1:30 no mês[\s\S]*38:30 trabalhadas[\s\S]*Meta até hoje, 40:00/);
  const fit = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect(), [a, b] = document.querySelectorAll(".hb p span"), x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    return { apart: x.right + 6 < y.left && y.right <= r(".hb").right + 1, mark: (r(".hl u").right - r(".hl").left) / r(".hl").width, wide: document.documentElement.scrollWidth <= innerWidth };
  });
  assert.ok(fit.apart && fit.wide, JSON.stringify(fit)); assert.ok(Math.abs(fit.mark - 40 / 160) < 0.01, String(fit.mark));
  await page.click(".hb a"); await page.waitForSelector(".pt-ch");
  assert.equal(await page.textContent(".bh h2"), "Janeiro"); assert.equal(await page.getAttribute("#m-month", "aria-pressed"), "true");
  await page.waitForSelector("text=-01:30"); // o mesmo saldo nos dois lados
  assert.deepEqual(page.errors, []);
});

test("mês sem trabalho não mostra horas", opts, async () => {
  const page = await app.open("#/ano"); await page.waitForSelector(".hb");
  await page.click('.mt0 [data-v="2027-02"]'); await page.waitForSelector(".mt0 h2:has-text(\"Fevereiro\")");
  assert.equal(await page.locator(".hb, .mx .st0 em").count(), 0);
});

test("férias novas zeram a meta; desmarcar e desfazer valem", opts, async () => {
  const page = await app.open("#/ano"), target = async () => (await app.call("GET", "/api/report?start=2027-01-20&end=2027-01-20")).days[0].target_minutes;
  await page.click(day("20")); await page.waitForSelector("dialog[open]");
  assert.equal(await page.isChecked("#fo"), false);
  await page.fill("#ft", "Descanso"); await page.fill("#fe", "2027-01-24"); await page.selectOption("#fk", { label: "Férias" });
  assert.equal(await page.isChecked("#fo"), true);
  assert.equal(await page.textContent("#fo-n"), "3 dias com meta, menos 24:00");
  await page.click("text=Salvar"); await page.waitForSelector("dialog", { state: "hidden" }); await page.waitForSelector("#toast");
  assert.equal(await target(), 0);
  await page.click('.ln2 >> text=Descanso'); await page.waitForSelector("dialog[open]"); assert.equal(await page.isChecked("#fo"), true);
  await page.uncheck("#fo"); await page.selectOption("#fk", { label: "Férias" }); assert.equal(await page.isChecked("#fo"), false);
  await page.click("text=Salvar"); await page.waitForSelector("dialog", { state: "hidden" }); await page.waitForSelector("text=Data alterada.");
  assert.equal(await target(), 480);
  await page.click("#toast >> text=Desfazer"); for (let i = 0; i < 60 && await target() !== 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await target(), 0);
  // no Ponto, o dia aparece como folga, com o nome
  await page.goto(`${app.base}/#/day/2027-01-20`); await page.waitForSelector("text=Descanso");
  assert.deepEqual(page.errors, []);
});
