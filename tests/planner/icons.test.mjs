/* Ícones do menu: todos em traço, e só o da tela aberta ganha as cores do símbolo. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

const opts = { skip, timeout: 60000 }, SYMBOL = ["rgb(164, 173, 151)", "rgb(208, 154, 133)", "rgb(226, 195, 159)"];
const TABS = ["#/", "#/reports", "#/ano", "#/planos", "#/agenda"];
let app;
before(async () => { if (!skip) app = await start(); });
after(async () => { await app?.stop(); await closeBrowser(); });

const painted = (page, menu) => page.$$eval(`${menu} a`, (links) => links.map((a) => ({
  href: a.getAttribute("href"), on: a.hasAttribute("aria-current"),
  fills: [...a.querySelectorAll(".c1, .c2, .c3")].map((el) => getComputedStyle(el).fill),
})));

for (const [width, menu] of [[1280, "#tabs"], [390, "#pb"]]) {
  test(`só o ícone da tela aberta é pintado, em ${width} px`, opts, async () => {
    for (const hash of TABS) {
      const page = await app.open(hash, { width });
      await page.waitForSelector(`${menu} a[href="${hash}"][aria-current]`);
      const links = await painted(page, menu);
      assert.equal(links.length, TABS.length);
      for (const { href, on, fills } of links) {
        assert.ok(fills.length, `${href} não tem parte que ganha cor`);
        assert.equal(on, href === hash);
        for (const fill of fills) assert.ok(on ? SYMBOL.includes(fill) : fill === "none", `${href} em ${hash}: ${fill}`);
      }
      await page.close();
    }
  });
}

test("a engrenagem é pintada só nos Ajustes", opts, async () => {
  const fill = (page) => page.$eval('.gr[aria-label="Ajustes"] .c3', (el) => getComputedStyle(el).fill);
  const home = await app.open("#/", { width: 1280 });
  await home.waitForSelector("#tabs a[aria-current]");
  assert.equal(await fill(home), "none");
  const settings = await app.open("#/settings", { width: 1280 });
  await settings.waitForSelector('.gr[aria-label="Ajustes"][aria-current]');
  assert.equal(await fill(settings), SYMBOL[2]);
});
