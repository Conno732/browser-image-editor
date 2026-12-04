// Measure how smooth hovering and brush strokes are on a large image.
// Opens the real app in a visible browser window (headless browsers have no
// GPU, so their timings mean little), sends real pointer events and records
// frame times in the page. Edge is driven through the DevTools protocol,
// Firefox through WebDriver BiDi.
// Needs the local server running (start.cmd) and Node 22+.
//   node bench.mjs                        Firefox, 6000x4000, GPU-backed layers
//   node bench.mjs edge 8000 6000 cpu     browser, size, layer kind (gpu | cpu | both)
//   add "bg" to paint on the picture's own layer instead of a new one
// Keep the window visible while it runs: a hidden window stops drawing.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BROWSERS = {
  edge: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  firefox: "C:/Program Files/Mozilla Firefox/firefox.exe",
};
const URL = "http://pixel.localhost:4321/index.html";
const args = process.argv.slice(2);
const BROWSER = args.find(a => a in BROWSERS) || "firefox";
const nums = args.filter(a => /^\d+$/.test(a)).map(Number);
const W = nums[0] || 6000, H = nums[1] || 4000;
const kindArg = args.find(a => ["gpu", "cpu", "both"].includes(a)) || "gpu";
const KINDS = kindArg === "both" ? ["gpu", "cpu"] : [kindArg];
const ON_BG = args.includes("bg"); // paint straight onto the picture's layer
const MOVES = 240;       // pointer events per gesture
const INTERVAL = 4;      // ms between events (a 250 Hz mouse or pen)
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Ask the browser to quit over its debugging port: Edge hands off to
// processes that aren't children of the one we started, so killing that
// one (or its process tree) leaves the rest running.
const closeEdge = async (port, proc) => {
  try {
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    await new Promise(r => setTimeout(r, 500));
    try { ws.close(); } catch {}
  } catch {}
  try { spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  proc.kill();
};
const keepAlive = setInterval(() => {}, 1000); // a WebSocket alone does not keep Node running
const log = process.env.BENCH_DEBUG ? (...a) => console.error("[bench]", ...a) : () => {};

// A JSON-over-WebSocket connection: send(method, params) -> reply.
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  let id = 0;
  const pending = new Map(), waiters = [];
  ws.addEventListener("close", (e) => log("socket closed", e.code, e.reason));
  ws.addEventListener("message", (m) => {
    log("<-", String(m.data).slice(0, 160));
    const d = JSON.parse(m.data);
    if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    else if (d.method) waiters.filter(w => w.method === d.method).forEach(w => w.resolve(d));
  });
  return {
    ws,
    send: (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); }),
    event: (method) => new Promise(resolve => waiters.push({ method, resolve })),
  };
}

async function retry(fn, what) {
  for (let i = 0; i < 100; i++) {
    try { const r = await fn(); if (r) return r; } catch {}
    await sleep(200);
  }
  throw new Error(what + " did not start");
}

// Each driver: { evaluate(expr) -> JSON value, mouse(type, x, y, down), close() }.
// type is move | down | up; x, y are CSS pixels in the viewport.
async function launchEdge() {
  const port = 9400 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), "pixel-bench-"));
  const proc = spawn(BROWSERS.edge, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
    "--no-first-run", "--disable-sync", "--disable-features=msImplicitSignin,msEdgeSyncConsent,CalculateNativeWinOcclusion",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
    "--window-size=1600,1000", "--window-position=40,40", "about:blank"], { stdio: "ignore" });
  const page = await retry(async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page"), "Edge");
  const c = await connect(page.webSocketDebuggerUrl);
  await c.send("Page.enable");
  await c.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__noGallery = true;" });
  const loaded = c.event("Page.loadEventFired");
  await c.send("Page.navigate", { url: URL });
  await loaded;
  const types = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" };
  return {
    async evaluate(expression) {
      const r = await c.send("Runtime.evaluate",
        { expression: `(async () => JSON.stringify(await (${expression})))()`, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      const v = r.result?.result?.value;
      return v === undefined ? undefined : JSON.parse(v);
    },
    mouse: (type, x, y, down) => c.send("Input.dispatchMouseEvent", {
      type: types[type], x, y, button: type === "move" && !down ? "none" : "left",
      buttons: down ? 1 : 0, clickCount: type === "move" ? 0 : 1, pointerType: "mouse",
    }),
    async close() {
      c.ws.close();
      await closeEdge(port, proc);
      await sleep(500);
      try { rmSync(profile, { recursive: true, force: true }); } catch {}
    },
  };
}

async function launchFirefox() {
  const port = 9400 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), "pixel-bench-ff-"));
  writeFileSync(join(profile, "user.js"), [
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");',
    'user_pref("browser.tabs.warnOnClose", false);',
  ].join("\n"));
  const proc = spawn(BROWSERS.firefox, ["-no-remote", "-new-instance", "-profile", profile,
    `--remote-debugging-port=${port}`, "-width", "1600", "-height", "1000", "about:blank"], { stdio: "ignore" });
  const c = await retry(() => connect(`ws://127.0.0.1:${port}/session`), "Firefox");
  log("connected");
  await sleep(1500); // a session asked for while Firefox is still starting can hang
  const s = await c.send("session.new", { capabilities: {} });
  if (s.error) throw new Error("session.new: " + s.message);
  const tree = await c.send("browsingContext.getTree", {});
  const context = tree.result.contexts[0].context;
  await c.send("script.addPreloadScript", { functionDeclaration: "() => { window.__noGallery = true; }" });
  log("navigating");
  log(JSON.stringify(await c.send("browsingContext.navigate", { context, url: URL, wait: "complete" })).slice(0, 200));
  let down = false;
  return {
    async evaluate(expression) {
      const r = await c.send("script.evaluate", {
        expression: `(async () => JSON.stringify(await (${expression})))()`,
        target: { context }, awaitPromise: true, resultOwnership: "none",
      });
      if (r.error) throw new Error(r.message);
      if (r.result.type === "exception") throw new Error(JSON.stringify(r.result.exceptionDetails.text));
      const v = r.result.result.value;
      return v === undefined ? undefined : JSON.parse(v);
    },
    mouse(type, x, y) {
      const acts = [{ type: "pointerMove", x: Math.round(x), y: Math.round(y), origin: "viewport", duration: 0 }];
      if (type === "down") { acts.push({ type: "pointerDown", button: 0 }); down = true; }
      if (type === "up") { acts.push({ type: "pointerUp", button: 0 }); down = false; }
      return c.send("input.performActions", { context, actions: [
        { type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: acts },
      ] });
    },
    async close() {
      // browser.close ends the session and quits Firefox
      await Promise.race([c.send("browser.close", {}), sleep(2000)]);
      c.ws.close();
      try { spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
      proc.kill();
      await sleep(1000);
      try { rmSync(profile, { recursive: true, force: true }); } catch {}
    },
  };
}

// Page side: count frames, and time the app's work per call.
const INSTRUMENT = `(() => {
  const B = window.__bench = { frames: [], render: 0, renders: 0, move: 0, moves: 0, on: false };
  const wrap = (obj, name, key, count) => {
    const orig = obj[name];
    obj[name] = function () {
      const t = performance.now();
      try { return orig.apply(this, arguments); }
      finally { B[key] += performance.now() - t; B[count]++; }
    };
  };
  wrap(Editor, "render", "render", "renders");
  // per-function time, for the stroke start/end table
  const prof = B.prof = {};
  const watch = (obj, path) => {
    const name = path.split(".").pop(), orig = obj && obj[name];
    if (typeof orig !== "function") return;
    obj[name] = function () {
      const t = performance.now();
      try { return orig.apply(this, arguments); }
      finally {
        const d = performance.now() - t, e = prof[path] || (prof[path] = { n: 0, ms: 0, max: 0 });
        e.n++; e.ms += d; e.max = Math.max(e.max, d);
      }
    };
  };
  for (const path of ["History.record", "History.snapshot", "History._copyOf", "History._spill",
    "Utils.cloneCanvas", "Utils.layerClone", "Utils.layerCanvas", "Tools._startStroke", "Tools._beginBrush",
    "Tools._compositeBrush", "Tools.up", "Tools.down", "UI.refreshLayers", "UI.refreshAll", "UI.refreshHistory",
    "Autosave.schedule", "Autosave.run", "Editor.render", "History._trim", "History._write",
    "History.persist", "History.memoryUsed", "Utils.encodePNG", "Storage.save", "UI.renderHistory"]) {
    const [o, ...rest] = path.split(".");
    let obj = window[o] || eval(o);
    for (const k of rest.slice(0, -1)) obj = obj[k];
    watch(obj, path);
  }
  if (${JSON.stringify(!!process.env.BENCH_SYNC)}) {
    const orig = Tools._compositeBrush;
    Tools._compositeBrush = function () {
      const r = orig.apply(this, arguments);
      const t = performance.now();
      // wait for the drawing to really happen. Read the small screen canvas:
      // Firefox copies a whole GPU canvas back to read even one pixel.
      Editor.ctx.getImageData(0, 0, 1, 1);
      const e = prof["(sync wait)"] || (prof["(sync wait)"] = { n: 0, ms: 0, max: 0 });
      const d = performance.now() - t; e.n++; e.ms += d; e.max = Math.max(e.max, d);
      return r;
    };
  }
  B.profile = () => Object.entries(prof).sort((a, b) => b[1].ms - a[1].ms);
  wrap(Tools, "move", "move", "moves");
  let last = 0;
  const tick = (t) => { if (B.on && last) B.frames.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  B.start = () => { Object.assign(B, { frames: [], render: 0, renders: 0, move: 0, moves: 0, on: true }); };
  B.stop = () => {
    B.on = false;
    const f = B.frames.slice().sort((a, b) => a - b);
    const q = (p) => f.length ? f[Math.min(f.length - 1, Math.floor(f.length * p))] : 0;
    const total = B.frames.reduce((a, b) => a + b, 0);
    return { fps: total ? B.frames.length * 1000 / total : 0, p50: q(0.5), p95: q(0.95), max: f.length ? f[f.length - 1] : 0,
      renders: B.renders, renderMs: B.renders ? B.render / B.renders : 0, moveMs: B.moves ? B.move / B.moves : 0 };
  };
  return true;
})()`;

async function run(kind) {
  const b = await (BROWSER === "edge" ? launchEdge() : launchFirefox());
  try {
    await sleep(500);
    log("page up");
    const gpuInfo = await b.evaluate(`(() => {
      const gl = document.createElement("canvas").getContext("webgl");
      const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : "no WebGL");
    })()`);
    // a busy picture, so nothing gets drawn as a flat color
    await b.evaluate(`(() => {
      Utils.LAYER_OPTS = ${kind === "cpu" ? "{ willReadFrequently: true }" : "{}"};
      Editor.newDocument(${W}, ${H}, "#ffffff");
      const ctx = Editor.activeLayer().ctx;
      const g = ctx.createLinearGradient(0, 0, ${W}, ${H});
      g.addColorStop(0, "#3a6ea5"); g.addColorStop(1, "#f2c14e");
      ctx.fillStyle = g; ctx.fillRect(0, 0, ${W}, ${H});
      let s = 1; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 4000; i++) {
        ctx.fillStyle = "hsla(" + (r() * 360) + ",60%,50%,.5)";
        ctx.fillRect(r() * ${W}, r() * ${H}, r() * 300, r() * 300);
      }
      if (!${ON_BG}) Editor.addLayer(); // painting goes on a layer above the picture
      Tools.set("brush");
      Tools.opts.size = 60;
      Editor.render();
      return true;
    })()`);
    log("doc made");
    await b.evaluate(INSTRUMENT);
    if (process.env.BENCH_NOAUTOSAVE) await b.evaluate("(Autosave.enabled = false, 1)");
    if (process.env.BENCH_NOSPILL) await b.evaluate("(History.memoryBudget = Infinity, 1)");
    const box = await b.evaluate(`(() => { const r = document.getElementById("view").getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);

    // a zigzag across the middle of the view
    const at = (i) => ({
      x: box.x + box.w * (0.2 + 0.6 * (i % MOVES) / MOVES),
      y: box.y + box.h * (0.5 + 0.25 * Math.sin(i / 12)),
    });
    const gesture = async (paint) => {
      const p0 = at(0);
      await b.mouse("move", p0.x, p0.y);
      if (paint) await b.mouse("down", p0.x, p0.y, true);
      await b.evaluate("__bench.start()");
      const t0 = performance.now();
      let lag = 0;
      for (let i = 1; i <= MOVES; i++) {
        const p = at(i), t = performance.now();
        await b.mouse("move", p.x, p.y, paint);
        const took = performance.now() - t; // until the page took the event
        lag = Math.max(lag, took);
        if (took < INTERVAL) await sleep(INTERVAL - took);
      }
      const wall = performance.now() - t0;
      await sleep(100); // let the last frames land
      const r = await b.evaluate("__bench.stop()");
      if (paint) { const p = at(MOVES); await b.mouse("up", p.x, p.y, false); }
      return { ...r, eventsPerSec: MOVES * 1000 / wall, maxEventMs: lag };
    };
    // several short strokes: how long pen-down and pen-up hold the page
    const strokes = async (n, len) => {
      let down = 0, up = 0;
      await b.evaluate("__bench.start()");
      for (let k = 0; k < n; k++) {
        const base = k * 7, dy = k * 20;
        const p0 = at(base);
        await b.mouse("move", p0.x, p0.y + dy);
        let t = performance.now();
        await b.mouse("down", p0.x, p0.y + dy, true);
        await b.evaluate("1"); // round trip: the press has been handled
        down = Math.max(down, performance.now() - t);
        for (let i = 1; i <= len; i++) {
          const p = at(base + i);
          await b.mouse("move", p.x, p.y + dy, true);
          await sleep(INTERVAL);
        }
        const pe = at(base + len);
        t = performance.now();
        await b.mouse("up", pe.x, pe.y + dy, false);
        await b.evaluate("1");
        up = Math.max(up, performance.now() - t);
        await sleep(150);
      }
      await sleep(300);
      const r = await b.evaluate("__bench.stop()");
      return { ...r, downMs: down, upMs: up };
    };
    const results = [];
    if (args.includes("history")) {
      // a long session: batches of quick strokes, with pauses that let
      // autosave run in between. Does each batch get slower than the last?
      await b.evaluate("(Editor.fitView(), Editor.render(), 1)");
      for (let batch = 1; batch <= 8; batch++) {
        await b.evaluate("(Object.keys(__bench.prof).forEach(k => delete __bench.prof[k]), 1)");
        const r = await strokes(10, 8);
        const steps = await b.evaluate("History.undoStack.length + ' steps, ' + History.diskSteps + ' on disk, ' + Math.round(History.memoryUsed() / 1048576) + ' MB'");
        results.push({ case: `batch ${batch}`, ...r });
        console.log(`batch ${batch}: ${steps}`);
        if (process.env.BENCH_PROFILE) {
          for (const [k, v] of (await b.evaluate("__bench.profile()")).slice(0, 8)) {
            console.log("  " + k.padEnd(24) + String(v.n).padStart(5) + v.ms.toFixed(1).padStart(9) + v.max.toFixed(1).padStart(9));
          }
        }
        await sleep(2500); // autosave waits 1.5 s after the last edit
      }
      return { gpuInfo, results };
    }
    for (const [zoom, label] of [[null, "fit"], [1, "100%"]]) {
      await b.evaluate(zoom ? `(Editor.view.zoom = ${zoom}, Editor.render(), 1)` : "(Editor.fitView(), Editor.render(), 1)");
      await sleep(300);
      log("gestures", label);
      results.push({ case: `hover ${label}`, ...(await gesture(false)) });
      results.push({ case: `paint ${label}`, ...(await gesture(true)) });
      await b.evaluate("(Object.keys(__bench.prof).forEach(k => delete __bench.prof[k]), 1)");
      results.push({ case: `strokes ${label}`, ...(await strokes(6, 30)) });
      if (process.env.BENCH_PROFILE) {
        console.log(`
-- ${kind}, strokes ${label}: function, calls, total ms, max ms`);
        for (const [k, v] of await b.evaluate("__bench.profile()")) {
          console.log("  " + k.padEnd(24) + String(v.n).padStart(5) + v.ms.toFixed(1).padStart(9) + v.max.toFixed(1).padStart(9));
        }
      }
    }
    return { gpuInfo, results };
  } finally {
    await b.close();
  }
}

// Time single canvas operations on a big canvas, each forced to finish.
const MICRO = `(async () => {
  const out = {};
  const sync = (c) => c.getContext("2d").getImageData(0, 0, 1, 1);
  const time = (name, n, fn) => {
    fn(0); // warm up
    const t = performance.now();
    for (let i = 1; i <= n; i++) fn(i);
    out[name] = +((performance.now() - t) / n).toFixed(1);
  };
  for (const [kind, opts] of [["gpu", {}], ["cpu", { willReadFrequently: true }]]) {
    for (const [w, h] of [[2000, 1500], [4000, 3000], [6000, 4000]]) {
      const L = document.createElement("canvas"); L.width = w; L.height = h;
      const lc = L.getContext("2d", opts); lc.fillStyle = "#468"; lc.fillRect(0, 0, w, h);
      const S = document.createElement("canvas"); S.width = w; S.height = h;
      S.getContext("2d", opts).fillRect(0, 0, w, h);
      const D = document.createElement("canvas"); D.width = 1600; D.height = 900;
      document.body.appendChild(D); D.style.cssText = "position:fixed;left:0;top:0;opacity:0.01";
      const dc = D.getContext("2d");
      const z = Math.min(1600 / w, 900 / h);
      const tag = kind + " " + w + "x" + h + ": ";
      const dab = (i) => { lc.fillStyle = i & 1 ? "#a33" : "#3a3"; lc.fillRect((i * 37) % (w - 80), (i * 53) % (h - 80), 60, 60); };
      time(tag + "small fill (layer only)", 10, (i) => { dab(i); sync(L); });
      time(tag + "small fill + draw layer to screen", 10, (i) => { dab(i); dc.drawImage(L, 0, 0, w * z, h * z); sync(D); });
      time(tag + "small fill + draw only that area", 10, (i) => {
        dab(i); const x = (i * 37) % (w - 80), y = (i * 53) % (h - 80);
        dc.drawImage(L, x, y, 64, 64, x * z, y * z, 64 * z, 64 * z); sync(D); });
      time(tag + "clipped copy from same-size canvas", 10, (i) => {
        const x = (i * 37) % (w - 80), y = (i * 53) % (h - 80);
        lc.save(); lc.beginPath(); lc.rect(x, y, 64, 64); lc.clip();
        lc.clearRect(x, y, 64, 64); lc.drawImage(S, x, y, 64, 64, x, y, 64, 64); lc.restore(); sync(L); });
      D.remove();
    }
  }
  return out;
})()`;

// Does keeping many big GPU canvases around (undo copies) slow drawing down?
const MICRO2 = `(async () => {
  const out = {}, W = 6000, H = 4000;
  const mk = (opts) => { const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d", opts); return c; };
  const L = mk({}), lc = L.getContext("2d"); lc.fillStyle = "#468"; lc.fillRect(0, 0, W, H);
  const D = document.createElement("canvas"); D.width = 1600; D.height = 900;
  document.body.appendChild(D); D.style.cssText = "position:fixed;left:0;top:0;opacity:0.01";
  const dc = D.getContext("2d"), z = Math.min(1600 / W, 900 / H);
  const frame = (i) => { lc.fillStyle = i & 1 ? "#a33" : "#3a3"; lc.fillRect((i * 37) % 5900, (i * 53) % 3900, 60, 60);
    dc.drawImage(L, 0, 0, W * z, H * z); dc.getImageData(0, 0, 1, 1); };
  const time = (name, fn) => { fn(0); const t = performance.now(); for (let i = 1; i <= 10; i++) fn(i); out[name] = +((performance.now() - t) / 10).toFixed(1); };
  // read the layer back the way autosave does, then draw again
  time("before any read-back, frame", frame);
  for (let n = 1; n <= 4; n++) {
    let t = performance.now();
    const bmp = await createImageBitmap(L); bmp.close();
    out["read-back " + n + " (createImageBitmap) took"] = +(performance.now() - t).toFixed(1);
    time("after read-back " + n + ", frame", frame);
  }
  // and the safe way: copy on the GPU first, read the copy
  const L2 = mk({}), l2 = L2.getContext("2d"); l2.drawImage(L, 0, 0);
  const frame2 = (i) => { l2.fillStyle = i & 1 ? "#a33" : "#3a3"; l2.fillRect((i * 37) % 5900, (i * 53) % 3900, 60, 60);
    dc.drawImage(L2, 0, 0, W * z, H * z); dc.getImageData(0, 0, 1, 1); };
  for (let n = 1; n <= 4; n++) {
    const t = performance.now();
    const c = mk({}); c.getContext("2d").drawImage(L2, 0, 0);
    const bmp = await createImageBitmap(c); bmp.close();
    out["copy-then-read " + n + " took"] = +(performance.now() - t).toFixed(1);
    time("after copy-then-read " + n + ", frame", frame2);
  }
  const keep = [];
  for (const [kind, opts] of [] /* held-copies test: no effect, skipped */) {
    keep.length = 0;
    time(kind + " copies: 0 held, frame", frame);
    for (let n = 1; n <= 12; n++) {
      const t = performance.now();
      const c = mk(opts); c.getContext("2d").drawImage(L, 0, 0); c.getContext("2d").getImageData(0, 0, 1, 1);
      keep.push(c);
      const copyMs = performance.now() - t;
      if (n % 3 === 0) { time(kind + " copies: " + n + " held, frame", frame); out[kind + " copies: " + n + " held, copy"] = +copyMs.toFixed(1); }
    }
  }
  D.remove();
  return out;
})()`;

if (args.includes("micro2")) {
  const b = await (BROWSER === "edge" ? launchEdge() : launchFirefox());
  try {
    for (const [k, v] of Object.entries(await b.evaluate(MICRO2))) console.log(k.padEnd(40) + String(v).padStart(8) + " ms");
  } finally { await b.close(); clearInterval(keepAlive); }
  process.exit(0);
}

if (args.includes("micro")) {
  const b = await (BROWSER === "edge" ? launchEdge() : launchFirefox());
  try {
    for (const [k, v] of Object.entries(await b.evaluate(MICRO))) console.log(k.padEnd(60) + String(v).padStart(8) + " ms");
  } finally { await b.close(); clearInterval(keepAlive); }
  process.exit(0);
}

const f = (n, d = 1) => (n === undefined ? "-" : n.toFixed(d)).padStart(7);
console.log(`${BROWSER}, image ${W}x${H}${ON_BG ? " (painting on the picture)" : ""}, ${MOVES} pointer events every ${INTERVAL} ms`);
for (const kind of KINDS) {
  // Edge sometimes starts on Windows' software renderer; that run is useless
  let out;
  for (let tries = 0; tries < 4; tries++) {
    out = await run(kind);
    if (!/Basic Render|SwiftShader|no WebGL/.test(out.gpuInfo)) break;
    console.log(`(got ${out.gpuInfo}, retrying)`);
  }
  const { gpuInfo, results } = out;
  console.log(`\n== layers: ${kind}   (${gpuInfo})`);
  console.log("case          fps  frame p50  p95    max   ev/s  maxEv   render ms  move ms");
  for (const r of results) {
    console.log(r.case.padEnd(12) + f(r.fps) + f(r.p50) + f(r.p95) + f(r.max) + f(r.eventsPerSec)
      + f(r.maxEventMs) + "  " + f(r.renderMs, 2) + "  " + f(r.moveMs, 2)
      + (r.downMs !== undefined ? `   pen-down ${r.downMs.toFixed(0)} ms, pen-up ${r.upMs.toFixed(0)} ms` : ""));
  }
}
console.log("\nframe = ms between painted frames. render/move ms = JS time per call;");
console.log("GPU work shows up in the frame times, not there.");
clearInterval(keepAlive);
