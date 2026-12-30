import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";
import "../../app/static/meetings.js";
import "../../app/static/routines.js";
import { center, dialStart, lanes, mondayOf, weekDays } from "../../app/static/planner/agenda.js";

const NOW = { date: "2026-12-23", min: 9 * 60 + 40 }, M = globalThis.MEETINGS;
const meet = (from, to, title = "Reunião", date = "2026-12-23") => ({ title, place: "", start: `${date}T${from}`, end: `${date}T${to}`, all_day: false });
const day = (list, now = NOW, date = "2026-12-23") => M.day(list, date, now);

test("estado de cada reunião e tempo total sem contar duas vezes", () => {
  const d = day([meet("14:00", "15:00"), meet("08:30", "09:40"), meet("09:30", "10:00"), meet("14:30", "15:30")]);
  assert.deepEqual(d.timed.map((m) => [m.start.slice(11), m.state, !!m.next]), [["08:30", "past", false], ["09:30", "now", false], ["14:00", "ahead", true], ["14:30", "ahead", false]]);
  assert.equal(d.total, 180); assert.equal(M.count(d), "4 compromissos, 3 h");
  assert.deepEqual(day([meet("08:00", "09:00")], NOW, "2026-12-23").timed[0].state, "past");
  assert.equal(M.span(80), "1 h 20"); assert.equal(M.plural(1), "1 compromisso");
});

test("reunião que vira a noite aparece nos dois dias; a de dia inteiro fica à parte", () => {
  const list = [{ ...meet("23:00", "00:00"), end: "2026-12-24T01:00" }, { title: "Curso", place: "", start: "2026-12-23T00:00", end: "2026-12-25T00:00", all_day: true }];
  const [a, b, c] = ["2026-12-23", "2026-12-24", "2026-12-25"].map((d) => day(list, NOW, d));
  assert.deepEqual([a.timed[0].from, a.timed[0].to, b.timed[0].from, b.timed[0].to], [1380, 1440, 0, 60]);
  assert.deepEqual([a, b, c].map((d) => [d.timed.length, d.allDay.length]), [[1, 1], [1, 1], [0, 0]]);
  assert.match(M.rows(a), /até meia-noite/);
});

test("nomes de reunião não viram código", () => assert.doesNotMatch(M.rows(day([meet("10:00", "11:00", "<img src=x onerror=1>")])), /<img/));

test("centro do relógio em cada momento do dia", () => {
  const list = [meet("08:30", "09:00"), meet("10:00", "11:00"), meet("16:00", "16:30")], on = (min) => center(day(list, { ...NOW, min }));
  assert.deepEqual(on(580), ["20 min", "até o próximo", "livre depois das 16:30"]);
  assert.deepEqual(on(630), ["30 min", "até terminar", "próximo às 16:00"]);
  assert.deepEqual(on(970), ["20 min", "até terminar", "livre depois das 16:30"]);
  assert.deepEqual(on(1000), ["Livre", "pelo resto do dia", ""]);
  assert.deepEqual(center(day([])), ["Livre", "sem compromissos hoje", ""]);
  assert.deepEqual(center(day(list, { date: "2026-12-22", min: 0 })), ["3", "compromissos", "2 h"]);
});

test("relógio começa às 8 e se desloca para o que fica fora", () => {
  const first = (...m) => dialStart(day(m).timed);
  assert.equal(first(), 8); assert.equal(first(meet("08:00", "20:00")), 8); assert.equal(first(meet("06:30", "07:00")), 6);
  assert.equal(first(meet("14:00", "21:30")), 10); assert.equal(first(meet("19:00", "23:00")), 11);
});

test("reuniões juntas dividem a largura; as separadas ocupam tudo", () => {
  const spots = lanes(day([meet("09:00", "10:00"), meet("09:30", "11:00"), meet("10:00", "10:30"), meet("14:00", "14:05"), meet("14:10", "14:20"), meet("16:00", "17:00")]).timed);
  assert.deepEqual(spots.map((s) => [s.lane, s.of]), [[0, 2], [1, 2], [0, 2], [0, 2], [1, 2], [0, 1]]);
});

test("fim de semana só aparece quando importa", () => {
  const days = (meetings, selected, date) => weekDays({ start: "2026-12-21", meetings }, selected, { date, min: 0 }).length;
  assert.equal(days([], "2026-12-23", "2026-12-23"), 5); assert.equal(days([], "2026-12-26", "2026-12-23"), 6);
  assert.equal(days([meet("09:00", "10:00", "x", "2026-12-27")], "2026-12-23", "2026-12-23"), 6);
  assert.equal(mondayOf("2026-12-27"), "2026-12-21"); assert.equal(mondayOf("2026-12-21"), "2026-12-21");
});

// ------------------------------------------------------------ telas
const opts = { skip };
let app;
const WEEK = [["2026-12-21", "09:00", "10:00", "Planejamento", "Teams"], ["2026-12-22", "10:00", "11:00", "Fornecedor"], ["2026-12-22", "10:30", "11:30", "Entrevista"],
  ["2026-12-23", "08:30", "09:00", "Alinhamento", "Teams"], ["2026-12-23", "10:00", "11:00", "Conversa com cliente", "Teams"], ["2026-12-23", "16:00", "16:30", "Fechamento"],
  ["2026-12-24", null, null, "Meio expediente"], ["2026-12-29", "09:00", "10:00", "Semana seguinte"]];
before(async () => { if (skip) return; app = await start({ now: "2026-12-23T09:40:00" }); await workday(app, "2026-12-23", "start 08:04"); await app.agenda(WEEK); });
after(async () => { if (!skip) { await app.stop(); await closeBrowser(); } });
const text = (page, sel) => page.$$eval(sel, (all) => all.filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()));
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("Hoje mostra as reuniões do dia, embaixo da linha do tempo", opts, async () => {
  for (const width of [1280, 800, 390]) {
    const page = await app.open("#/", { width }); await page.waitForSelector("#rn li");
    assert.equal(await page.textContent("#rn header small"), "3 hoje, 2 h");
    assert.deepEqual(await page.$$eval("#rn em", (all) => all.map((e) => e.textContent)), ["", "em 20 min", "30 min"]);
    const r = await page.evaluate(() => { const b = (e) => e.getBoundingClientRect(), all = [...document.querySelectorAll(".pt-c>section")].map(b); return all.flatMap((x, i) => all.slice(i + 1).map((y) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1)); });
    assert.ok(!r.includes(true), `seções sobrepostas em ${width}`);
    if (width >= 800) assert.ok(await page.evaluate(() => { const [hero, rn, line] = [...document.querySelectorAll(".pt-c>section")].map((e) => e.getBoundingClientRect()); return rn.left === line.left && rn.top >= line.bottom - 1 && hero.right <= rn.left + 1; }));
    assert.equal(await sideways(page), 0); assert.deepEqual(page.errors, []); await page.close();
  }
});

test("a lista de Hoje acompanha o relógio", opts, async () => {
  const page = await app.open("#/"); await page.waitForSelector("#rn li");
  await page.clock.fastForward("25:00"); await page.waitForFunction(() => /agora/.test(document.querySelector("#rn").textContent));
  await page.click("#rn .pt-l"); await page.waitForSelector(".re-c"); assert.equal(await page.textContent("#yl"), "21 a 25");
});

test("Agenda no computador: relógio, semana com horários e feriado", opts, async () => {
  for (const width of [1280, 800]) {
    const page = await app.open("#/agenda", { width }); await page.waitForSelector(".re-c");
    assert.equal(await page.textContent("#yl"), "21 a 25");
    assert.match(await page.getAttribute(".re-c", "aria-label"), /^20 min até o próximo, livre depois das 16:30$/);
    assert.deepEqual(await text(page, ".re-1 li b"), ["Conversa com cliente", "Fechamento"]); // o que passou só no relógio
    assert.equal(await page.locator(".re-c .ac").count(), 3); assert.equal(await page.locator(".re-c .ac.past:visible").count(), 1);
    assert.deepEqual(await text(page, ".re-n div>*"), ["Meio expediente", "Natal"]);
    const hit = await page.$$eval(".re-b", (all) => { const b = all.map((e) => e.getBoundingClientRect()); return b.some((x, i) => b.slice(i + 1).some((y) => Math.min(x.right, y.right) > Math.max(x.left, y.left) && Math.min(x.bottom, y.bottom) > Math.max(x.top, y.top))); });
    assert.equal(hit, false); assert.equal(await sideways(page), 0); assert.deepEqual(page.errors, []); await page.close();
  }
});

test("escolher o dia, abrir uma reunião e mudar de semana", opts, async () => {
  const page = await app.open("#/agenda"); await page.waitForSelector(".re-c");
  await page.click('.re-h [data-v="2026-12-21"]'); assert.deepEqual(await text(page, ".re-1 li b"), ["Planejamento"]);
  assert.equal(await page.getAttribute(".re-c", "aria-label"), "1 compromisso, 1 h");
  await page.click('.re-b:has-text("Entrevista")'); assert.match(await page.textContent("#dlg, dialog"), /Terça, 22 de dezembro.*10:30 a 11:30/); await page.keyboard.press("Escape");
  await page.click('[aria-label="Próxima semana"]'); await page.waitForSelector('.re-b:has-text("Semana seguinte")');
  assert.equal(await page.textContent("#yl"), "28 a 1");
  await page.click('[aria-label="Próxima semana"]'); await page.waitForFunction(() => document.querySelector("#yl").textContent === "4 a 8" && document.querySelector(".re-c")); // já é 2027
  await page.click('button:has-text("Voltar a hoje")'); await page.waitForSelector('.re-b:has-text("Conversa")');
  assert.equal(await page.textContent("#yl"), "21 a 25"); assert.deepEqual(page.errors, []);
});

test("Agenda no celular: faixa de dias, relógio e lista do dia", opts, async () => {
  const page = await app.open("#/agenda", { width: 390 }); await page.waitForSelector(".re-c");
  assert.deepEqual(await page.$$eval(".re-s button", (all) => all.map((b) => b.querySelectorAll("i").length)), [1, 2, 3, 0, 0]);
  assert.deepEqual(await text(page, ".re-1 li b"), ["Alinhamento", "Conversa com cliente", "Fechamento"]);
  assert.equal(await page.locator(".re-w:visible").count(), 0);
  await page.tap('.re-s [data-v="2026-12-24"]'); assert.deepEqual(await text(page, ".re-t>*"), ["Meio expediente"]);
  assert.match(await page.textContent(".bh h2.re-m"), /Quinta, 24 de dezembro/);
  assert.equal(await sideways(page), 0); assert.deepEqual(page.errors, []);
});

test("o compromisso novo começa no dia escolhido", opts, async () => {
  const page = await app.open("#/agenda"); await page.waitForSelector(".re-c");
  await page.click('.re-h [data-v="2026-12-22"]'); await page.click('header [data-a="new-appt"]');
  assert.ok((await page.$$eval("dialog input, #f input", (all) => all.map((i) => i.value))).some((v) => /2026-12-22|22\/12\/2026/.test(v)));
});

test("sem conexão, a semana de hoje abre da cópia", opts, async () => {
  const page = await app.open("#/agenda"); await page.waitForSelector(".re-c");
  await page.route("**/api/**", (r) => r.abort()); await page.evaluate(() => { location.hash = "#/"; }); await page.waitForSelector("#timer");
  await page.evaluate(() => { location.hash = "#/agenda"; }); await page.waitForSelector(".re-b"); await page.waitForSelector("#hd [role=status], #hd .off, #hd p");
  await page.click('[aria-label="Próxima semana"]'); await page.waitForFunction(() => document.querySelector("#yl").textContent === "21 a 25" && document.querySelector(".re-b"));
  assert.deepEqual(page.errors, []);
});

test("ligar, falhar, desligar", opts, async () => {
  const own = await start({ now: "2026-12-23T09:40:00" });
  try {
    for (const width of [1280, 390]) {
      const page = await own.open("#/agenda", { width }); await page.waitForSelector(".re-l"); assert.equal(await sideways(page), 0);
      await page.goto(`${own.base}/#/`); await page.waitForSelector("#timer"); await page.waitForTimeout(200); assert.equal(await page.locator("#rn").count(), 0); await page.close();
    }
    const page = await own.open("#/agenda"); await page.click('button:has-text("Ligar a agenda do Outlook")');
    await page.fill("#fu", "https://outlook.office365.com/x/calendar.html"); await page.click("#f .go"); await page.waitForFunction(() => /link HTML/.test(document.querySelector("#f").textContent));
    await own.agenda(WEEK, { connect: false });
    await page.fill("#fu", "https://outlook.office365.com/x/calendar.ics"); await page.click("#f .go"); await page.waitForSelector(".re-b");
    // o calendário sai do ar: as reuniões ficam e a tela avisa
    await own.agenda(null); await page.click("#upd"); await page.waitForSelector(".pt-al:has-text('não respondeu')"); assert.ok(await page.locator(".re-b").count());
    await page.click('[data-a="settings"]'); await page.click('button:has-text("Trocar ou desligar")');
    await page.click('#f [data-a="del"]'); await page.click('#f [data-a="del"]:has-text("Desligar agenda")'); await page.waitForSelector(".re-l");
    assert.deepEqual(page.errors, []);
  } finally { await own.stop(); }
});
