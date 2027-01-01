/* Planos > Horas: o que foi apontado no Ponto, por plano, na semana, no mês e no ano. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";
import { plans } from "./worklog-plans.mjs";

const opts = { skip, timeout: 60000 }, D = "2026-12-22";
let app;
before(async () => {
  if (skip) return;
  app = await start({ now: `${D}T20:00:00` });
  const ids = await plans(app), add = (day, title, time, end) => app.call("POST", `/api/day/${day}/tasks`, { item_id: ids[title], time, end });
  await workday(app, "2026-12-02", "start 08:00, stop 12:00"); await workday(app, D, "start 08:00, pause 12:00, resume 13:00, stop 17:00");
  await add("2026-12-02", "Relatório anual", "08:00"); await add(D, "Treinamento", "09:00"); await add(D, "Meu site", "18:00", "19:15");
});
after(async () => { await app?.stop(); await closeBrowser(); });
const text = async (page) => (await page.innerText(".ph")).replace(/\s+/g, " ");

for (const width of [1280, 390, 320]) test(`horas por plano: períodos, categoria e cartão (${width})`, opts, async () => {
  const page = await app.open("#/planos", { width }); await page.waitForSelector(".kk");
  assert.match(await page.innerText('.kk:has-text("Treinamento")'), /7:00 no Ponto/);
  assert.match(await page.innerText('.kk:has-text("Meu site")'), /1:15 pessoal/);
  await page.click(".kt >> text=Horas");
  // abre no mês
  assert.match(await text(page), /dezembro.* Trabalho 12:00 .*Treinamento.* 7:00 58% .*Relatório anual.* 5:00 42% Pessoal 1:15 Meu site.* 1:15 100%/i);
  await page.click(".ph >> text=Semana");
  assert.match(await text(page), /21 a 27 de dezembro.* Trabalho 8:00 .*Treinamento.* 7:00 88% .*Relatório anual.* 1:00 13%/i);
  await page.click(".ph >> text=Ano"); assert.match(await text(page), /Trabalho 12:00/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // categoria: só os planos dela
  await page.click(".kp >> text=Projetos"); assert.doesNotMatch(await text(page), /Treinamento/); assert.match(await text(page), /Pessoal 1:15/);
  await page.click(".kp >> text=Todas");
  // o nome abre o plano
  await page.click(".ph >> text=Treinamento"); await page.waitForSelector("dialog[open]"); assert.equal(await page.inputValue("#ft"), "Treinamento");
  assert.deepEqual(page.errors, []);
});

test("virada do ano: a semana aparece mesmo sem planos no ano novo", opts, async () => {
  const next = await start({ now: "2027-01-01T20:00:00" });
  try {
    const ids = await plans(next), day = "2026-12-30"; await workday(next, day, "start 08:00, stop 10:00");
    await next.call("POST", `/api/day/${day}/tasks`, { item_id: ids["Treinamento"], time: "08:00" });
    const page = await next.open("#/planos"); await page.click(".kt >> text=Horas"); await page.click(".ph >> text=Semana");
    assert.match(await text(page), /28 de dezembro a 3 de janeiro.*Treinamento.* 2:00 100%/i); assert.deepEqual(page.errors, []);
  } finally { await next.stop(); }
});

test("sem horas apontadas, a tela diz o que fazer", opts, async () => {
  const empty = await start({ now: `${D}T20:00:00` });
  try {
    await plans(empty);
    const page = await empty.open("#/planos"); await page.click(".kt >> text=Horas");
    assert.match(await text(page), /Nenhuma hora apontada.*Trabalhando em/); assert.equal(await page.locator(".kk .kh").count(), 0);
    assert.deepEqual(page.errors, []);
  } finally { await empty.stop(); }
});
