/* Planner sem internet: abre a última cópia guardada, avisa, não grava e se atualiza quando a conexão volta. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start } from "./browser.mjs";

const opts = { skip, timeout: 60000 }, NOTICE = "#hd .pl-off";
let app;
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });

const installed = async (hash, options) => {
  const page = await app.open(hash, { workers: "allow", ...options });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => { for (const k of await caches.keys()) if (await (await caches.open(k)).match("/planner/year.js")) return true; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  return page;
};

test("abre a cópia, mostra de quando é e se atualiza quando a internet volta", opts, async () => {
  const page = await installed("#/ano"), context = page.context();
  assert.equal(await page.locator(NOTICE).count(), 0);
  await context.setOffline(true);
  await page.reload(); await page.waitForSelector(".tw"); await page.waitForSelector(NOTICE);
  assert.match(await page.textContent(NOTICE), /Sem internet.*cópia de hoje, 12:0\d/s);
  assert.match(await page.textContent("#hd"), /Faltam 7 dias/);
  await page.click('#tabs span:text-is("Planos")'); await page.waitForSelector(".kk"); await page.waitForSelector(NOTICE);
  const plan = await app.call("POST", "/api/planner/plans", { year: 2026, name: "Vinda de fora" });
  await context.setOffline(false);
  await page.waitForSelector("text=Vinda de fora"); await page.waitForSelector(NOTICE, { state: "detached" });
  await app.call("DELETE", `/api/planner/plans/${plan.id}`);
  assert.deepEqual(page.errors, []);
});

test("sem internet nada é gravado e o digitado continua na tela", opts, async () => {
  const page = await installed("#/ano");
  await page.context().setOffline(true);
  await page.reload(); await page.waitForSelector(NOTICE);
  await page.click('header [data-a="new"]'); await page.fill("#ft", "Consulta");
  await page.click("dialog button.go"); await page.waitForSelector('#er:has-text("Sem conexão: não deu para confirmar")');
  assert.equal(await page.inputValue("#ft"), "Consulta");
});

test("resposta perdida: tentar de novo não grava duas vezes", opts, async () => {
  const page = await app.open("#/ano"), saved = async () => (await app.call("GET", "/api/planner/year/2026")).events.filter((e) => e.title === "Resposta perdida").length;
  let lost = 0;
  await page.route("**/api/planner/events", async (r) => { if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
  await page.click('header [data-a="new"]'); await page.fill("#ft", "Resposta perdida");
  await page.click("dialog button.go"); await page.waitForSelector('#er:has-text("não deu para confirmar")');
  assert.equal(await saved(), 1);
  await page.click("dialog button.go"); await page.waitForSelector("dialog[open]", { state: "detached" });
  assert.equal(await saved(), 1);
  // outra data igual, de propósito, é gravada
  await page.click('header [data-a="new"]'); await page.fill("#ft", "Resposta perdida"); await page.click("dialog button.go"); await page.waitForSelector("dialog[open]", { state: "detached" });
  assert.equal(await saved(), 2);
});

test("sair sem internet avisa e continua na conta", opts, async () => {
  const page = await app.open("#/settings"); await page.waitForSelector("#logout");
  await page.route("**/api/logout", (r) => r.abort());
  await page.click("#logout"); await page.waitForSelector('#toast:has-text("você continua conectado")');
  assert.equal(await page.locator(".login").count(), 0);
  assert.ok(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("ponto-cache:"))));
  await page.unroute("**/api/logout");
  await page.click("#logout"); await page.waitForSelector(".login");
  assert.equal(await page.evaluate(async () => (await fetch("/api/me")).status), 401);
});

test("ano que não está guardado: avisa e fica onde estava", opts, async () => {
  const page = await installed("#/ano");
  await page.context().setOffline(true);
  await page.click('[aria-label="Próximo ano"]');
  await page.waitForSelector('#toast:has-text("2027 não está guardado")');
  assert.equal(await page.textContent("#yl"), "2026");
});

test("na virada do ano sem internet, hoje segue o relógio do aparelho", opts, async () => {
  const page = await installed("#/ano");
  await page.context().setOffline(true);
  await page.clock.setFixedTime(new Date("2027-01-02T12:00:00-03:00"));
  await page.reload(); await page.waitForSelector(NOTICE);
  assert.equal(await page.textContent("#yl"), "2026");
  assert.match(await page.textContent("#hd"), /Ano encerrado/);
});

test("a cópia não aparece para outra conta e some ao sair", opts, async () => {
  const page = await installed("#/ano"), context = page.context();
  const copies = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ponto-cache:planner:")).length);
  assert.equal(await copies(), 1);
  await context.addCookies([{ name: "ponto_session", value: app.admin, url: app.base }]);
  await page.route("**/api/planner/**", (r) => r.abort());
  await page.reload(); await page.waitForSelector("#v [role=alert]");
  assert.equal(await page.locator(".tw").count(), 0);
  await page.goto(`${app.base}/#/settings`); await page.click("#logout"); await page.waitForSelector(".login");
  assert.equal(await copies(), 0);
});

test("resposta atrasada de um ano não troca o que está aberto", opts, async () => {
  const page = await app.open("#/ano");
  await page.route("**/year/2027", async (r) => { await new Promise((ok) => setTimeout(ok, 800)); await r.continue(); });
  const late = page.waitForResponse("**/year/2027");
  await page.click('[aria-label="Próximo ano"]'); await page.click('[aria-label="Ano anterior"]');
  await page.waitForFunction(() => document.querySelector("#yl").textContent === "2025");
  await late; await page.waitForTimeout(150);
  assert.equal(await page.textContent("#yl"), "2025");
});

test("gravou e a rede caiu em seguida: avisa que gravou, sem mostrar a cópia antiga", opts, async () => {
  const page = await app.open("#/ano");
  await page.click('header [data-a="new"]'); await page.fill("#ft", "Consulta");
  await page.route("**/api/planner/year/**", (r) => r.abort());
  await page.click("dialog button.go");
  await page.waitForSelector('#toast:has-text("Data incluída. A tela se atualiza quando a internet voltar.")');
  assert.equal(await page.locator(NOTICE).count(), 0);
  assert.ok((await app.call("GET", "/api/planner/year/2026")).events.some((e) => e.title === "Consulta"));
});

test("a internet volta com a sessão vencida: o formulário aberto não se perde", opts, async () => {
  const page = await installed("#/ano"), context = page.context();
  await context.setOffline(true);
  await page.click('header [data-a="new"]'); await page.fill("#ft", "Dentista");
  await context.clearCookies();
  const refused = page.waitForResponse((r) => r.url().includes("/api/planner/year/") && r.status() === 401);
  await context.setOffline(false); await refused; await page.waitForTimeout(200);
  assert.ok(await page.isVisible("#ft"));
  assert.equal(await page.inputValue("#ft"), "Dentista");
});
