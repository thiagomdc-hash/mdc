import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start, twelve } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });
const hash = (page) => page.evaluate(() => location.hash || "#/");
const title = (page) => page.textContent("#yl");
const titled = (page, text) => page.waitForFunction((t) => document.querySelector("#yl")?.textContent === t, text);

test("o menu do computador leva às cinco telas", opts, async () => {
  const page = await app.open();
  await titled(page, "Hoje");
  await page.click('#tabs span:text-is("Relatórios")'); await titled(page, "Relatórios");
  await page.click('#tabs span:text-is("Ano")'); await titled(page, "2026");
  await page.click('#tabs span:text-is("Ponto")'); await titled(page, "Hoje");
  await page.goBack(); await titled(page, "2026");
  await page.goBack(); await titled(page, "Relatórios");
  assert.equal(await hash(page), "#/reports");
  assert.equal(await page.getAttribute('#tabs a:has(span:text-is("Relatórios"))', "aria-current"), "page");
  assert.deepEqual(await page.$$eval("#tabs a", (a) => a.map((x) => x.textContent)), ["Ponto", "Relatórios", "Ano", "Planos", "Agenda"]);
  assert.deepEqual(page.errors, []);
});

test("menu, título e botões cabem na mesma linha sem se encostar", opts, async () => {
  await Promise.all([800, 900, 1099, 1100, 1280].map(async (width) => {
    const page = await app.open("", { width });
    for (const to of ["#/", "#/reports", "#/planos", "#/agenda", "#/settings"]) {
      await page.evaluate((h) => { location.hash = h; }, to); await page.waitForTimeout(250); await page.waitForSelector("#v .bx");
      const bad = await page.evaluate(() => {
        // com o botão das sugestões dos agentes, o cabeçalho fica no seu maior tamanho
        if (!document.querySelector(".sg-b")) document.querySelector("#upd").insertAdjacentHTML("beforebegin", '<button class="gr sg-b">1</button>');
        const all = [...document.querySelectorAll("header.row > :not(.tabs,.grow), #tabs a")].map((e) => [e.textContent.trim() || e.id || e.className, e.getBoundingClientRect()]);
        const row = document.querySelector("header.row").getBoundingClientRect();
        return [...all.flatMap(([a, x], i) => all.slice(i + 1).filter(([, y]) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 0.5).map(([b]) => `${a} / ${b}`)), ...all.filter(([, x]) => x.right > row.right + 0.5).map(([a]) => `${a} saiu`), ...(document.documentElement.scrollWidth > innerWidth ? ["rolagem"] : [])];
      });
      assert.deepEqual(bad, [], `${width} ${to}`);
    }
  }));
});

test("o menu fica no centro e não sai do lugar em nenhuma tela", opts, async () => {
  await Promise.all([800, 960, 1099, 1100, 1536].map(async (width) => {
    const page = await app.open("", { width, scrollbars: true }), seen = [];
    for (const to of ["#/", "#/reports", "#/ano", "#/planos", "#/agenda", "#/settings"]) {
      await page.evaluate((h) => { location.hash = h; }, to); await page.waitForTimeout(250); await page.waitForSelector("#v .bx");
      for (const badge of [false, true]) {
        seen.push(await page.evaluate((on) => {
          document.querySelector(".sg-b")?.remove();
          if (on) document.querySelector("#upd").insertAdjacentHTML("beforebegin", '<button class="gr sg-b">1</button>');
          const r = document.querySelector("#tabs").getBoundingClientRect(), row = document.querySelector("header.row").getBoundingClientRect();
          return { x: Math.round(r.left * 2) / 2, y: Math.round(r.top * 2) / 2, off: Math.abs((r.left + r.right) / 2 - (row.left + row.right) / 2) < 1 };
        }, badge));
      }
    }
    assert.ok(seen.every((s) => s.off && s.x === seen[0].x && s.y === seen[0].y), `${width}: ${JSON.stringify(seen)}`);
  }));
});

test("a barra de rolagem usa o creme do app, no computador, no celular e dentro das janelas", opts, async () => {
  for (const [width, more] of [[1280, {}], [390, { isMobile: false, hasTouch: false }], [390, {}]]) {
    const page = await app.open("#/", { width, scrollbars: true, ...more });
    const colors = await page.evaluate(() => { const d = document.body.appendChild(document.createElement("dialog")); return [document.documentElement, d].map((e) => getComputedStyle(e).scrollbarColor); });
    assert.deepEqual(colors, Array(2).fill("rgb(119, 119, 111) rgb(241, 240, 234)"), `${width}`);
  }
});

test("no celular, a barra de baixo leva às cinco telas", opts, async () => {
  const page = await app.open("", { width: 390 });
  const boxes = await page.$$eval("#pb a", (a) => a.map((x) => [x.textContent.trim(), x.getBoundingClientRect().height, x.getBoundingClientRect().width]));
  assert.deepEqual(boxes.map((b) => b[0]), ["Ponto", "Relatórios", "Ano", "Planos", "Agenda"]);
  assert.ok(boxes.every((b) => b[1] >= 44 && b[2] >= 44), JSON.stringify(boxes));
  await page.click('#pb a:has-text("Ano")'); await page.waitForSelector(".tw");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

test("falha do Planner não atinge o Ponto", opts, async () => {
  const page = await app.open();
  await page.context().route("**/planner/planner.js", (r) => r.fulfill({ status: 500, body: "erro" }));
  await page.click('#tabs span:text-is("Ano")');
  await page.waitForSelector("text=Não foi possível abrir o Planner");
  await page.click('#tabs span:text-is("Ponto")');
  await page.click("#b-play"); await page.waitForSelector("#b-pause");
  await page.click("#b-pause");
  let state;
  for (let i = 0; i < 40 && state !== "paused"; i++) { await new Promise((r) => setTimeout(r, 50)); ({ state } = await app.call("GET", "/api/status")); }
  assert.equal(state, "paused");
});

test("trocar de ano e filtrar pela legenda", opts, async () => {
  const page = await app.open("#/ano");
  assert.match(await page.textContent("#hd"), /358 dias passaram.*Faltam 7 dias.*4 úteis/s);
  await page.click('.key button:has-text("Visita")');
  assert.equal(await page.textContent(".sg.on .n0").catch(() => ""), "");
  await page.reload(); await page.waitForSelector(".tw");
  assert.equal(await page.getAttribute('.key button:has-text("Visita")', "aria-pressed"), "false");
  await page.click('.key button:has-text("Visita")');
  await page.click('[aria-label="Próximo ano"]');
  await page.waitForFunction(() => document.querySelector("#yl").textContent === "2027");
  assert.match(await page.textContent("#hd"), /Começa em 8 dias/);
  assert.equal(await page.textContent(".mt0 h2"), "Janeiro");
  assert.match(await page.textContent(".pz title"), /31 de março, termina: Aprender a usar planilhas/);
  // seta de base larga virada para o dia, sem encostar no centro (raio 60) nem na marca do dia (raio 74)
  const radii = await page.evaluate(() => document.querySelector(".pz path").getAttribute("d").match(/-?[\d.]+ -?[\d.]+/g).map((p) => Math.hypot(...p.split(" ").map(Number))));
  assert.ok(Math.max(...radii) < 73 && Math.min(...radii) > 64, `raios ${radii}`);
});

test("mês ampliado abre com dois cliques e volta sem mudar a altura", opts, async () => {
  const page = await app.open("#/ano");
  const height = () => page.$eval(".tw", (e) => e.getBoundingClientRect().height), before = await height();
  const center = page.locator('.sg[data-v="2026-03"]');
  await center.click(); await page.clock.runFor(400);
  assert.equal(await page.textContent(".mt0 h2"), "Março");
  assert.equal(await page.locator(".bw").count(), 0);
  await center.dblclick(); await page.waitForSelector(".bw");
  assert.ok(Math.abs(await height() - before) <= 1, `${await height()} e ${before}`);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".bw").count(), 0);
  await page.locator('.d[data-d="2026-05-12"] .ht0').first().dblclick(); await page.clock.runFor(400);
  await page.waitForSelector(".bw");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.match(await page.textContent(".cr h3"), /Cronograma de maio/);
  await page.click(".bk0"); assert.equal(await page.locator(".bw").count(), 0);
  await page.focus('.sg[data-v="2026-05"]'); await page.keyboard.press("Enter"); await page.waitForSelector(".bw");
  assert.ok(await page.$eval(".bk0", (b) => b === document.activeElement));
  assert.deepEqual(page.errors, []);
});

test("rodas por linha, sem rolar para o lado", opts, async () => {
  for (const [width, columns, overflow] of [[1280, 6, false], [1024, 6, false], [800, 6, false], [799, 2, false], [640, 2, false], [390, 2, false]]) {
    const page = await app.open("#/ano", { width }); await twelve(page);
    const r = await page.evaluate(() => ({ columns: new Set([...document.querySelectorAll(".tw article")].map((a) => Math.round(a.getBoundingClientRect().left))).size, over: document.documentElement.scrollWidth > innerWidth }));
    assert.deepEqual(r, { columns, over: overflow }, `${width} px`);
    await page.close();
  }
});

test("no celular, a régua abre em hoje e volta ao começo em outro mês", opts, async () => {
  const page = await app.open("#/ano", { width: 390 }), at = () => page.$eval(".sr", (e) => e.scrollLeft);
  assert.ok(await page.$eval(".st0 .now", (d) => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  const today = await at();
  await page.click('.key button:has-text("Prazo")'); assert.equal(await at(), today);
  await page.click('[aria-label="Mês anterior"]'); assert.equal(await at(), 0);
});

test("no celular, Ano abre sempre na roda do mês de hoje; no computador, nas doze", opts, async () => {
  const page = await app.open("#/ano", { width: 390 }), month = () => page.textContent(".cr h3"), wheels = () => page.locator(".tw article").count();
  await page.waitForSelector(".bw"); assert.match(await month(), /dezembro/); assert.equal(await page.evaluate(() => scrollY), 0);
  await page.click('.cr [aria-label="Mês anterior"]'); assert.match(await month(), /novembro/);
  await page.click(".bk0"); assert.equal(await wheels(), 12);
  await page.click('.key button:has-text("Visita")'); assert.equal(await wheels(), 12); // redesenhar não reabre
  await page.click('.key button:has-text("Visita")');
  await page.click('#pb a:has-text("Planos")'); await page.waitForSelector(".kb");
  await page.click('#pb a:has-text("Ano")'); await page.waitForSelector(".bw"); assert.match(await month(), /dezembro/);
  await page.click('[aria-label="Próximo ano"]'); await titled(page, "2027"); assert.match(await month(), /janeiro/);
  assert.deepEqual(page.errors, []);
  const wide = await app.open("#/ano"); assert.equal(await wide.locator(".tw article").count(), 12);
});

test("o app se chama Orbita; Ponto e Planner são as áreas dele", opts, async () => {
  const manifest = await (await fetch(`${app.base}/manifest.webmanifest`)).json();
  assert.deepEqual([manifest.name, manifest.short_name, manifest.id], ["Orbita", "Orbita", "/"]);
  assert.match(await (await fetch(app.base)).text(), /<title>Orbita<\/title>/);
  for (const [hash, title] of [["#/", /Orbita$/], ["#/reports", /^Orbita$/], ["#/ano", /Orbita$/]]) { const page = await app.open(hash); await page.waitForSelector("#hd .ln0"); await page.waitForTimeout(200); assert.match(await page.title(), title); await page.close(); }
  let page = await app.open("#/settings"); await page.waitForSelector('#app-version:has-text("Orbita v")'); await page.close();
  page = await app.open("", { cookie: null }); assert.equal(await page.textContent(".login h1"), "Orbita");
});

test("dia com mais de uma data divide a marca em partes iguais", opts, async () => {
  const own = await start({ now: "2027-01-12T12:00:00" });
  try {
    const { types } = await own.call("GET", "/api/planner/year/2027"), id = (name) => types.find((x) => x.name === name).id;
    const add = (title, start, end, type) => own.call("POST", "/api/planner/events", { title, start, end, note: "", type_id: id(type), status: "ok" });
    await add("Férias", "2027-01-01", "2027-01-08", "Férias");
    await add("Visita", "2027-01-05", "2027-01-05", "Visita");
    await add("Outra visita", "2027-01-05", "2027-01-05", "Visita");
    await add("Prazo", "2027-01-06", "2027-01-06", "Prazo");
    await add("Passeio", "2027-01-06", "2027-01-06", "Passeio");
    const page = await own.open("#/ano");
    const stops = (day) => page.$$eval(`#dc2027-01-${day} stop`, (s) => s.map((x) => +x.getAttribute("offset")));
    assert.deepEqual(await stops("01"), [0, 0.5, 0.5, 1], "férias e feriado");
    assert.deepEqual(await stops("05"), [0, 0.5, 0.5, 1], "duas visitas contam uma cor");
    assert.deepEqual(await stops("06"), [0, 0.3333, 0.3333, 0.6667, 0.6667, 1]);
    assert.deepEqual(await stops("07"), [], "uma data só, uma cor só");
    const mark = (day) => page.$eval(`.st0 [data-d="2027-01-${day}"] .mk`, (e) => getComputedStyle(e).backgroundImage);
    assert.match(await mark("06"), /linear-gradient/); assert.equal(await mark("07"), "none");
    assert.deepEqual(page.errors, []);
  } finally { await own.stop(); }
});
