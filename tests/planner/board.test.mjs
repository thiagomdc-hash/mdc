/* Planos > Quadro: resumo por situação no topo, colunas por prazo e concluídos recolhidos. Hoje é 24/12/2026. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
const items = async () => (await app.call("GET", "/api/planner/year/2026")).plans.flatMap((p) => p.items);
const status = async (title) => (await items()).find((i) => i.title === title).status;
before(async () => {
  if (skip) return;
  app = await start();
  const add = async (name, list) => {
    const p = await app.call("POST", "/api/planner/plans", { year: 2026, name });
    for (const [title, status, end, done = 0, total = 0] of list) {
      const i = await app.call("POST", `/api/planner/plans/${p.id}/items`, { title, status, start: end && "2026-10-01", end });
      for (let n = 0; n < total; n++) await app.call("POST", `/api/planner/plan-items/${i.id}/subitems`, { title: `Parte ${n + 1}`, done: n < done });
    }
  };
  await add("Projetos", [["Relatório", "doing", "2026-12-22", 3, 5], ["Hoje mesmo", "doing", "2026-12-24"], ["Contrato", "todo", "2026-12-31"], ["Migração", "todo", "2027-01-01"], ["Antigo", "done", "2026-11-10"]]);
  await add("Casa", [["Mudança", "doing", "2027-01-23"], ["Reforma", "stopped", "2027-01-24"], ["Fiação", "stopped", null], ["Recente", "done", "2026-12-20"]]);
});
after(async () => { await app?.stop(); await closeBrowser(); });
const open = async (options) => { const page = await app.open("#/planos", options); await page.waitForSelector(".kb"); return page; };
const columns = (page) => page.$$eval(".kc", (c) => Object.fromEntries(c.map((s) => [s.querySelector("h3").textContent, [...s.querySelectorAll(".kk b")].map((b) => b.textContent)])));
const summary = (page) => page.$$eval(".ks [data-a=status-filter]", (b) => b.map((x) => x.textContent.trim().replace(/\s+/g, " ")));
const pick = (page, name) => page.click(`.ks [data-a=status-filter]:has-text("${name}")`);

test("colunas por prazo, com o mais urgente primeiro, e os concluídos à parte", opts, async () => {
  const page = await open();
  assert.deepEqual(await columns(page), { Atrasado: ["Relatório"], "Próximos 7 dias": ["Hoje mesmo", "Contrato"], "Até 30 dias": ["Migração", "Mudança"], Depois: ["Reforma"], "Sem prazo": ["Fiação"] });
  assert.deepEqual(await summary(page), ["Iniciar 2", "Andamento 3", "Parado 2", "Concluído 2"]);
  const card = page.locator('.kk:has-text("Relatório")');
  assert.match(await card.innerText(), /Projetos[\s\S]*2 dias atrasado[\s\S]*3 de 5/);
  assert.equal(await card.locator(".kr i").evaluate((i) => i.style.width), "60%");
  assert.match(await page.innerText('.kk:has-text("Hoje mesmo")'), /Hoje\n/); assert.match(await page.innerText('.kk:has-text("Contrato")'), /em 7 dias/);
  assert.equal(await page.locator('.kk:has-text("Contrato") .kr').count(), 0, "sem subitens, sem barra");
  // concluídos: recolhidos, do mais recente para o mais antigo
  assert.equal(await page.locator(".ku").count(), 0);
  await page.click("[data-a=show-done]");
  assert.deepEqual(await page.$$eval(".ku b", (b) => b.map((x) => x.textContent)), ["Recente", "Antigo"]);
  await page.click('.ku:has-text("Antigo")'); assert.equal(await page.inputValue("#ft"), "Antigo");
  assert.deepEqual(page.errors, []);
});

test("o resumo filtra por situação e segue a categoria", opts, async () => {
  const page = await open(), shown = () => page.$$eval(".kk b", (b) => b.map((x) => x.textContent));
  await pick(page, "Parado"); assert.deepEqual(await shown(), ["Reforma", "Fiação"]);
  assert.deepEqual(await summary(page), ["Iniciar 2", "Andamento 3", "Parado 2", "Concluído 2"]);
  await page.click('.kp >> text=Projetos'); assert.deepEqual(await shown(), []); await page.waitForSelector("text=Nenhum plano nesta situação.");
  await pick(page, "Concluído"); assert.deepEqual(await page.$$eval(".ku b", (b) => b.map((x) => x.textContent)), ["Antigo"]); assert.equal(await page.locator(".kc").count(), 0);
  await pick(page, "Concluído"); assert.deepEqual(await shown(), ["Relatório", "Hoje mesmo", "Contrato", "Migração"]);
  await pick(page, "Parado"); await page.click(".kb >> text=+ Item"); assert.equal(await page.inputValue("#fz"), "stopped");
  assert.deepEqual(await page.$$eval("#fz option", (o) => o.map((x) => x.textContent)), ["Iniciar", "Andamento", "Parado", "Concluído"]);
});

for (const width of [1280, 390, 320]) test(`a situação muda no próprio cartão e dá para desfazer (${width})`, opts, async () => {
  const page = await open({ width }), select = page.locator('.kk:has-text("Mudança") select');
  assert.deepEqual(await select.locator("option").allTextContents(), ["Iniciar", "Andamento", "Parado", "Concluído"]);
  await select.click(); assert.equal(await page.locator("dialog[open]").count(), 0, "tocar na situação não abre a edição");
  await select.selectOption("done"); await page.waitForSelector('.kb:not(:has(.kk:has-text("Mudança")))');
  assert.equal(await status("Mudança"), "done"); assert.match(await page.textContent(".bh"), /3 de 9 concluídos/);
  await page.click("#toast button"); await page.waitForSelector('.kk:has-text("Mudança")'); assert.equal(await status("Mudança"), "doing");
  await page.click('.kk b:text-is("Mudança")'); assert.equal(await page.inputValue("#ft"), "Mudança");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("sem conexão, a situação volta ao que era", opts, async () => {
  const page = await open(), select = page.locator('.kk:has-text("Reforma") select');
  await page.context().setOffline(true); await select.selectOption("doing");
  await page.waitForSelector('#toast:has-text("conexão")'); assert.equal(await select.inputValue(), "stopped");
});
