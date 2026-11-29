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

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!Editor.doc) return;
    const s = Editor.clientToScreen(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    Editor.setZoom(Editor.view.zoom * factor, s.x, s.y);
  }, { passive: false });

  // ---- resize ------------------------------------------------------------------

  new ResizeObserver(() => Editor.resizeView()).observe(canvas.parentElement);

  // ---- file open ------------------------------------------------------------------

  // Pixlr documents and backups are imported into the gallery. Images open
  // as a new document when the current one is a fresh blank page, otherwise
  // they are added as layers.
  async function openFiles(files) {
    const projects = files.filter(f => /\.(pxz|zip)$/i.test(f.name));
    if (projects.length) await UI.importProjects(projects);
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      try {
        const img = await Utils.loadImageFromFile(file);
        const name = file.name.replace(/\.[^.]+$/, "");
        if (Editor.isPristine()) Editor.fromImage(img, name);
        else Editor.addImageAsLayer(img, name);
        const dlg = document.querySelector("dialog[open]");
        if (dlg && dlg.id === "dlg-projects") dlg.close();
      } catch (err) {
        UI.setHint("Could not open " + file.name);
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
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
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
    if (e.dataTransfer.files.length) openFiles([...e.dataTransfer.files]);
  });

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
        // Pixlr lists Ctrl+D as both Deselect and Duplicate layer.
        "d": () => Editor.selection ? Editor.deselect() : Editor.duplicateLayer(),
        "j": () => Editor.duplicateLayer(),
        "i": () => Filters.applyDirect("invert"),
        "u": () => UI.openFilterDialog("hue-saturation"),
        "l": () => UI.openFilterDialog("levels"),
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
        if (!"zyr".includes(key)) Transform.apply(); // save, export etc. see the result
        handled();
      }
      return;
    }

    if (key === "x") {
      Colors.cycle(e.shiftKey ? -1 : 1);
      return;
    }
    if (key === "d") {
      Tools.set(Tools.current === "blur" ? "smudge" : "blur");
      return;
    }
    const toolKeys = {
      v: "move", m: "select", c: "crop", b: "brush", e: "eraser", f: "fill",
      a: "colorReplace", i: "eyedropper", t: "text", u: "shape", s: "clone",
      o: "dodge", r: "sponge", z: "zoom",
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
        Editor.deleteSelectionContents();
        break;
      case "Escape":
        if (Colors.pop) Colors.close();
        else if (document.querySelector(".context-menu")) UI.closeContextMenu();
        else if (Transform.active) Transform.cancel();
        else if (Tools.current === "crop" && Tools.cropRect) Tools.cancelCrop();
        else Editor.deselect();
        break;
      case "Enter":
        if (Transform.active) Transform.apply();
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

  // Like a start screen: show the gallery when there is saved work.
  if (!window.__noGallery) {
    Storage.names().then(names => { if (names.size) UI.openGallery(); }).catch(() => {});
  }
})();
