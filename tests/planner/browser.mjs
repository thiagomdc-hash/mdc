/* Apoio dos testes de tela: sobe o servidor com banco temporário e abre o navegador com o mesmo relógio. */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), repo = join(here, "../..");
export const EXAMPLE = join(here, "example.json");
export const example = () => JSON.parse(readFileSync(EXAMPLE, "utf8"));

function findPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require("playwright"); } catch { /* tenta a instalação global */ }
  try { return require(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "playwright")); } catch { return null; }
}
const playwright = findPlaywright();
export const skip = playwright ? false : "Playwright não instalado";

const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
let browser, barred; // `barred`: com a barra de rolagem à vista, como no computador

/** Sobe um servidor. `now` é a hora local dos dois lados, "AAAA-MM-DDTHH:MM:SS". */
export async function start({ now = "2026-12-24T12:00:00", data } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ponto-ui-")), port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn("python3", [join(here, "serve.py"), port, join(dir, "ponto.db"), now], { cwd: repo, env: { ...process.env, PYTHONPATH: repo }, stdio: ["ignore", "pipe", "inherit"] });
  const admin = await new Promise((ok, no) => { let out = ""; server.stdout.on("data", (d) => { out += d; const line = /cookie (\S+)\n/.exec(out); if (line) ok(line[1]); }); server.once("exit", () => no(new Error("o servidor não subiu"))); });
  for (let i = 0; ; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { if (i > 100) throw new Error("sem resposta do servidor"); } await new Promise((r) => setTimeout(r, 50)); }
  const login = await fetch(`${base}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"pin":"1234"}' });
  const pin = login.headers.get("set-cookie").match(/ponto_session=([^;]+)/)[1];
  const call = async (method, path, body, cookie = pin) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Cookie: `ponto_session=${cookie}` }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.headers.get("content-type").includes("json") ? r.json() : r.text();
  };
  if (data) await call("POST", "/api/planner/import", data);
  browser ??= playwright.chromium.launch(); // a promessa: dois servidores ao mesmo tempo dividem um navegador
  await browser;
  const contexts = [];
  return {
    base, call, admin,
    /** Liga uma agenda: [["2026-12-24", "08:30", "09:00", "Título", "Lugar"], …]; sem horas, o dia inteiro. `null` tira o calendário do ar. */
    async agenda(list, { connect = true } = {}) {
      const file = join(dir, "agenda.ics"), flat = (s) => s.replace(/[-:]/g, "");
      if (!list) return rmSync(file);
      const events = list.map(([day, from, to, title, place = ""], i) => `BEGIN:VEVENT\r\nUID:${i}\r\nSUMMARY:${title}\r\nLOCATION:${place}\r\n${from ? `DTSTART:${flat(day)}T${flat(from)}00\r\nDTEND:${flat(day)}T${flat(to)}00` : `DTSTART;VALUE=DATE:${flat(day)}`}\r\nEND:VEVENT\r\n`);
      writeFileSync(file, `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join("")}END:VCALENDAR\r\n`);
      if (connect) await call("PUT", "/api/planner/calendar", { url: "https://outlook.office365.com/owa/calendar/x/calendar.ics" });
    },
    /** Abre uma página já com login. `width` até 640 vira celular. */
    async open(hash = "", { width = 1280, height = 900, cookie = pin, workers = "block", scrollbars = false, init, ...options } = {}) {
      if (scrollbars) barred ??= playwright.chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
      const context = await (await (scrollbars ? barred : browser)).newContext({ viewport: { width, height }, timezoneId: "America/Sao_Paulo", locale: "pt-BR", serviceWorkers: workers, hasTouch: width <= 640, isMobile: width <= 640, acceptDownloads: true, ...options });
      contexts.push(context);
      if (cookie) await context.addCookies([{ name: "ponto_session", value: cookie, url: base }]);
      const page = await context.newPage();
      page.setDefaultTimeout(10000); // falha logo, em vez de esperar 30 s por algo que não vem
      if (init) await page.addInitScript(init);
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(String(e)));
      await page.clock.install({ time: new Date(`${now}-03:00`) });
      await page.goto(`${base}/${hash}`);
      await page.waitForSelector("#v, .login");
      if (/^#\/(ano|planos|agenda)/.test(hash)) await page.waitForSelector("#v .bx, #v [role=alert]");
      return page;
    },
    async stop() {
      await Promise.all(contexts.map((c) => c.close()));
      server.removeAllListeners("exit"); server.kill();
      await new Promise((r) => server.once("exit", r));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export const closeBrowser = async () => { await Promise.all([browser, barred].map(async (b) => (await b)?.close())); browser = barred = null; };

/** Mostra as doze rodas: no celular, Ano abre no mês de hoje. */
export const twelve = async (page) => { if (await page.locator(".bk0").count()) await page.click(".bk0"); await page.waitForSelector(".tw:not(.bw)"); };

/** Registra um dia do Ponto. `marks` = "start 08:04, pause 12:02, resume 13:01". */
export async function workday(app, date, marks, tag) {
  for (const mark of marks.split(", ")) { const [event_type, time] = mark.split(" "); await app.call("POST", `/api/day/${date}/events`, { event_type, time: `${time}:00`, note: null }); }
  if (tag) await app.call("PATCH", `/api/day/${date}`, { tag });
}
