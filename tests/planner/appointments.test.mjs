import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

// Agenda sem nenhum calendário ligado
const opts = { skip };
let app;
before(async () => { if (!skip) app = await start({ now: "2026-12-23T09:40:00" }); });
after(async () => { if (!skip) { await app.stop(); await closeBrowser(); } });
const agenda = async (width = 1280) => { const page = await app.open("#/agenda", { width }); await page.waitForSelector(".re-c"); return page; };
const values = (page) => page.$$eval("#f input", (all) => Object.fromEntries(all.map((i) => [i.id, i.value])));
const week = async (day = "2026-12-21") => (await app.call("GET", `/api/planner/agenda?start=${day}`)).meetings;
const wipe = async () => { for (const day of ["2026-12-21", "2026-12-28"]) for (const m of await week(day)) await app.call("DELETE", `/api/planner/appointments/${m.id}`); };
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("a semana já abre pronta para usar", opts, async () => {
  for (const width of [1280, 800, 390]) {
    const page = await agenda(width);
    assert.match(await page.getAttribute(".re-c", "aria-label"), /Livre sem compromissos hoje/);
    assert.equal(await page.locator(".re-w:visible").count(), width === 390 ? 0 : 1);
    assert.match(await page.innerText(".re-e"), width === 390 ? /^Toque em \+/ : /^Clique num horário/);
    assert.equal(await sideways(page), 0); assert.deepEqual(page.errors, []); await page.close();
  }
});

test("incluir pelo botão, mudar e excluir com desfazer", opts, async () => {
  const page = await agenda();
  await page.click('header [data-a="new-appt"]');
  assert.deepEqual(await values(page), { ft: "", fn: "", fs: "2026-12-23", fh: "10:00", fg: "11:00" });
  await page.click("#f .go"); await page.waitForFunction(() => /Dê um título/.test(document.querySelector("#er").textContent));
  await page.fill("#ft", "Dentista"); await page.fill("#fh", "15:00"); await page.locator("#fh").blur();
  assert.equal((await values(page)).fg, "16:00"); // o fim acompanha
  await page.fill("#fg", "14:00"); await page.click("#f .go"); await page.waitForFunction(() => /depois do início/.test(document.querySelector("#er").textContent));
  await page.fill("#fg", "15:30"); await page.click("#f .go"); await page.waitForSelector('.re-b:has-text("Dentista")');
  assert.match(await page.getAttribute(".re-c", "aria-label"), /até o próximo/);
  await page.click('.re-b:has-text("Dentista")'); await page.fill("#ft", "Dentista novo"); await page.click("#f .go");
  await page.click('.re-b:has-text("Dentista novo")'); await page.click("#f [data-a=del]"); await page.waitForFunction(() => !document.querySelector(".re-b"));
  await page.click('#toast button'); await page.waitForSelector('.re-b:has-text("Dentista novo")');
  assert.deepEqual(page.errors, []); await wipe();
});

test("clicar num horário livre da semana começa ali", opts, async () => {
  const page = await agenda();
  await page.locator('.re-g>[data-a="slot"]').nth(3).click({ position: { x: 40, y: 50 * 6 + 30 } }); // quinta, 14h30
  const v = await values(page); assert.deepEqual([v.fs, v.fh, v.fg], ["2026-12-24", "14:30", "15:30"]);
  await page.fill("#ft", "Almoço"); await page.click("#f .go"); await page.waitForSelector('.re-b:has-text("Almoço")');
  assert.equal(await page.getAttribute('.re-h [data-v="2026-12-24"]', "aria-pressed"), "true");
  assert.deepEqual(page.errors, []); await wipe();
});

test("noutra semana, a tela vai até ele, também quando muda o ano", opts, async () => {
  const page = await agenda(390);
  await page.tap('header [data-a="new-appt"]'); await page.fill("#ft", "Exame"); await page.fill("#fs", "2027-01-01"); await page.tap("#f .go");
  await page.waitForFunction(() => document.querySelector("#yl").textContent === "28 a 1" && /Exame/.test(document.querySelector(".re-1")?.textContent));
  assert.equal(await sideways(page), 0);
  // no celular não há grade: a linha toda da lista abre o compromisso
  await page.locator(".re-1 .rn-l em").first().tap({ force: true }); assert.match(await page.textContent("#dt"), /Editar compromisso/);
  await page.fill("#ft", "Exame de sangue"); await page.tap("#f .go"); await page.waitForFunction(() => /Exame de sangue/.test(document.querySelector(".re-1")?.textContent));
  await page.locator(".re-1 .rn-l button").tap(); await page.tap("#f [data-a=del]"); await page.waitForFunction(() => !document.querySelector(".re-1 .rn-l"));
  assert.deepEqual(page.errors, []); await wipe();
});

test("dia inteiro vira data, aparece na semana e abre para mudar", opts, async () => {
  const page = await agenda();
  await page.click('header [data-a="new-appt"]'); await page.fill("#ft", "Mudança"); await page.fill("#fs", "2026-12-26"); await page.click('#f [data-a="all-day"]');
  assert.match(await page.textContent("#dt"), /Incluir data/); const v = await values(page); assert.deepEqual([v.ft, v.fs, v.fe], ["Mudança", "2026-12-26", "2026-12-26"]);
  await page.click("#f .go"); await page.waitForSelector('.re-n button:has-text("Mudança")');
  await page.click('.re-n button:has-text("Mudança")'); assert.match(await page.textContent("#dt"), /Editar data/);
  await page.click("#f [data-a=del]"); await page.waitForFunction(() => !/Mudança/.test(document.querySelector(".re-w").textContent)); assert.deepEqual(page.errors, []);
});

test("aparece no Ponto ao voltar, e a rotina desvia dele", opts, async () => {
  const page = await agenda(); await page.evaluate(() => { location.hash = "#/"; }); await page.waitForSelector("#timer"); await page.waitForTimeout(200);
  assert.equal(await page.locator("#rn").count(), 0);
  await app.call("POST", "/api/planner/routines", { name: "Academia", color: "#7a5577", goal: 7, minutes: 60, prefer: "evening" });
  await page.evaluate(() => { location.hash = "#/agenda"; }); await page.click('header [data-a="new-appt"]');
  await page.fill("#ft", "Aula"); await page.fill("#fh", "17:00"); await page.locator("#fh").blur(); await page.click("#f .go"); await page.waitForSelector('.re-b:has-text("Aula")');
  assert.match(await page.textContent(".re-r"), /cabe das 18:15/);
  await page.evaluate(() => { location.hash = "#/"; }); await page.waitForSelector("#rn li"); assert.equal(await page.textContent("#rn header"), "Compromissos1 hoje, 1 hVer a semana");
  assert.deepEqual(page.errors, []); await wipe();
});
