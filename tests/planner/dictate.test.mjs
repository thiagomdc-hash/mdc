/* Microfone nos campos de texto (dictate.js), com um reconhecimento de voz de mentira. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start, workday } from "./browser.mjs";

const opts = { skip, timeout: 60000 }, DAY = "2026-12-23";
let app;
before(async () => { if (skip) return; app = await start({ data: example() }); await workday(app, DAY, "start 08:00, stop 17:00"); });
after(async () => { await app?.stop(); await closeBrowser(); });
const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };

const fake = () => {
  window.webkitSpeechRecognition = undefined;
  window.SpeechRecognition = class {
    start() { window.rec = this; this.on = true; setTimeout(() => this.onstart?.()); }
    stop() { this.stopped = true; setTimeout(() => this.end()); }
    abort() { this.on = false; }
    end() { this.on = false; this.onend?.(); }
    say(...parts) { this.onresult?.({ results: parts.map((transcript) => [{ transcript }]) }); }
    fail(error) { this.onerror?.({ error }); this.end(); }
  };
};
const open = (hash, options) => app.open(hash, { init: fake, ...options });
const say = (page, ...parts) => page.evaluate((p) => window.rec.say(...p), parts);
const listening = (page) => page.locator(".mc.on").count();
const micOf = (page, field) => page.locator(`.mc:has(${field}) .mc-b`);
const note = async () => (await app.call("GET", `/api/day/${DAY}`)).note;
const manual = async (options) => { const page = await open(`#/day/${DAY}`, options); await page.locator("[data-add]").first().click(); await page.waitForSelector("dialog[open]"); return page; };
async function subitem(page) {
  await page.evaluate(async () => {
    const [d, data] = await Promise.all([import("/planner/dialogs.js"), fetch("/api/planner/year/2026").then((r) => r.json())]);
    const item = data.plans.flatMap((p) => p.items).find((i) => i.start && i.subitems.length);
    d.openSubitem({ state: { data, year: 2026 }, commit() {}, fail(e) { throw e; } }, { item, sub: item.subitems[0] }, true);
  });
}

test("o que é dito entra no fim do campo e Salvar grava", opts, async () => {
  const page = await open("#/ano");
  await page.click('header [data-a="new"]'); await page.fill("#ft", "Consulta");
  await micOf(page, "#ft").click();
  assert.equal(await listening(page), 1);
  assert.equal(await page.textContent(".mc-s"), "Ouvindo… toque de novo para parar");
  assert.equal(await page.evaluate(() => window.rec.lang), "pt-BR");
  assert.equal(await page.evaluate(() => document.activeElement.id), "ft");
  await say(page, "com o"); await say(page, "com o dentista", " às nove");
  assert.equal(await page.inputValue("#ft"), "Consulta com o dentista às nove");
  await micOf(page, "#fn").click(); // outro campo: o primeiro para sozinho
  assert.equal(await listening(page), 1);
  await say(page, "levar exames");
  assert.equal(await page.inputValue("#fn"), "Levar exames");
  await page.click("dialog .go"); await page.waitForSelector("dialog:not([open])", { state: "attached" });
  const saved = (await app.call("GET", "/api/planner/year/2026")).events.find((e) => e.title === "Consulta com o dentista às nove");
  assert.equal(saved?.note, "Levar exames");
  assert.equal(await page.evaluate(() => window.rec.on), false);
  assert.deepEqual(page.errors, []);
});

test("para com outro toque, no silêncio, ao digitar e ao fechar", opts, async () => {
  const page = await manual(), field = "[name=note]", mic = micOf(page, field);
  await mic.click(); await say(page, "um"); await mic.click();
  await until(async () => !(await listening(page)), "outro toque");
  assert.equal(await page.locator(".mc-s").count(), 0);
  await mic.click(); await say(page, "dois"); await page.clock.runFor(6500);
  await until(async () => !(await listening(page)), "silêncio");
  await mic.click(); await page.focus(field); await page.keyboard.press("End"); await page.keyboard.type("!");
  assert.equal(await listening(page), 0);
  assert.equal(await page.inputValue(field), "Um dois!");
  await mic.click(); await page.keyboard.press("Escape");
  await until(async () => !(await page.evaluate(() => window.rec.on)), "janela fechada");
  assert.deepEqual(page.errors, []);
});

test("a Observação do dia grava no fim do ditado, mesmo ao trocar de tela", opts, async () => {
  const page = await open(`#/day/${DAY}`), mic = micOf(page, "#day-note");
  await mic.click(); await say(page, "reunião externa");
  assert.ok(!(await note()));
  await mic.click(); await until(async () => (await note()) === "Reunião externa", "gravou ao parar");
  await mic.click(); await say(page, "pela manhã"); await page.evaluate(() => { location.hash = "#/reports"; });
  await until(async () => (await note()) === "Reunião externa pela manhã", "gravou ao sair");
  assert.deepEqual(page.errors, []);
});

test("checklist: Enter guarda a tarefa ditada e começa outra vazia", opts, async () => {
  const page = await open("#/planos", { width: 390, height: 844 });
  await subitem(page);
  assert.equal(await page.inputValue("#ft").then(Boolean), true);
  const title = micOf(page, "#ft");
  await page.locator("#fa").focus(); assert.equal(await title.isVisible(), false);
  await page.locator("#ft").focus(); assert.equal(await title.isVisible(), true);
  const before = await page.locator(".ci").count();
  await micOf(page, "#fa").tap(); await say(page, "pedir orçamento"); await page.press("#fa", "Enter");
  assert.equal(await page.locator(".ci").count(), before + 1);
  assert.equal(await page.locator(".ci input").last().inputValue(), "Pedir orçamento");
  assert.deepEqual([await page.inputValue("#fa"), await listening(page)], ["", 0]);
  assert.deepEqual(page.errors, []);
});

test("avisos de erro e limite do campo", opts, async () => {
  let page = await manual(); const mic = micOf(page, "[name=note]");
  for (const [error, text] of [["not-allowed", /permita o microfone/], ["network", /precisa de internet/], ["no-speech", /Não ouvi nada/], ["audio-capture", /Nenhum microfone/]]) {
    await mic.click(); await page.evaluate((e) => window.rec.fail(e), error);
    assert.match(await page.textContent(".mc-s"), text); assert.equal(await listening(page), 0);
  }
  assert.deepEqual(page.errors, []);
  page = await open("#/ano"); await page.click('header [data-a="new"]');
  await micOf(page, "#ft").click(); await say(page, "a".repeat(200));
  assert.equal((await page.inputValue("#ft")).length, 120);
  assert.match(await page.textContent(".mc-s"), /até 120 letras/);
  assert.deepEqual(page.errors, []);
});

test("sem reconhecimento de voz no navegador, os campos ficam como antes", opts, async () => {
  const page = await manual({ init: () => { window.SpeechRecognition = window.webkitSpeechRecognition = undefined; } });
  assert.equal(await page.locator(".mc, .mc-b").count(), 0);
  assert.ok(await page.isVisible("[name=note]"));
  assert.deepEqual(page.errors, []);
});
