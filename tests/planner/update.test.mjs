/* Botão Atualizar, no topo de todas as telas: traz os dados e, se houver, a versão nova do app. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start } from "./browser.mjs";

let app;
const opts = { skip };
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });
const said = (page, text) => page.waitForSelector(`#toast:has-text("${text}")`);

test("Atualizar traz o que mudou em outro aparelho, sem sair do mês aberto", opts, async () => {
  let page = await app.open("#/planos"); await app.call("POST", "/api/planner/plans", { year: 2026, name: "Plano de fora" });
  assert.ok(!(await page.textContent("#v")).includes("Plano de fora"));
  await page.click("#upd"); await page.waitForSelector('#v:has-text("Plano de fora")'); await said(page, "Atualizado"); assert.deepEqual(page.errors, []); await page.close();
  page = await app.open("#/ano", { width: 390 }); await page.click('.cr [data-a="zoom-month"] >> nth=-1'); const month = await page.getAttribute(".cr", "aria-label");
  await page.click("#upd"); await said(page, "Atualizado"); assert.equal(await page.getAttribute(".cr", "aria-label"), month); await page.close();
  page = await app.open("#/"); await app.call("POST", "/api/day/2026-12-24/events", { event_type: "start", time: "08:07:00", note: null });
  await page.click("#upd"); await page.waitForSelector('#v:has-text("08:07")'); await said(page, "Atualizado"); assert.deepEqual(page.errors, []); await page.close();
});

test("com versão nova no servidor o app recarrega; sem internet ele avisa e nada muda", opts, async () => {
  const page = await app.open("#/settings"); await page.route("**/api/health", (r) => r.fulfill({ json: { ok: true, version: "99.0.0" } }));
  await page.evaluate(() => { window.old = true; }); await page.click("#upd");
  await page.waitForFunction(() => !window.old && document.querySelector("#upd")); await page.waitForSelector('#app-version:has-text("Toque em Atualizar")');
  await page.unroute("**/api/health"); await page.context().setOffline(true); await page.click("#upd"); await said(page, "Sem conexão");
  assert.ok(await page.isVisible("#app-version")); assert.equal(await page.isDisabled("#upd"), false); assert.deepEqual(page.errors, []); await page.close();
});

test("o topo cabe em todas as telas, com o aviso de sugestões, e os botões têm área de toque", opts, async () => {
  const { key } = await app.call("POST", "/api/agents", { name: "Muse", planner: true, propose: true });
  await fetch(`${app.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propor_nova_data", arguments: { titulo: "Teste", inicio: "2026-12-29" } } }) });
  await Promise.all([320, 360, 390, 1280].flatMap((width) => ["#/ano", "#/planos", "#/", "#/reports", "#/settings"].map(async (hash) => {
    const page = await app.open(hash, { width }); await page.waitForSelector("#sug");
    const h = await page.evaluate(() => { const all = [...document.querySelectorAll("header.row>*")].filter((e) => e.offsetWidth && !e.matches(".grow")).map((e) => e.getBoundingClientRect()), u = document.querySelector("#upd").getBoundingClientRect();
      return { wide: document.documentElement.scrollWidth, row: Math.max(...all.map((r) => r.top)) < Math.min(...all.map((r) => r.bottom)), inside: all.every((r) => r.left >= 0 && r.right <= innerWidth), apart: all.every((r, i) => all.every((q, j) => i >= j || r.right <= q.left + 1 || q.right <= r.left + 1)), touch: u.width >= 40 && u.height >= 44 }; });
    assert.deepEqual(h, { wide: width, row: true, inside: true, apart: true, touch: true }, `${hash} ${width}`); await page.close();
  })));
});

for (const width of [1280, 390]) test(`o aviso aparece no centro da tela, com o texto no meio (${width})`, opts, async () => {
  const page = await app.open("#/", { width }); await page.click("#upd"); await said(page, "Atualizado");
  const d = await page.evaluate(() => { const t = document.querySelector("#toast"), b = t.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(t); const x = r.getBoundingClientRect(); return [b.left + b.width / 2 - innerWidth / 2, x.top + x.height / 2 - b.top - b.height / 2].map(Math.abs); });
  assert.ok(d.every((v) => v <= 1.5), String(d)); await page.waitForSelector("#toast", { state: "hidden" }); await page.close();
});
