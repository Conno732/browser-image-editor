"use strict";

(function () {
  const canvas = document.getElementById("view");
  Editor.init(canvas);
  UI.init();
  Colors.init();
  Tools.set("brush");
  Editor.newDocument(1280, 800, "#ffffff");

  let spaceHeld = false;
  let panDrag = null;   // {sx, sy, panX, panY}
  let pointerDown = false;

  // ---- pointer -----------------------------------------------------------

  canvas.addEventListener("pointerdown", (e) => {
    if (document.querySelector(".context-menu")) {
      UI.closeContextMenu();
      return; // the click that dismisses the menu shouldn't also paint
    }
    if (e.button !== 0 && e.button !== 1) return;
    canvas.setPointerCapture(e.pointerId);
    const s = Editor.clientToScreen(e.clientX, e.clientY);
    if (spaceHeld || e.button === 1) {
      panDrag = { sx: e.clientX, sy: e.clientY, panX: Editor.view.panX, panY: Editor.view.panY };
      canvas.style.cursor = "grabbing";
      e.preventDefault();
      return;
    }
    if (!Editor.doc) return;
    // painting after using a filter slider: give the keyboard back to the tools
    if (document.activeElement && document.activeElement.closest("#filter-panel")) document.activeElement.blur();
    pointerDown = true;
    Editor.pointerDown = true;
    Tools.down(Editor.screenToDoc(s.x, s.y), e);
  });

  canvas.addEventListener("pointermove", (e) => {
    const s = Editor.clientToScreen(e.clientX, e.clientY);
    const p = Editor.screenToDoc(s.x, s.y);
    Editor.pointer = { x: p.x, y: p.y, sx: s.x, sy: s.y, over: true };
    UI.updatePos();

    if (panDrag) {
      Editor.view.panX = panDrag.panX + (e.clientX - panDrag.sx) * Editor.dpr;
      Editor.view.panY = panDrag.panY + (e.clientY - panDrag.sy) * Editor.dpr;
      Editor.render();
      return;
    }
    if (pointerDown && Editor.doc) {
      Tools.move(p, e);
    } else if (Tools.brushLike.includes(Tools.current)) {
      Editor.render(); // keep brush cursor circle tracking
    } else if (Tools.defs[Tools.current].hover && !spaceHeld) {
      Tools.defs[Tools.current].hover(p);
    }
  });

  canvas.addEventListener("pointerup", (e) => {
    if (panDrag) {
      panDrag = null;
      canvas.style.cursor = spaceHeld ? "grab" : Tools.cursorFor();
      return;
    }
    if (!pointerDown) return;
    pointerDown = false;
    Editor.pointerDown = false;
    const s = Editor.clientToScreen(e.clientX, e.clientY);
    Tools.up(Editor.screenToDoc(s.x, s.y), e);
    if (FilterPanel.isOpen()) Editor.render(); // let the filter preview catch up
  });

  canvas.addEventListener("pointerleave", () => {
    Editor.pointer.over = false;
    UI.updatePos();
    Editor.render();
  });

  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    UI.openContextMenu(e.clientX, e.clientY);
  });

  // ---- wheel zoom -----------------------------------------------------------

  // Scrolling zooms around the pointer, in proportion to how far the wheel
  // or fingers moved: a mouse notch is ~12%, and the many small events a
  // touchpad or smooth wheel sends (including the odd one going the other
  // way) add up smoothly instead of each jumping a full step. A pinch
  // (Ctrl+wheel) zooms faster; sideways scrolling pans. Applied once a frame.
  let wheelZoom = 1, wheelPanX = 0, wheelPanY = 0, wheelAt = null, wheelRaf = 0;
  const flushWheel = () => {
    wheelRaf = 0;
    if (!Editor.doc) return;
    Editor.view.panX = Math.round(Editor.view.panX - wheelPanX);
    Editor.view.panY = Math.round(Editor.view.panY - wheelPanY);
    wheelPanX = wheelPanY = 0;
    if (wheelZoom !== 1 && wheelAt) Editor.setZoom(Editor.view.zoom * wheelZoom, wheelAt.x, wheelAt.y);
    else Editor.render();
    wheelZoom = 1;
  };
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!Editor.doc) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (Math.abs(dx) > Math.abs(dy) && !e.ctrlKey) {
      wheelPanX += dx * Editor.dpr;
    } else {
      // pinches report small deltas: a faster rate (but not for Ctrl + a real wheel notch)
      const pinch = e.ctrlKey && Math.abs(dy) < 50;
      wheelZoom *= Math.exp(-Utils.clamp(dy, -150, 150) * (pinch ? 0.01 : 0.0012));
      wheelAt = Editor.clientToScreen(e.clientX, e.clientY);
    }
    if (!wheelRaf) wheelRaf = requestAnimationFrame(flushWheel);
  }, { passive: false });

  // Ctrl+wheel or a pinch over the panels would zoom the whole page instead.
  window.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

  // ---- resize ------------------------------------------------------------------

  new ResizeObserver(() => Editor.resizeView()).observe(canvas.parentElement);

  // ---- file open ------------------------------------------------------------------

  // Pixlr documents and backups are imported into the gallery. Images open
  // as a new document when the current one is a fresh blank page, otherwise
  // they are added as layers.
  async function openFiles(files) {
    const projects = files.filter(f => /\.(pxz|zip)$/i.test(f.name));
    if (projects.length) await UI.importProjects(projects);
    const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|ico|svg|tiff?|jfif)$/i;
    const images = files.filter(f => !/\.(pxz|zip)$/i.test(f.name) &&
      (f.type.startsWith("image/") || IMAGE_EXT.test(f.name) || !f.type || f.type === "application/octet-stream"));
    for (const file of files) {
      if (!images.includes(file) && !projects.includes(file)) {
        UI.toast(`"${file.name}" isn't an image (${file.type || "unknown type"}).`, "error");
      }
    }
    for (const file of images) {
      try {
        const img = await Utils.loadImageFromFile(file);
        const name = (file.name || "Image").replace(/\.[^.]+$/, "");
        const asDoc = Editor.isPristine();
        if (asDoc) Editor.fromImage(img, name);
        else Editor.addImageAsLayer(img, name);
        UI.toast(asDoc ? `Opened "${name}"` : `Added "${name}" as a layer`);
        const dlg = document.querySelector("dialog[open]");
        if (dlg && dlg.id === "dlg-projects") dlg.close();
      } catch (err) {
        UI.toast(`Couldn't read "${file.name}" as an image (${file.type || "unknown type"}, ${file.size} bytes).`, "error");
      }
    }
  }
  window.openFiles = openFiles; // for tests

  document.getElementById("file-input").addEventListener("change", (e) => {
    openFiles([...e.target.files]);
    e.target.value = "";
  });

  // Drop overlay: shown while files are dragged over the window.
  const overlay = document.getElementById("drop-overlay");
  let dragDepth = 0;
  // Files from the OS, or paths/links from apps like VS Code and other pages.
  const DROP_TYPES = ["Files", "text/uri-list", "codefiles", "resourceurls", "text/html"];
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].some(t => DROP_TYPES.includes(t));
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    overlay.querySelector("span").textContent = Editor.isPristine() || !Editor.doc
      ? "Drop to open" : "Drop to add as a layer";
    overlay.classList.add("show");
  });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.classList.remove("show");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove("show");
    const dt = e.dataTransfer;
    if (dt.files.length) openFiles([...dt.files]);
    else openDropped(dt);
  });

  // What a non-file drop points at: local paths (VS Code sends these, as
  // plain paths, file:// URIs or vscode-resource URLs from its image preview)
  // and web links (images dragged from other pages).
  function droppedRefs(dt) {
    const out = [];
    const localPath = (p) => /^\/[a-z]:/i.test(p) ? p.slice(1) : p;
    const add = (raw) => {
      const s = String(raw || "").trim();
      if (!s || s.startsWith("#")) return;
      let m;
      if (/^file:/i.test(s)) {
        try { out.push({ path: localPath(decodeURIComponent(new URL(s).pathname)) }); } catch (err) {}
      } else if ((m = s.match(/^https?:\/\/file\+\.vscode-resource\.vscode-cdn\.net(\/[^?#]*)/i)) ||
                 (m = s.match(/^vscode-(?:file|resource|webview-resource):\/\/[^/]*(\/[^?#]*)/i))) {
        out.push({ path: localPath(decodeURIComponent(m[1])) });
      } else if (/^(https?|data|blob):/i.test(s)) {
        out.push({ url: s });
      } else if (/^[a-z]:[\\/]/i.test(s) || /^\\\\/.test(s)) {
        out.push({ path: s });
      }
    };
    const json = (type) => { try { return JSON.parse(dt.getData(type) || "[]"); } catch (err) { return []; } };
    json("codefiles").forEach(add);
    json("resourceurls").forEach(add);
    (dt.getData("text/uri-list") || "").split(/\r?\n/).forEach(add);
    if (!out.length) {
      const m = (dt.getData("text/html") || "").match(/<img[^>]+src=["']([^"']+)["']/i);
      if (m) add(m[1].replace(/&amp;/g, "&"));
    }
    if (!out.length) (dt.getData("text/plain") || "").split(/\r?\n/).forEach(add);
    const seen = new Set();
    return out.filter(r => { const k = r.path || r.url; if (seen.has(k)) return false; seen.add(k); return true; });
  }

  // Local files come through the local server (pages can't read disk paths).
  // The hosted copy is static files only, so there's no server to ask.
  const localServer = /^(pixel\.localhost|localhost|127\.0\.0\.1)$/.test(location.hostname);
  async function fetchRef(ref) {
    if (ref.path) {
      if (!localServer) throw new Error("drag it from File Explorer instead (only the local copy can open file paths)");
      const res = await fetch("/__file?path=" + encodeURIComponent(ref.path), { headers: { "X-Pixel-Local": "1" } });
      if (!res.ok) throw new Error(res.status === 404 ? "file not found" : "the local server can't open it (" + res.status + ")");
      return new File([await res.blob()], ref.path.split(/[\\/]/).pop(), { type: res.headers.get("Content-Type") || "" });
    }
    let res;
    try {
      res = await fetch(ref.url);
    } catch (err) {
      // most sites don't allow pages to download their images; the local
      // server can fetch them instead
      if (!/^https?:/i.test(ref.url)) throw err;
      if (!localServer) throw new Error("that site doesn't allow downloading its images; save it first, then open the file");
      res = await fetch("/__fetch?url=" + encodeURIComponent(ref.url), { headers: { "X-Pixel-Local": "1" } });
    }
    if (!res.ok) throw new Error("download failed (" + res.status + ")");
    const blob = await res.blob();
    const name = decodeURIComponent(new URL(ref.url, location.href).pathname.split("/").pop() || "image");
    return new File([blob], name, { type: blob.type });
  }

  async function openDropped(dt) {
    const refs = droppedRefs(dt);
    if (!refs.length) {
      const sample = [...dt.types].map(t => `${t}: ${(dt.getData(t) || "").slice(0, 80)}`).join(" | ");
      UI.toast("No image found in that drop. It contained " + (sample || "nothing readable") + ".", "error", 15000);
      console.warn("Unrecognized drop", [...dt.types].map(t => [t, dt.getData(t)]));
      return;
    }
    const files = [];
    for (const ref of refs) {
      try {
        files.push(await fetchRef(ref));
      } catch (err) {
        UI.toast(`Couldn't open ${ref.path || ref.url.slice(0, 120)}: ${err.message}`, "error", 12000);
      }
    }
    if (files.length) await openFiles(files);
  }
  window.droppedRefs = droppedRefs; // for tests

  document.addEventListener("paste", (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const imageItem = items.find(i => i.type.startsWith("image/"));
    if (imageItem) {
      e.preventDefault();
      openFiles([imageItem.getAsFile()]);
    }
  });

  // ---- keyboard ---------------------------------------------------------------------

  function inTextField() {
    const el = document.activeElement;
    return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" ||
                  document.querySelector("dialog[open]"));
  }

  window.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !inTextField()) {
      if (!spaceHeld) {
        spaceHeld = true;
        if (!panDrag) canvas.style.cursor = "grab";
      }
      e.preventDefault();
      return;
    }
    if (inTextField()) return;

    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Shortcuts follow Pixlr Editor. Ctrl+V is left to the browser's paste event.
    if (ctrl) {
      if (e.shiftKey && "icj".includes(key)) return; // browser devtools
      const zoomIn = () => Editor.setZoom(Editor.view.zoom * 1.25);
      const handled = {
        "z": () => e.shiftKey ? History.redo() : History.undo(),
        "r": () => Transform.active ? Transform.apply() : Transform.begin(),
        "k": () => Transform.active ? Transform.apply() : Transform.begin("distort"),
        "y": () => History.redo(),
        "e": () => e.shiftKey ? UI.openExportDialog() : UI.show("dlg-new"),
        "n": () => UI.show("dlg-new"),
        "o": () => document.getElementById("file-input").click(),
        "s": () => e.shiftKey ? UI.show("dlg-save") : UI.saveProject(),
        "g": () => UI.openGallery(),
        "p": () => Editor.print(),
        "x": () => Editor.copySelection(true),
        "c": () => Editor.copySelection(false),
        "a": () => Editor.selectAll(),
        // Pixlr lists Ctrl+D as both Deselect and Duplicate layer: deselect
        // while a selection is showing, otherwise duplicate.
        "d": () => Editor.selectionOnScreen() ? Editor.deselect() : Editor.duplicateLayer(),
        "j": () => Editor.duplicateLayer(),
        "i": () => Filters.applyDirect("invert"),
        "u": () => UI.openFilterDialog("hue-saturation"),
        "l": () => UI.openFilterDialog("levels"),
        "m": () => UI.openFilterDialog("curves"),
        "4": () => Editor.moveLayer(1),
        "5": () => Editor.moveLayer(-1),
        "6": () => Editor.mergeDown(),
        "7": () => Editor.mergeVisible(),
        "8": () => Editor.flattenImage(),
        "=": zoomIn,
        "+": zoomIn,
        "-": () => Editor.setZoom(Editor.view.zoom / 1.25),
        "0": () => Editor.fitView(),
        "1": () => Editor.setZoom(1),
        "2": () => Editor.fillView(),
        "3": () => Editor.setZoom(3),
      }[key];
      if (handled) {
        e.preventDefault();
        // holding the keys auto-repeats: only zoom and undo/redo should repeat
        if (e.repeat && !"zy=+-".includes(key)) return;
        if (!"zyrk".includes(key)) Transform.apply(); // save, export etc. see the result
        handled();
      }
      return;
    }

    if (key === "x") {
      Colors.cycle(e.shiftKey ? -1 : 1);
      return;
    }
    if (key === "d") { // Blur -> Sharpen -> Smudge -> Blur
      if (Tools.current === "blur" && Tools.opts.blurMode === "blur") {
        Tools.opts.blurMode = "sharpen";
        Tools.set("blur");
      } else if (Tools.current === "blur") {
        Tools.set("smudge");
      } else {
        Tools.opts.blurMode = "blur";
        Tools.set("blur");
      }
      return;
    }
    const toolKeys = {
      v: "move", m: "select", l: "lasso", w: "wand", c: "crop", b: "brush", e: "eraser", f: "fill",
      a: "colorReplace", i: "eyedropper", t: "text", u: "shape", s: "clone",
      o: "dodge", r: "sponge", z: "zoom", q: "liquify",
    };
    if (toolKeys[key] && !e.altKey) { Tools.set(toolKeys[key]); return; }

    switch (e.key) {
      case "Tab":
        e.preventDefault();
        UI.togglePreview();
        break;
      case "Delete":
        if (Editor.selection) Editor.deleteSelectionContents();
        else Editor.deleteLayer();
        break;
      case "Backspace":
        if (Lasso.pending()) Lasso.undoPoint();
        else Editor.deleteSelectionContents();
        break;
      case "Escape":
        if (Colors.pop) Colors.close();
        else if (FilterPanel.isOpen()) FilterPanel.close();
        else if (document.querySelector(".context-menu")) UI.closeContextMenu();
        else if (Transform.active) Transform.cancel();
        else if (Lasso.pending()) Lasso.cancel();
        else if (Tools.current === "crop" && Tools.cropRect) Tools.cancelCrop();
        else Editor.deselect();
        break;
      case "Enter":
        if (Transform.active) Transform.apply();
        else if (Lasso.pending()) Lasso.finish();
        else if (Tools.current === "crop" && Tools.cropRect) Tools.applyCrop();
        break;
      case "[":
        Tools.opts.size = Math.max(1, Tools.opts.size - Math.max(1, Math.round(Tools.opts.size * 0.15)));
        UI.renderToolOptions(); Editor.render();
        break;
      case "]":
        Tools.opts.size = Math.min(300, Tools.opts.size + Math.max(1, Math.round(Tools.opts.size * 0.15)));
        UI.renderToolOptions(); Editor.render();
        break;
      case "+":
      case "=":
        Editor.setZoom(Editor.view.zoom * 1.25);
        break;
      case "-":
        Editor.setZoom(Editor.view.zoom / 1.25);
        break;
      case "0":
        Editor.fitView();
        break;
      case "1":
        Editor.setZoom(1);
        break;
      case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown": {
        if (Transform.active) {
          const step = e.shiftKey ? 10 : 1;
          Transform.nudge(e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0,
                          e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0);
          e.preventDefault();
          break;
        }
        if (Tools.current !== "move") break;
        const layer = Editor.activeLayer();
        if (!layer) break;
        const step = e.shiftKey ? 10 : 1;
        History.record("Nudge");
        if (e.key === "ArrowLeft") layer.x -= step;
        if (e.key === "ArrowRight") layer.x += step;
        if (e.key === "ArrowUp") layer.y -= step;
        if (e.key === "ArrowDown") layer.y += step;
        Editor.render();
        e.preventDefault();
        break;
      }
    }
  });

  // Save before the tab is hidden or closed.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") Autosave.flush();
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      spaceHeld = false;
      if (!panDrag) canvas.style.cursor = Tools.cursorFor();
    }
  });

  UI.setHint("Drop an image anywhere, paste from clipboard, or just start painting.");

  // Stored undo steps of documents that were never saved are no use now;
  // saved projects keep theirs.
  History.dropUnsaved().catch(() => {});
  UI.renderHistory();

  // Like a start screen: show the gallery when there is saved work.
  if (!window.__noGallery) {
    Storage.names().then(names => { if (names.size) UI.openGallery(); }).catch(() => {});
  }
})();
