/* Sugestões dos agentes: aviso no topo, aprovar, recusar, desfazer e histórico. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start } from "./browser.mjs";

let app;
const opts = { skip };
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });

const link = () => app.call("POST", "/api/agents", { name: "Muse", planner: true, propose: true });
const propose = async (key, name, args) => {
  const r = await (await fetch(`${app.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json();
  assert.ok(r.result && !r.result.isError, JSON.stringify(r)); return r.result.structuredContent.sugestao;
};
const events = async () => (await app.call("GET", "/api/planner/year/2026")).events.map((e) => e.title);

for (const width of [1280, 390]) test(`aprovar, desfazer e recusar (${width})`, opts, async () => {
  const agent = await link();
  const page = await app.open("#/ano", { width });
  await page.waitForSelector(".gr"); assert.equal(await page.locator("#sug").count(), 0, "sem sugestões, sem aviso");
  await propose(agent.key, "propor_nova_data", { titulo: "Dentista <b>", inicio: "2026-12-29", observacao: "às 15h" });
  const plan = (await app.call("GET", "/api/planner/year/2026")).plans[0].items[0];
  await propose(agent.key, "propor_mudar_plano", { id: plan.id, titulo: `Título novo ${width}` });
  await propose(agent.key, "propor_nova_data", { titulo: "Recusada", inicio: "2026-12-30" });
  // ao voltar para o app, o aviso aparece sozinho
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForSelector("#sug"); assert.equal(await page.textContent("#sug"), "3"); assert.match(await page.getAttribute("#sug", "aria-label"), /3 sugestões/);
  await page.click("#sug"); await page.waitForSelector("dialog[open]");
  assert.equal(await page.textContent("#sh-t"), "Muse sugeriu 3 alterações");
  const row = (n) => page.locator(".sgi").nth(n);
  assert.match(await row(0).innerText(), /Nova data\s+Dentista <b>\s+29\/12\/2026, observação: às 15h/);
  assert.equal(await row(1).locator("del").textContent(), plan.title); assert.match(await row(1).innerText(), new RegExp(`Título novo ${width}`));
  const fit = await page.evaluate(() => { const d = document.querySelector("dialog").getBoundingClientRect(); return [...document.querySelectorAll("dialog button")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= d.left && r.right <= d.right && r.height >= 36; }) && d.left >= 0 && d.right <= innerWidth; });
  assert.ok(fit);
  await row(0).locator("text=Aprovar").click(); await row(0).locator("text=Aprovada").waitFor();
  assert.equal(await page.textContent("#sug"), "2"); assert.ok((await events()).includes("Dentista <b>"));
  await row(0).locator("text=Desfazer").click(); await row(0).locator("text=Desfeita").waitFor(); assert.ok(!(await events()).includes("Dentista <b>"));
  await row(1).locator("text=Aprovar").click(); await row(1).locator("text=Aprovada").waitFor();
  await row(2).locator("text=Recusar").click(); await row(2).locator('.r:text-is("Recusada")').waitFor(); assert.ok(!(await events()).includes("Recusada"));
  assert.equal(await page.locator("#sug").count(), 0);
  await page.click("dialog [data-close]"); await page.waitForSelector("dialog", { state: "detached" });
  // a tela do Planner já mostra o que foi aprovado
  await page.goto(`${app.base}/#/planos`); await page.waitForSelector(`text=Título novo ${width}`);
  // histórico
  await page.goto(`${app.base}/#/settings`); await page.waitForSelector('#agents:has-text("vê o Planner e propõe mudanças")');
  await page.click('#agents button:has-text("Histórico")'); await page.waitForSelector("dialog .sgi");
  assert.equal(await page.textContent("#sh-t"), "Histórico do Muse");
  assert.deepEqual((await page.locator("dialog .sgi .r").allTextContents()).sort(), ["Aprovada", "Desfeita", "Recusada"]);
  assert.match(await page.textContent("dialog .sgi small"), /hoje às 12:0/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  assert.deepEqual(page.errors, []); await page.close();
  await app.call("DELETE", `/api/agents/${agent.id}`);
});

test("o ano aberto se atualiza ao aprovar; item mudado não é gravado por cima; recusar todas pede confirmação", opts, async () => {
  const agent = await link(), made = await app.call("POST", "/api/planner/events", { title: "Viagem X", start: "2026-12-20", end: "2026-12-20" });
  await propose(agent.key, "propor_mudar_data", { id: made.id, titulo: "Praia" });
  await propose(agent.key, "propor_nova_data", { titulo: "Surpresa", inicio: "2026-12-29" });
  await propose(agent.key, "propor_nova_data", { titulo: "Outra", inicio: "2026-12-29" });
  await app.call("PUT", `/api/planner/events/${made.id}`, { title: "Serra", start: "2026-12-20", end: "2026-12-20" });
  const page = await app.open("#/ano", { width: 390 }); await page.click("#sug"); await page.waitForSelector("dialog[open]");
  assert.match(await page.locator(".sgi").nth(0).innerText(), /mudou depois desta sugestão/);
  assert.equal(await page.locator(".sgi").nth(0).locator("text=Aprovar").count(), 0);
  await page.locator(".sgi").nth(1).locator("text=Aprovar").click();
  await page.waitForFunction(() => document.querySelector("#v").textContent.includes("Surpresa"));
  assert.ok(await page.isVisible("dialog"));
  await page.click("#sg-all"); assert.equal((await app.call("GET", "/api/agents/suggestions")).length, 2); await page.click('#sg-all:has-text("Confirmar")');
  await page.waitForFunction(() => !document.querySelector("#sug")); assert.equal((await app.call("GET", "/api/agents/suggestions")).length, 0);
  assert.deepEqual(page.errors, []); await page.close(); await app.call("DELETE", `/api/agents/${agent.id}`);
});

test("propor depende de ver o Planner e vem desligado; sem internet nada se perde; o topo cabe no celular pequeno", opts, async () => {
  let page = await app.open("#/settings"); await page.click("#agent-add");
  assert.equal(await page.isChecked("#ag-propose"), false);
  await page.check("#ag-propose"); await page.uncheck("#ag-planner"); assert.deepEqual([await page.isChecked("#ag-propose"), await page.isDisabled("#ag-propose")], [false, true]);
  await page.check("#ag-planner"); await page.check("#ag-propose"); await page.click("#ag-make"); await page.waitForSelector("#ag-key");
  const key = await page.inputValue("#ag-key"); await page.close();
  await propose(key, "propor_nova_data", { titulo: "Offline", inicio: "2026-12-29" });
  for (const hash of ["#/ano", "#/planos", "#/", "#/reports"]) {
    page = await app.open(hash, { width: 360 }); await page.waitForSelector("#sug");
    const h = await page.evaluate(() => { const b = [...document.querySelectorAll("header.row>*")].filter((e) => e.offsetWidth && !e.matches(".grow")).map((e) => e.getBoundingClientRect()); return { wide: document.documentElement.scrollWidth, tops: Math.max(...b.map((r) => r.top)) < Math.min(...b.map((r) => r.bottom)) }; });
    assert.deepEqual(h, { wide: 360, tops: true }, hash); await page.close();
  }
  page = await app.open("#/"); await page.click("#sug"); await page.waitForSelector("dialog[open]"); await page.context().setOffline(true);
  await page.locator(".sgi").locator("text=Aprovar").click(); await page.waitForSelector('.sgi .err:has-text("internet")');
  await page.context().setOffline(false); await page.locator(".sgi").locator("text=Aprovar").click(); await page.locator(".sgi").locator("text=Aprovada").waitFor();
  assert.deepEqual(page.errors, []); await page.close();
  page = await app.open("#/ano", { cookie: app.admin }); assert.equal(await page.locator("#sug").count(), 0); await page.close();
});

for (const width of [1280, 390]) test(`observações do subitem em tópicos e tarefas novas (${width})`, opts, async () => {
  const agent = await link(), find = async () => (await app.call("GET", "/api/planner/year/2026")).plans.flatMap((p) => p.items).flatMap((i) => i.subitems)[0];
  const sub = await find(), before = "ver o <b>frete</b> e pedir orçamento";
  await app.call("PUT", `/api/planner/plan-subitems/${sub.id}`, { ...sub, note: before, checks: [{ text: "Medir", done: true }] });
  await propose(agent.key, "propor_mudar_subitem", { id: sub.id, feito: !sub.done, observacao: "• Ver o <b>frete</b>\n• Pedir orçamento", checklist: ["Ligar para a gráfica"] });
  const page = await app.open("#/planos", { width });
  await page.click("#sug"); await page.waitForSelector("dialog[open]");
  const blocks = page.locator(".sg-t");
  assert.equal(await blocks.count(), 2);
  assert.equal(await blocks.nth(0).locator("del").textContent(), before);
  assert.deepEqual((await blocks.nth(0).locator("p").innerText()).split("\n"), ["• Ver o <b>frete</b>", "• Pedir orçamento"]);
  assert.match(await blocks.nth(1).innerText(), /Tarefas a acrescentar\s+• Ligar para a gráfica/); assert.equal(await blocks.nth(1).locator("del").count(), 0);
  await page.click('[data-do="approve"]'); await page.locator("text=Aprovada").waitFor();
  assert.deepEqual((await find()).checks.map((c) => [c.text, c.done]), [["Medir", true], ["Ligar para a gráfica", false]]);
  await page.click('[data-do="undo"]'); await page.locator("text=Desfeita").waitFor();
  assert.equal((await find()).note, before);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  assert.deepEqual(page.errors, []); await page.close();
  await app.call("DELETE", `/api/agents/${agent.id}`);
});
