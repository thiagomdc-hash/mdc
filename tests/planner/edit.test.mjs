import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { EXAMPLE, closeBrowser, example, skip, start, twelve } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });
const year = (y = 2026) => app.call("GET", `/api/planner/year/${y}`);
const find = async (title, y) => (await year(y)).events.find((e) => e.title === title);
const saved = (page) => page.waitForSelector("dialog:not([open])", { state: "attached" });
const mark = (page, date) => page.locator(`.v .d[data-d="${date}"] .ht0`).first();
async function drag(page, a, b) {
  await a.scrollIntoViewIfNeeded();
  for (const [el, i] of [[a, 0], [b, 1]]) {
    const box = await el.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
    if (!i) await page.mouse.down();
  }
}

test("arrastar nas rodas e na régua abre a data com o período", opts, async () => {
  const page = await app.open("#/ano");
  await drag(page, mark(page, "2026-03-10"), mark(page, "2026-03-12"));
  assert.equal(await page.textContent(".v .cs .mt"), "3 dias");
  assert.equal(await page.locator(".v .sb").count(), 1);
  await page.mouse.up(); await page.waitForSelector("dialog[open]");
  assert.deepEqual([await page.inputValue("#fs"), await page.inputValue("#fe")], ["2026-03-10", "2026-03-12"]);
  await page.click("dialog >> text=Cancelar");
  await page.waitForSelector(".v .sb", { state: "detached" });
  await drag(page, mark(page, "2026-10-28"), mark(page, "2026-11-05"));
  assert.equal(await page.locator(".v .sb").count(), 2);
  assert.deepEqual(await page.locator(".v .cs .mt").allTextContents(), ["9 dias", "9 dias"]);
  await page.mouse.up(); await page.waitForSelector("dialog[open]"); await page.keyboard.press("Escape");
  const day = (n) => page.locator(`.st0 .d[data-d="2026-12-${n}"]`);
  await drag(page, day("08"), day("10")); await page.mouse.up();
  await page.fill("#ft", "Mudança"); await page.click("dialog .go"); await saved(page);
  await page.waitForSelector('#toast:has-text("Data incluída.")');
  assert.equal(await page.locator('.v .f:is([data-d="2026-12-08"],[data-d="2026-12-09"],[data-d="2026-12-10"])').count(), 3);
  await page.click("#toast button"); await page.waitForSelector('.ln2:not(:has-text("Mudança"))');
  assert.equal(await find("Mudança"), undefined);
  assert.deepEqual(page.errors, []);
});

test("clicar numa roda mostra o mês e, num dia, o que há nele", opts, async () => {
  for (const width of [1280, 390]) {
    const page = await app.open("#/ano", { width }); await twelve(page);
    await page.locator('.sg[data-v="2026-10"]').click(); await page.clock.runFor(400);
    await page.waitForFunction(() => { const r = document.querySelector(".mt0 h2").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    assert.equal(await page.textContent(".mt0 h2"), "Outubro");
    await page.locator('.st0 .d[data-d="2026-10-12"]').click();
    assert.match(await page.textContent("dialog"), /12 de outubro.*Segunda, Nossa Senhora Aparecida.*Parque/s);
    await page.click('dialog .nx:has-text("Parque")');
    assert.equal(await page.inputValue("#ft"), "Parque");
    await page.close();
  }
});

test("editar, excluir e desfazer devolvem a data igual", opts, async () => {
  const page = await app.open("#/ano"), { id, ...old } = await find("Visita da família");
  await page.click(".ln2 .lb"); await page.selectOption("#fz", "unsure"); await page.fill("#fn", "Trazer mala"); await page.click("dialog .go");
  await page.waitForSelector("#toast:has-text('Data alterada.')");
  assert.deepEqual({ ...(await find("Visita da família")), id: 0 }, { ...old, id: 0, status: "unsure", note: "Trazer mala" });
  await page.click("#toast button"); await page.waitForSelector("#toast", { state: "hidden" });
  await page.waitForFunction(async () => (await (await fetch("/api/planner/year/2026")).json()).events.some((e) => e.title === "Visita da família" && !e.note));
  await page.click(".ln2 .lb"); await page.click("dialog [data-a=del]");
  await page.waitForSelector(".ln2 .vz0"); await page.click("#toast button"); await page.waitForSelector(".ln2 .lb");
  assert.deepEqual({ ...(await find("Visita da família")), id }, { ...old, id });
});

test("título com HTML aparece como texto", opts, async () => {
  const page = await app.open("#/ano"), title = "<img src=x onerror=alert(1)>";
  let alerts = 0; page.on("dialog", (d) => { alerts++; d.dismiss(); });
  await page.locator('.st0 .d[data-d="2026-12-15"]').click();
  await page.fill("#ft", title); await page.click("dialog .go"); await page.waitForSelector(".ln2 .ou");
  assert.match(await page.textContent(".ln2"), /<img src=x/);
  assert.match(await page.textContent('.v .d[data-d="2026-12-15"] title'), /<img src=x/);
  await page.locator('.st0 .d[data-d="2026-12-15"]').click();
  assert.match(await page.textContent("dialog .nx"), /<img src=x/);
  await page.click("dialog >> text=Fechar"); await page.locator('.sg[data-v="2026-12"]').dblclick(); await page.waitForSelector(".cr");
  assert.match(await page.textContent(".cr"), /<img src=x/);
  await page.goto(`${app.base}/#/planos`); await page.waitForSelector(".kb");
  await page.click('.kc[data-st="todo"] .kn'); await page.fill("#ft", title); await page.fill("#fs", "2026-12-20"); await page.fill("#fe", "2026-12-30"); await page.click("dialog .go"); await page.waitForSelector('.kk:has-text("<img")');
  for (const view of ["Cronograma", "Checklist"]) { await page.click(`.kt >> text=${view}`); assert.match(await page.textContent(".bx"), /<img src=x/); }
  assert.equal(await page.locator("#v img, dialog img").count(), 0);
  assert.equal(alerts, 0);
  const data = await year();
  await app.call("DELETE", `/api/planner/events/${data.events.find((e) => e.title === title).id}`);
  await app.call("DELETE", `/api/planner/plan-items/${data.plans.flatMap((p) => p.items).find((i) => i.title === title).id}`);
});

test("sem rede ou com a sessão vencida, o formulário fica", opts, async () => {
  const page = await app.open("#/ano");
  await page.locator('.st0 .d[data-d="2026-12-16"]').click(); await page.fill("#ft", "Dentista");
  await page.context().setOffline(true); await page.click("dialog .go");
  await page.waitForSelector('#er:has-text("Sem conexão")');
  assert.equal(await page.inputValue("#ft"), "Dentista");
  assert.ok(await page.isEnabled("dialog .go"));
  await page.context().setOffline(false); await page.context().clearCookies(); await page.click("dialog .go");
  await page.waitForSelector('#er:has-text("Sua sessão expirou")');
  assert.equal(await page.inputValue("#ft"), "Dentista");
  await page.click("dialog >> text=Cancelar"); await page.waitForSelector(".login");
});

test("ajustes: tipos, períodos de trabalho e início do ano", opts, async () => {
  const page = await app.open("#/ano"), open = () => page.click('header [aria-label="Ajustes"]');
  await open(); await page.click("dialog >> text=+ Tipo de data"); await page.fill("#ft", "Curso"); await page.click("dialog .go"); await page.waitForSelector('.key button:has-text("Curso")');
  await open(); await page.click('dialog .nx:has-text("Visita")'); await page.fill("#ft", "Família"); await page.click("dialog .go"); await page.waitForSelector('.key button:has-text("Família")');
  await open(); await page.click('dialog .nx:has-text("Família")'); await page.click("dialog [data-a=del]");
  await page.waitForSelector(".key:not(:has-text('Família'))");
  assert.equal((await find("Visita da família")).type_id, null);
  await page.click("#toast button"); await page.waitForSelector('.key button:has-text("Família")');
  assert.ok((await find("Visita da família")).type_id);
  await open(); await page.click('dialog .nx:has-text("Feriado")'); assert.equal(await page.locator("dialog [data-a=del]").count(), 0); await page.keyboard.press("Escape");
  await page.click('.key button:has-text("dias úteis")'); await page.fill("#fe", "2026-01-01"); await page.click("dialog .go");
  await page.waitForSelector('#er:has-text("Confira as datas do período.")'); await page.keyboard.press("Escape");
  await open(); await page.selectOption("#sm", "4"); await page.waitForFunction(() => document.querySelector(".tw .mt").textContent === "Abr");
  await page.selectOption("#sm", "1"); await page.waitForFunction(() => document.querySelector(".tw .mt").textContent === "Jan");
  assert.deepEqual(page.errors, []);
});

test("importar e exportar por Ajustes", opts, async () => {
  const page = await app.open("#/ano", { cookie: app.admin }), dir = mkdtempSync(join(tmpdir(), "imp-"));
  const pick = async (path) => { await page.click('header [aria-label="Ajustes"]'); await page.setInputFiles("#imp", path); };
  writeFileSync(join(dir, "a.json"), "nada"); await pick(join(dir, "a.json"));
  await page.waitForSelector('#er:has-text("não é um arquivo do Planner")'); await page.keyboard.press("Escape");
  const bad = example(); bad.events[0].end = "2020-01-01"; writeFileSync(join(dir, "b.json"), JSON.stringify(bad)); await pick(join(dir, "b.json"));
  await page.waitForSelector('#er:has-text("A data final não pode ser antes da inicial.")'); await page.keyboard.press("Escape");
  await pick(EXAMPLE); await page.waitForSelector("#toast:has-text(\"Importado: 15 datas e 14 itens de planos.\")"); await page.waitForSelector(".bc >> nth=4");
  assert.match(await page.textContent(".sg.on"), /1 data/);
  await page.click('header [aria-label="Ajustes"]');
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("dialog >> text=Exportar")]);
  assert.equal(file.suggestedFilename(), "planner-2026-12-24.json");
});
