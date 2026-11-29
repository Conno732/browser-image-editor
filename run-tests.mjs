// Run test-boot.html in headless Edge and print the results.
// Needs the local server running (start.cmd) and Node 22+.
//   node run-tests.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const URL = "http://pixel.localhost:4321/test-boot.html";
const PORT = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), "pixel-test-"));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// A real (not --dump-dom) headless browser, so IndexedDB and Blob reads run.
// Keep the throwaway profile signed out of Edge with sync off.
const edge = spawn(EDGE, ["--headless=new", "--disable-gpu", `--user-data-dir=${profile}`,
  "--no-first-run", "--disable-sync", "--disable-features=msImplicitSignin,msEdgeSyncConsent",
  `--remote-debugging-port=${PORT}`, "--window-size=1400,900", URL], { stdio: "ignore" });

let out = "";
try {
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    try {
      page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json())
        .find(t => t.type === "page" && t.url.includes("test-boot.html"));
    } catch {}
    if (!page) await sleep(200);
  }
  if (!page) throw new Error("Edge did not start");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  });
  const evaluate = (expression) => new Promise(r => {
    pending.set(++id, r);
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  });
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    const r = await evaluate("(document.getElementById('test-results') || {}).textContent || ''");
    out = String(r.result?.result?.value ?? "");
    if (out.includes("DONE")) break;
    await sleep(300);
  }
  ws.close();
} finally {
  edge.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

const lines = out.replace(/^ERRORS:\[(.*?)\] /, (_, e) => (e ? `ERRORS: ${e}\n` : "")).split(" ;; ");
const fails = lines.filter(l => !l.startsWith("PASS") && l !== "DONE");
const passes = lines.filter(l => l.startsWith("PASS")).length;
for (const f of fails) console.log(f);
console.log(`${passes} passed, ${fails.length} other${out.includes("DONE") ? "" : " (did not finish)"}`);
process.exit(fails.length || !out.includes("DONE") ? 1 : 0);
