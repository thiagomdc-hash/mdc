/* Alinhamentos da especificação, com tolerância de 1 px. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start, twelve } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });

for (const width of [1280, 1024, 390]) test(`régua, linhas e rodas em ${width} px`, opts, async () => {
  const page = await app.open("#/ano", { width }); await twelve(page);
  await page.evaluate(() => document.fonts.ready);
  const bad = await page.evaluate(() => {
    const out = [], c = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; }, near = (a, b, what) => Math.abs(a - b) > 1 && out.push(`${what}: ${a.toFixed(1)} e ${b.toFixed(1)}`);
    const days = [...document.querySelectorAll(".st0 .d")], now = document.querySelector(".st0 .now");
    days.forEach((d) => [...d.children].forEach((x) => near(c(x), c(d), `dia ${d.dataset.d}`)));
    near(c(document.querySelector(".pms > s")), c(now), "fio de hoje");
    // o Quadro já teve classes com os mesmos nomes, e o estilo dele esticava a bolinha e riscava o grupo de subitens
    const dots = [...document.querySelectorAll(".st0 .mk.k0")].map((e) => e.getBoundingClientRect());
    if (!dots.length || dots.some((r) => r.width !== 9 || r.height !== 9)) out.push(`bolinhas do fim de semana: ${dots.map((r) => `${r.width}x${r.height}`)}`);
    const group = Object.assign(document.createElement("div"), { className: "kd" }); document.querySelector(".pms").append(group);
    if (getComputedStyle(group).borderTopWidth !== "0px") out.push("linha acima dos subitens abertos");
    group.remove();
    document.querySelectorAll(".pms .fi var").forEach((v) => near(c(v), c(days[+v.textContent - 1]), `fim no dia ${v.textContent}`));
    const bar = document.querySelector(".ln2 .lb:not(.ou)").getBoundingClientRect();
    near(bar.right, days.at(-1).querySelector(".mk").getBoundingClientRect().right, "fim da barra");
    // o pino e o número de hoje têm o mesmo centro, e a marca de cada dia aponta para o seu número
    const pin = document.querySelector(".v .hc"), label = document.querySelector(".v .dd.hj");
    near(+pin.getAttribute("cx"), +label.getAttribute("x"), "pino");
    document.querySelectorAll(".bh").forEach((h) => { const r = h.getBoundingClientRect(), t = h.firstElementChild.getBoundingClientRect(); if (innerWidth > 640) near(t.top + t.height / 2, r.top + r.height / 2, `título ${h.textContent.slice(0, 12)}`); });
    return out;
  });
  assert.deepEqual(bad, []);
});

test("sem planos e sem datas, o texto começa na linha do título", { skip, timeout: 60000 }, async () => {
  const empty = await start();
  try {
    for (const width of [1280, 390]) for (const hash of ["#/ano", "#/planos"]) {
      const page = await empty.open(hash, { width });
      const lefts = await page.evaluate(() => {
        const at = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().left; };
        const seen = [...document.querySelectorAll(".be p, .st0 .vz0, .ln2 .vz0")].filter((e) => e.textContent.trim());
        return [at(document.querySelector(".bh h2")), ...seen.map(at)];
      });
      assert.ok(lefts.length > (hash === "#/ano" ? 2 : 1), `${width} ${hash}: ${lefts}`);
      assert.ok(lefts.every((x) => Math.abs(x - lefts[0]) <= 1), `${width} ${hash}: ${lefts}`);
      await page.close();
    }
  } finally { await empty.stop(); }
});

for (const width of [1440, 1000, 390]) test(`cronograma do mês: barra e hoje no meio da linha, títulos na mesma coluna (${width})`, opts, async () => {
  const page = await app.open("#/ano", { width });
  if (!await page.locator(".tw.bw").count()) await page.locator(".sg.on").dblclick();
  await page.waitForSelector(".cr .ci .bd");
  const rows = await page.$$eval(".cr .ci", (l) => l.map((e) => {
    const box = (s, p) => { const r = e.querySelector(s).getBoundingClientRect(), c = getComputedStyle(e.querySelector(s), p); return p ? r.top + parseFloat(c.top) + parseFloat(c.height) / 2 : r.top + r.height / 2; };
    return { bar: box(".bd"), line: box(".sq9", "::before"), today: e.querySelector(".sq9 .td") && box(".sq9 .td", "::after"), left: Math.round(e.querySelector("span b").getBoundingClientRect().left) };
  }));
  assert.ok(rows.length > 1);
  for (const r of rows) { assert.ok(Math.abs(r.bar - r.line) <= 1, `barra ${JSON.stringify(r)}`); if (r.today) assert.ok(Math.abs(r.today - r.line) <= 1, `hoje ${JSON.stringify(r)}`); }
  assert.equal(new Set(rows.map((r) => r.left)).size, 1, "títulos na mesma coluna");
  await page.close();
});
