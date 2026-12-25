/* Agentes de IA em Ajustes: ligar, copiar a chave, usar e desligar. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start } from "./browser.mjs";

let app;
const opts = { skip };
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });

const ask = (key, method, params) => fetch(`${app.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });

for (const width of [1280, 390]) test(`ligar, usar e desligar um agente (${width})`, opts, async () => {
  const page = await app.open("#/settings", { width, permissions: ["clipboard-read", "clipboard-write"] });
  await page.waitForSelector('#agents:has-text("Nenhum agente ligado")');
  await page.click("#agent-add"); await page.waitForSelector("dialog[open]");
  assert.deepEqual([await page.inputValue("#ag-name"), await page.isChecked("#ag-planner"), await page.isChecked("#ag-ponto")], ["Muse", true, false]);
  assert.match(await page.textContent("dialog"), /enviado à empresa dele/);
  // sem nada marcado ou sem nome não gera
  await page.uncheck("#ag-planner"); await page.click("#ag-make"); await page.waitForSelector('#toast:has-text("Escolha o que ele pode ver")');
  await page.check("#ag-planner"); await page.fill("#ag-name", " "); await page.click("#ag-make"); await page.waitForSelector('#toast:has-text("Dê um nome")');
  await page.fill("#ag-name", "Muse <b>"); await page.click("#ag-make"); await page.waitForSelector("#ag-key");
  const key = await page.inputValue("#ag-key"); assert.match(key, /^orb_/);
  assert.equal(await page.inputValue("#ag-url"), `${app.base}/mcp`);
  assert.equal(await page.textContent("#sh-t"), "Muse <b>, chave pronta");
  for (const [id, value] of [["ag-url", `${app.base}/mcp`], ["ag-key", key]]) {
    await page.click(`[data-copy="${id}"]`); await page.waitForSelector(`[data-copy="${id}"]:has-text("Copiado")`);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), value);
  }
  // tudo dentro da janela, com área de toque
  const fit = await page.evaluate(() => { const d = document.querySelector("dialog").getBoundingClientRect(); return [...document.querySelectorAll("dialog input, dialog button")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= d.left && r.right <= d.right && r.height >= 32; }); });
  assert.ok(fit); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.click("dialog [data-close]"); await page.waitForSelector("dialog", { state: "detached" });
  await page.waitForSelector('#agents:has-text("vê o Planner, ainda não usado")');
  assert.ok(!(await page.content()).includes(key) && !(await page.evaluate(() => JSON.stringify(localStorage))).includes(key), "a chave não fica guardada no aparelho");
  assert.equal((await ask(key, "tools/list")).status, 200);
  assert.ok(await page.evaluate(() => { const [p, r] = document.querySelectorAll('#agents > *'); return r.getBoundingClientRect().top - p.getBoundingClientRect().bottom >= 10; }), "respiro entre o texto e a lista");
  await page.reload(); await page.waitForSelector('#agents:has-text("vê o Planner, usado hoje às 12:0")');
  await page.click('#agents button:has-text("Desligar")'); assert.equal((await ask(key, "ping")).status, 200); // pede confirmação
  await page.click('#agents button:has-text("Confirmar")'); await page.waitForSelector('#agents:has-text("Nenhum agente ligado")');
  assert.equal((await ask(key, "ping")).status, 401);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test("cada conta vê só os próprios agentes; sem conexão a seção não atrapalha", opts, async () => {
  await app.call("POST", "/api/agents", { name: "Meu", planner: true, ponto: true });
  let page = await app.open("#/settings", { cookie: app.admin }); await page.waitForSelector('#agents:has-text("Nenhum agente ligado")'); await page.close();
  page = await app.open("#/settings"); await page.waitForSelector('#agents:has-text("vê o Planner e o Ponto, ainda não usado")');
  await page.context().setOffline(true); await page.click("#agent-add"); await page.click("#ag-make"); await page.waitForSelector('#toast:has-text("precisa de internet")');
  assert.ok(await page.isVisible("#ag-name"), "a janela continua aberta");
  await page.close();
  page = await app.open("#/"); await page.route("**/api/agents", (r) => r.fulfill({ status: 500, body: "" })); await page.click("#tabs ~ .grow ~ .gr, header .gr"); await page.waitForSelector("#logout");
  assert.match(await page.textContent("#agents"), /Não foi possível carregar/); await page.close();
});
