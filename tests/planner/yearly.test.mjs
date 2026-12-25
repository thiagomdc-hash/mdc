/* Datas que se repetem todo ano, na janela e no calendário, e "Aprovar todas" nas sugestões. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

let app;
const opts = { skip, timeout: 60000 };
before(async () => { if (!skip) app = await start({}); });
after(async () => { await app?.stop(); await closeBrowser(); });
const events = async (y) => (await app.call("GET", `/api/planner/year/${y}`)).events.map((e) => [e.title, e.start]);
const type = async (name) => String((await app.call("GET", "/api/planner/year/2026")).types.find((t) => t.name === name).id);
const saved = (page) => page.waitForSelector("dialog:not([open])", { state: "attached" });

for (const width of [1280, 390]) test(`aniversário já vem anual, aparece no outro ano e muda sem perder o primeiro (${width})`, opts, async () => {
  const page = await app.open("#/ano", { width }); await page.waitForSelector(".gr");
  await page.locator('[data-a="new"]:visible').first().click(); await page.waitForSelector("dialog[open]");
  assert.equal(await page.isChecked("#fy"), false);
  await page.selectOption("#fk", await type("Aniversário"));
  assert.deepEqual([await page.isChecked("#fy"), await page.inputValue("#fz")], [true, "ok"]);
  await page.selectOption("#fk", await type("Visita"));
  assert.deepEqual([await page.isChecked("#fy"), await page.inputValue("#fz")], [false, "tbd"], "segue o tipo até a pessoa mexer");
  await page.selectOption("#fk", await type("Aniversário"));
  await page.fill("#ft", "Ana"); await page.fill("#fs", "2026-12-10"); await page.fill("#fe", "2026-12-10");
  assert.ok(await page.evaluate(() => { const d = document.querySelector("dialog"); return d.scrollWidth <= d.clientWidth; }));
  await page.click("dialog .go"); await saved(page);
  assert.deepEqual(await events(2028), [["Ana", "2028-12-10"]]);
  // no ano seguinte: mostra a data daquele ano, e mudar o dia vale para todos
  await page.locator('[data-a="year"][data-v="1"]:visible').first().click(); await page.waitForSelector('.d[data-d^="2027-"]', { state: "attached", timeout: 8000 });
  const edit = async (fn) => {
    await page.evaluate(() => { const b = document.createElement("button"); b.dataset.a = "event"; b.dataset.v = window.eventId; document.querySelector("#v").append(b); b.click(); b.remove(); });
    await page.waitForSelector("dialog[open]"); await fn(); await page.click("dialog .go"); await saved(page);
  };
  const id = (await app.call("GET", "/api/planner/year/2027")).events[0].id; await page.evaluate((v) => { window.eventId = v; }, id);
  await edit(async () => { assert.equal(await page.inputValue("#fs"), "2027-12-10"); await page.fill("#ft", "Ana Paula"); });
  assert.deepEqual(await events(2026), [["Ana Paula", "2026-12-10"]]);
  await edit(async () => { await page.fill("#fs", "2027-12-11"); await page.fill("#fe", "2027-12-11"); });
  assert.deepEqual(await events(2026), [["Ana Paula", "2026-12-11"]]);
  await page.click('text=Desfazer'); await page.waitForTimeout(400);
  assert.deepEqual(await events(2026), [["Ana Paula", "2026-12-10"]]);
  assert.deepEqual(page.errors, []); await page.close(); await app.call("DELETE", `/api/planner/events/${id}`);
});

for (const width of [1280, 390]) test(`aprovar todas de uma vez (${width})`, opts, async () => {
  const agent = await app.call("POST", "/api/agents", { name: "Muse", planner: true, propose: true });
  const send = async (name, args) => (await (await fetch(`${app.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${agent.key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()).result;
  const made = await app.call("POST", "/api/planner/events", { title: "Reunião", start: "2026-12-20", end: "2026-12-20" });
  await send("propor_mudar_data", { id: made.id, titulo: "Outra" });
  for (const [n, d] of [["Ana", "03-04"], ["Beto", "07-19"], ["Clara", "10-02"]]) await send("propor_nova_data", { titulo: n, inicio: `2026-${d}`, tipo: "Aniversário" });
  await app.call("PUT", `/api/planner/events/${made.id}`, { title: "Reunião nova", start: "2026-12-20", end: "2026-12-20" });
  const page = await app.open("#/ano", { width }); await page.click("#sug"); await page.waitForSelector("dialog[open]");
  assert.match(await page.locator(".sgi").nth(1).innerText(), /Ana\s+04\/03\/2026, todo ano, tipo: Aniversário, situação: Certo/);
  const feet = await page.$$eval(".sg-f button", (l) => l.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.right, r.top, r.bottom]));
  const dialog = await page.$eval("dialog", (d) => [d.getBoundingClientRect().left, d.getBoundingClientRect().right, d.scrollWidth - d.clientWidth]);
  assert.ok(feet.length === 3 && feet.every((r) => r[0] >= dialog[0] && r[1] <= dialog[1]) && dialog[2] <= 0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) { const [a, b] = [feet[j], feet[i]]; assert.ok(a[1] + 4 <= b[0] || b[1] + 4 <= a[0] || a[3] + 4 <= b[2] || b[3] + 4 <= a[2], "botões sem se encostar"); }
  await page.click("#sug-ok"); await page.waitForFunction(() => document.querySelectorAll(".sgi .r.ok").length === 3);
  assert.equal(await page.locator("#sug-ok").count(), 0); assert.equal(await page.textContent("#sug"), "1", "a que mudou continua esperando");
  assert.equal((await events(2030)).length, 3);
  await page.locator(".sgi").nth(1).locator("text=Desfazer").click(); await page.locator(".sgi").nth(1).locator("text=Desfeita").waitFor();
  assert.equal((await events(2030)).length, 2);
  assert.deepEqual(page.errors, []); await page.close();
  for (const e of (await app.call("GET", "/api/planner/year/2026")).events) await app.call("DELETE", `/api/planner/events/${e.id}`);
  await app.call("DELETE", `/api/agents/${agent.id}`);
});
