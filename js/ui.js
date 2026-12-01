"use strict";

const UI = {

  // ---- toolbar icon set (inline SVG) ------------------------------------

  icons: {
    move: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
    select: '<rect x="4" y="5" width="16" height="14" stroke-dasharray="3 3"/>',
    wand: '<path d="M4 20L15 9M13.5 7.5l3 3"/><path d="M18 3v3M16.5 4.5h3M20 9v2M19 10h2M10 3v2M9 4h2"/>',
    lasso: '<path d="M7 17c-3-1.5-4-4-2.5-6.5C6.5 7 11 5 15.5 5.5S21 9 19.5 12s-6 4.5-10 4.5" stroke-dasharray="3 2"/><path d="M7 17c-1 1.5-.5 3 1 3.5"/>',
    crop: '<path d="M7 3v14h14M3 7h14v14"/>',
    brush: '<path d="M15 4l5 5-8 8c-1.5 1.5-4.5 2-8 3 1-3.5 1.5-6.5 3-8z"/>',
    eraser: '<path d="M15 5l5 5-9 9H7l-3-3 11-11zM4 20h16"/>',
    fill: '<path d="M12 4L5 11l7 7 7-7zM12 4V2"/><path d="M20 14c1 1.5 1.6 2.6 1.6 3.5a1.6 1.6 0 11-3.2 0c0-.9.6-2 1.6-3.5z"/>',
    eyedropper: '<path d="M4 20l1-4 8-8 3 3-8 8zM13 6l2-2a2.1 2.1 0 013 3l-2 2z"/>',
    text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
    shape: '<rect x="3" y="3" width="10" height="10"/><circle cx="15.5" cy="15.5" r="5.5"/>',
    clone: '<rect x="5" y="11" width="14" height="8" rx="1"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    smudge: '<path d="M4 18c3 0 4-2 5-5s2-6 6-6c3 0 5 2 5 5"/><circle cx="5" cy="18" r="2"/>',
    blur: '<path d="M12 3c3.5 4.5 6 7.8 6 10.5a6 6 0 11-12 0C6 10.8 8.5 7.5 12 3z"/>',
    dodge: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
    sponge: '<rect x="4" y="7" width="16" height="11" rx="3"/><circle cx="9" cy="11" r="1"/><circle cx="14" cy="13" r="1.2"/><circle cx="16" cy="10" r=".8"/>',
    colorReplace: '<path d="M15 4l5 5-8 8c-1.5 1.5-4.5 2-8 3 1-3.5 1.5-6.5 3-8z"/><path d="M3 4h4M5 2v4M19 17a2.5 2.5 0 01-4 2"/>',
    liquify: '<path d="M4 8c3-3 5 3 8 0s5-3 8 0M4 13c3-3 5 3 8 0s5-3 8 0M4 18c3-3 5 3 8 0s5-3 8 0"/>',
    zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5M10.5 8v5"/>',
    hand: '<path d="M8 12V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V7a1.5 1.5 0 013 0v6.5l1.5-1.5a1.5 1.5 0 012 2L17 18c-1 1.7-2.5 2.5-4.5 2.5S8.5 19 8 17z"/>',
  },

  toolOrder: ["move", "select", "lasso", "wand", "crop", "brush", "eraser", "fill", "colorReplace", "liquify", "smudge", "blur",
              "dodge", "sponge", "eyedropper", "text", "shape", "clone", "zoom", "hand"],
  toolNames: {
    move: "Move (V)", select: "Marquee select (M)", lasso: "Lasso (L): freehand or polygon", wand: "Magic wand (W): select similar colors", crop: "Crop (C)", brush: "Brush (B)",
    eraser: "Eraser (E)", fill: "Fill (F)", eyedropper: "Picker (I)",
    text: "Text (T)", shape: "Shape (U)", clone: "Clone Stamp (S)", hand: "Hand (hold Space)",
    smudge: "Smudge (D cycles Blur, Sharpen, Smudge)", blur: "Blur / Sharpen (D cycles Blur, Sharpen, Smudge)",
    dodge: "Dodge / Burn (O)", sponge: "Sponge / Color (R)", colorReplace: "Color Replace (A)", zoom: "Zoom (Z)",
    liquify: "Liquify (Q): push, grow, shrink, swirl, restore",
  },

  init() {
    this.buildMenus();
    this.buildToolbar();
    this.wireLayerPanel();
    this.wireDialogs();
    this.wireZoomControls();
    this.renderToolOptions();
    this.refreshAll();
  },

  // ---- menus ----------------------------------------------------------------

  menuConfig() {
    return [
      { label: "File", items: [
        { label: "New…", shortcut: "Ctrl+E", action: () => UI.show("dlg-new") },
        { label: "Open Image…", shortcut: "Ctrl+O", action: () => document.getElementById("file-input").click() },
        { sep: true },
        { label: "Save Project", shortcut: "Ctrl+S", action: () => UI.saveProject() },
        { label: "Save Project As…", shortcut: "Ctrl+Shift+S", action: () => UI.show("dlg-save") },
        { label: "Gallery…", shortcut: "Ctrl+G", action: () => UI.openGallery() },
        { label: "Versions…", action: () => UI.openVersions() },
        { label: "Import Pixlr Files…", action: () => document.getElementById("import-input").click() },
        { sep: true },
        { label: "Export…", shortcut: "Ctrl+Shift+E", action: () => UI.openExportDialog() },
        { label: "Print…", shortcut: "Ctrl+P", action: () => Editor.print() },
      ]},
      { label: "Edit", items: [
        { label: "Undo", shortcut: "Ctrl+Z", action: () => History.undo() },
        { label: "Redo", shortcut: "Ctrl+Y", action: () => History.redo() },
        { sep: true },
        { label: "Cut", shortcut: "Ctrl+X", action: () => Editor.copySelection(true) },
        { label: "Copy", shortcut: "Ctrl+C", action: () => Editor.copySelection(false) },
        { label: "Paste", shortcut: "Ctrl+V", action: () => UI.pasteFromClipboard() },
        { sep: true },
        { label: "Free Transform", shortcut: "Ctrl+R", action: () => Transform.begin() },
        { label: "Free Distort", shortcut: "Ctrl+K", action: () => Transform.begin("distort") },
        { sep: true },
        { label: "Select All", shortcut: "Ctrl+A", action: () => Editor.selectAll() },
        { label: "Deselect", shortcut: "Ctrl+D", action: () => Editor.deselect() },
        { label: "Invert Selection", action: () => Sel.invert() },
        { label: "Clear Selection", shortcut: "Del", action: () => Editor.deleteSelectionContents() },
      ]},
      { label: "Image", items: [
        { label: "Image Size…", action: () => UI.openResizeDialog() },
        { label: "Canvas Size…", action: () => UI.openCanvasDialog() },
        { label: "Crop to Selection", action: () => Editor.selection && Editor.cropTo(Editor.selection) },
        { sep: true },
        { label: "Rotate 90° CW", action: () => Editor.rotate(90) },
        { label: "Rotate 90° CCW", action: () => Editor.rotate(-90) },
        { label: "Rotate 180°", action: () => Editor.rotate(180) },
        { label: "Flip Horizontal", action: () => Editor.flip("h") },
        { label: "Flip Vertical", action: () => Editor.flip("v") },
      ]},
      { label: "Layer", items: [
        { label: "New Layer", action: () => Editor.addLayer() },
        { label: "Duplicate Layer", shortcut: "Ctrl+D", action: () => Editor.duplicateLayer() },
        { label: "Delete Layer", shortcut: "Del", action: () => Editor.deleteLayer() },
        { sep: true },
        { label: "Merge Down", shortcut: "Ctrl+6", action: () => Editor.mergeDown() },
        { label: "Merge Visible", shortcut: "Ctrl+7", action: () => Editor.mergeVisible() },
        { label: "Flatten Image", shortcut: "Ctrl+8", action: () => Editor.flattenImage() },
        { sep: true },
        { label: "Bring Forward", shortcut: "Ctrl+4", action: () => Editor.moveLayer(1) },
        { label: "Send Backward", shortcut: "Ctrl+5", action: () => Editor.moveLayer(-1) },
      ]},
      { label: "Adjust", items: [
        { label: "Auto Adjust", action: () => Filters.applyDirect("auto-contrast") },
        { label: "Auto Pop", action: () => Filters.applyDirect("auto-pop") },
        { label: "Auto B&W", action: () => Filters.applyDirect("auto-bw") },
        { sep: true },
        { label: "Brightness & Contrast…", action: () => UI.openFilterDialog("brightness-contrast") },
        { label: "Temperature & Tint…", action: () => UI.openFilterDialog("temperature") },
        { label: "Hue & Saturation…", shortcut: "Ctrl+U", action: () => UI.openFilterDialog("hue-saturation") },
        { label: "Vibrance…", action: () => UI.openFilterDialog("vibrance") },
        { label: "Mimic HDR…", action: () => UI.openFilterDialog("mimic-hdr") },
        { label: "Color Balance…", action: () => UI.openFilterDialog("color-balance") },
        { label: "Monochrome…", action: () => UI.openFilterDialog("monochrome") },
        { label: "Highlights & Shadows…", action: () => UI.openFilterDialog("highlights-shadows") },
        { label: "Exposure & Gamma…", action: () => UI.openFilterDialog("exposure") },
        { label: "Curves…", shortcut: "Ctrl+M", action: () => UI.openFilterDialog("curves") },
        { label: "Levels…", shortcut: "Ctrl+L", action: () => UI.openFilterDialog("levels") },
        { label: "Gradient Map…", action: () => UI.openFilterDialog("gradient-map") },
        { sep: true },
        { label: "Threshold…", action: () => UI.openFilterDialog("threshold") },
        { label: "Threshold Alpha…", action: () => UI.openFilterDialog("threshold-alpha") },
        { label: "Posterize…", action: () => UI.openFilterDialog("posterize") },
        { label: "Desaturate", action: () => Filters.applyDirect("desaturate") },
        { label: "Grayscale", action: () => Filters.applyDirect("grayscale") },
        { label: "Sepia", action: () => Filters.applyDirect("sepia") },
        { label: "Invert", shortcut: "Ctrl+I", action: () => Filters.applyDirect("invert") },
        { label: "Solarize", action: () => Filters.applyDirect("solarize") },
      ]},
      { label: "Filter", items: [
        { label: "Details", items: [
          { label: "Sharpen…", action: () => UI.openFilterDialog("sharpen") },
          { label: "Clarity…", action: () => UI.openFilterDialog("clarity") },
          { sep: true },
          { label: "Gaussian Blur…", action: () => UI.openFilterDialog("blur") },
          { label: "Motion Blur…", action: () => UI.openFilterDialog("motion-blur") },
          { label: "Radial Blur…", action: () => UI.openFilterDialog("radial-blur") },
          { label: "Zoom Blur…", action: () => UI.openFilterDialog("zoom-blur") },
          { label: "Smooth…", action: () => UI.openFilterDialog("smooth") },
          { sep: true },
          { label: "Grain…", action: () => UI.openFilterDialog("grain") },
          { label: "Add Noise…", action: () => UI.openFilterDialog("noise") },
          { label: "Remove Noise…", action: () => UI.openFilterDialog("remove-noise") },
        ]},
        { label: "Glitches", items: [
          { label: "Fringe…", action: () => UI.openFilterDialog("fringe") },
          { label: "RGB Split…", action: () => UI.openFilterDialog("rgb-split") },
          { label: "Scanlines…", action: () => UI.openFilterDialog("scanlines") },
          { label: "Interference…", action: () => UI.openFilterDialog("interference") },
          { label: "Slice…", action: () => UI.openFilterDialog("slice") },
        ]},
        { label: "Creative", items: [
          { label: "Wave…", action: () => UI.openFilterDialog("wave") },
          { label: "Reflect…", action: () => UI.openFilterDialog("reflect") },
          { label: "Fish Eye…", action: () => UI.openFilterDialog("fisheye") },
          { label: "Kaleidoscope…", action: () => UI.openFilterDialog("kaleidoscope") },
          { label: "Polar Coordinates", action: () => Filters.applyDirect("polar") },
          { label: "Twirl…", action: () => UI.openFilterDialog("twirl") },
        ]},
        { label: "Stylize", items: [
          { label: "Find Edges", action: () => Filters.applyDirect("edge") },
          { label: "Emboss", action: () => Filters.applyDirect("emboss") },
          { label: "Pixelate…", action: () => UI.openFilterDialog("pixelate") },
          { label: "Mosaic…", action: () => UI.openFilterDialog("mosaic") },
          { label: "Halftone…", action: () => UI.openFilterDialog("halftone") },
        ]},
        { sep: true },
        { label: "Vignette…", action: () => UI.openFilterDialog("vignette") },
        { label: "Bloom…", action: () => UI.openFilterDialog("bloom") },
        { label: "Glamour…", action: () => UI.openFilterDialog("glamour") },
        { label: "Glow…", action: () => UI.openFilterDialog("glow") },
        { label: "Dehaze…", action: () => UI.openFilterDialog("dehaze") },
      ]},
      { label: "View", items: [
        { label: "Zoom In", shortcut: "Ctrl++", action: () => Editor.setZoom(Editor.view.zoom * 1.25) },
        { label: "Zoom Out", shortcut: "Ctrl+-", action: () => Editor.setZoom(Editor.view.zoom / 1.25) },
        { sep: true },
        { label: "Fit Screen", shortcut: "Ctrl+0", action: () => Editor.fitView() },
        { label: "Fill Screen", shortcut: "Ctrl+2", action: () => Editor.fillView() },
        { label: "100%", shortcut: "Ctrl+1", action: () => Editor.setZoom(1) },
        { label: "200%", action: () => Editor.setZoom(2) },
        { label: "300%", shortcut: "Ctrl+3", action: () => Editor.setZoom(3) },
        { sep: true },
        { label: "Preview Mode", shortcut: "Tab", action: () => UI.togglePreview() },
        { label: "Full Screen", shortcut: "F11", action: () => UI.toggleFullscreen() },
      ]},
      { label: "Help", items: [
        { label: "About & Shortcuts", action: () => UI.show("dlg-about") },
      ]},
    ];
  },

  buildMenus() {
    const nav = document.getElementById("menus");
    for (const menu of this.menuConfig()) {
      const wrap = document.createElement("div");
      wrap.className = "menu";
      const btn = document.createElement("button");
      btn.textContent = menu.label;
      const drop = document.createElement("div");
      drop.className = "menu-drop";
      const addItems = (parent, items) => {
        for (const item of items) {
          if (item.sep) {
            const sep = document.createElement("div");
            sep.className = "menu-sep";
            parent.appendChild(sep);
            continue;
          }
          if (item.items) { // submenu, opens on hover
            const wrap = document.createElement("div");
            wrap.className = "menu-subwrap";
            wrap.innerHTML = `<div class="menu-item has-sub"><span>${item.label}</span><span class="shortcut">▸</span></div>`;
            const sub = document.createElement("div");
            sub.className = "menu-drop menu-sub";
            addItems(sub, item.items);
            wrap.appendChild(sub);
            parent.appendChild(wrap);
            continue;
          }
          const el = document.createElement("button");
          el.className = "menu-item";
          el.innerHTML = `<span>${item.label}</span>` +
            (item.shortcut ? `<span class="shortcut">${item.shortcut}</span>` : "");
          el.addEventListener("click", () => { UI.closeMenus(); Transform.apply(); item.action(); });
          parent.appendChild(el);
        }
      };
      addItems(drop, menu.items);
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const wasOpen = wrap.classList.contains("open");
        UI.closeMenus();
        if (!wasOpen) wrap.classList.add("open");
      });
      btn.addEventListener("mouseenter", () => {
        if (document.querySelector(".menu.open")) {
          UI.closeMenus();
          wrap.classList.add("open");
        }
      });
      wrap.appendChild(btn);
      wrap.appendChild(drop);
      nav.appendChild(wrap);
    }
    document.addEventListener("click", () => UI.closeMenus());
  },

  // Hide all panels so only the canvas shows.
  togglePreview() {
    document.body.classList.toggle("preview");
  },

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  },

  // Menu paste: Ctrl+V goes through the browser's paste event instead.
  async pasteFromClipboard() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(t => t.startsWith("image/"));
        if (!type) continue;
        const img = await Utils.loadImageFromFile(await item.getType(type));
        Editor.addImageAsLayer(img, "Pasted");
        return;
      }
      UI.setHint("The clipboard has no image.");
    } catch (err) {
      UI.setHint("Couldn't read the clipboard. Press Ctrl+V instead.");
    }
  },

  closeMenus() {
    document.querySelectorAll(".menu.open").forEach(m => m.classList.remove("open"));
    this.closeContextMenu();
  },

  // ---- right-click context menu ------------------------------------------

  openContextMenu(clientX, clientY) {
    this.closeContextMenu();
    if (!Editor.doc) return;
    const menu = document.createElement("div");
    menu.className = "menu-drop context-menu";

    const add = (label, action) => {
      const el = document.createElement("button");
      el.className = "menu-item";
      el.innerHTML = `<span>${label}</span>`;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        UI.closeContextMenu();
        action();
      });
      menu.appendChild(el);
    };
    const sep = () => {
      const el = document.createElement("div");
      el.className = "menu-sep";
      menu.appendChild(el);
    };

    if (Editor.selection) {
      add("Deselect", () => Editor.deselect());
      add("Fill Selection", () => UI.fillSelection());
      add("Delete Selection", () => Editor.deleteSelectionContents());
      add("Crop to Selection", () => Editor.cropTo(Editor.selection));
    } else {
      add("Select All", () => Editor.selectAll());
    }
    sep();
    add("New Layer", () => Editor.addLayer());
    add("Duplicate Layer", () => Editor.duplicateLayer());
    add("Delete Layer", () => Editor.deleteLayer());
    add("Merge Down", () => Editor.mergeDown());
    add("Free Transform", () => Transform.begin());
    add("Free Distort", () => Transform.begin("distort"));
    sep();
    add("Undo", () => History.undo());
    add("Redo", () => History.redo());
    sep();
    add("Fit View", () => Editor.fitView());
    add("Zoom 100%", () => Editor.setZoom(1));

    document.body.appendChild(menu);
    const x = Math.min(clientX, window.innerWidth - menu.offsetWidth - 6);
    const y = Math.min(clientY, window.innerHeight - menu.offsetHeight - 6);
    menu.style.left = Math.max(0, x) + "px";
    menu.style.top = Math.max(0, y) + "px";
  },

  closeContextMenu() {
    document.querySelectorAll(".context-menu").forEach(m => m.remove());
  },

  fillSelection() {
    const layer = Editor.activeLayer();
    if (!layer || !Editor.selection) return;
    History.record("Fill selection");
    const s = Utils.roundRect(Editor.selection);
    layer.ctx.save();
    Editor.clipToSelection(layer.ctx, layer.x, layer.y);
    layer.ctx.fillStyle = Tools.color;
    layer.ctx.fillRect(s.x - layer.x, s.y - layer.y, s.w, s.h);
    layer.ctx.restore();
    Editor.render();
    UI.refreshLayers();
  },

  // ---- toolbar ---------------------------------------------------------------

  buildToolbar() {
    const bar = document.createElement("div");
    bar.id = "tool-list";
    document.getElementById("toolbar").appendChild(bar);
    for (const name of this.toolOrder) {
      const btn = document.createElement("button");
      btn.className = "tool-btn";
      btn.dataset.tool = name;
      btn.title = this.toolNames[name];
      btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${this.icons[name]}</svg>`;
      btn.addEventListener("click", () => Tools.set(name));
      bar.appendChild(btn);
    }
    this.updateToolbar();
  },

  updateToolbar() {
    document.querySelectorAll(".tool-btn").forEach(b =>
      b.classList.toggle("active", b.dataset.tool === Tools.current));
    Editor.canvas.style.cursor = Tools.cursorFor();
  },

  // ---- tool options bar --------------------------------------------------------

  renderToolOptions() {
    const bar = document.getElementById("tool-options");
    bar.innerHTML = "";
    const t = Tools.current;

    const addColor = () => {
      const label = document.createElement("label");
      label.innerHTML = `Color <input type="color" value="${Tools.color}">`;
      label.querySelector("input").addEventListener("input", e => Colors.set(e.target.value));
      bar.appendChild(label);
    };
    const addSlider = (text, key, min, max) => {
      const label = document.createElement("label");
      label.innerHTML = `${text} <input type="range" min="${min}" max="${max}" value="${Tools.opts[key]}"><span class="val">${Tools.opts[key]}</span>`;
      const input = label.querySelector("input");
      const val = label.querySelector(".val");
      input.addEventListener("input", e => {
        Tools.opts[key] = +e.target.value;
        val.textContent = e.target.value;
        Editor.render();
      });
      bar.appendChild(label);
    };
    const addSelect = (text, key, options) => {
      const label = document.createElement("label");
      label.innerHTML = `${text} <select>${options.map(o => `<option value="${o[0]}"${Tools.opts[key] === o[0] ? " selected" : ""}>${o[1]}</option>`).join("")}</select>`;
      label.querySelector("select").addEventListener("change", e => { Tools.opts[key] = e.target.value; });
      bar.appendChild(label);
    };
    const addHint = (text) => {
      const span = document.createElement("span");
      span.className = "hint";
      span.textContent = text;
      bar.appendChild(span);
    };
    const addButton = (text, fn, primary) => {
      const btn = document.createElement("button");
      if (primary) btn.className = "primary";
      btn.textContent = text;
      btn.addEventListener("click", fn);
      bar.appendChild(btn);
      return btn;
    };

    // Angle for square / thin rectangle tips, or let them follow the stroke.
    const addTipAngle = () => {
      addSlider("Angle", "tipAngle", 0, 180);
      const follow = document.createElement("label");
      follow.innerHTML = `<input type="checkbox"${Tools.opts.followStroke ? " checked" : ""}> Follow stroke`;
      follow.querySelector("input").addEventListener("change", e => { Tools.opts.followStroke = e.target.checked; });
      bar.appendChild(follow);
    };

    // Retouch brushes use the brush engine: tip, size, flow and pen pressure.
    const addRetouchOptions = (label, key) => {
      addSelect("Tip", "tip", Brushes.TIPS);
      bar.lastChild.querySelector("select").addEventListener("change", () => {
        Tools.opts.spacing = Brushes.SPACING[Tools.opts.tip] || 10;
        UI.renderToolOptions();
      });
      addSlider("Size", "size", 1, 300);
      addSlider(label, key, 1, 100);
      addSlider("Flow", "flow", 1, 100);
      addSelect("Pen pressure", "pressure", [["size", "Size"], ["flow", "Flow"], ["both", "Size + flow"], ["off", "Off"]]);
    };

    const addBrushOptions = () => {
      addSelect("Tip", "tip", Brushes.TIPS);
      bar.lastChild.querySelector("select").addEventListener("change", () => {
        Tools.opts.spacing = Brushes.SPACING[Tools.opts.tip] || 10;
        UI.renderToolOptions();
      });
      addSlider("Size", "size", 1, 300);
      addSlider("Opacity", "opacity", 1, 100);
      addSlider("Flow", "flow", 1, 100);
      if (Tools.opts.tip === "round") addSlider("Softness", "softness", 0, 100);
      if (Brushes.ROTATE[Tools.opts.tip] === "fixed") addTipAngle();
      addSlider("Spacing", "spacing", 1, 100);
      addSelect("Pen pressure", "pressure", [["size", "Size"], ["flow", "Flow"], ["both", "Size + flow"], ["off", "Off"]]);
      if (Tools.current === "brush") {
        addSlider("Depth", "depth", 0, 100);
        addSelect("Blend", "brushBlend", [["normal", "Normal"], ["multiply", "Multiply (marker)"], ["screen", "Screen (light)"]]);
        addSlider("Color variation", "jitter", 0, 100);
      }
    };

    if (t === "brush") {
      addColor();
      addBrushOptions();
    } else if (t === "eraser") {
      addBrushOptions();
    } else if (t === "fill") {
      addColor();
      addSlider("Tolerance", "tolerance", 0, 255);
    } else if (t === "shape") {
      addColor();
      addSelect("Shape", "shape", Tools.SHAPES);
      bar.lastChild.querySelector("select").addEventListener("change", () => UI.renderToolOptions());
      if (Tools.opts.shape === "rounded") addSlider("Corners", "corner", 1, 100);
      if (Tools.opts.shape === "star") addSlider("Points", "points", 3, 24);
      if (Tools.opts.shape === "polygon") addSlider("Sides", "points", 3, 24);
      addSelect("Mode", "shapeMode", [["fill", "Fill"], ["outline", "Outline"]]);
      addSlider("Stroke", "strokeWidth", 1, 100);
      addSlider("Opacity", "opacity", 1, 100);
    } else if (t === "clone") {
      addSlider("Size", "size", 1, 300);
      addSlider("Opacity", "opacity", 1, 100);
      addHint("Alt+click sets the source point");
    } else if (t === "liquify") {
      addSelect("Mode", "liquifyMode", Liquify.MODES);
      addSlider("Size", "size", 4, 400);
      addSlider("Strength", "strength", 1, 100);
    } else if (t === "smudge") {
      addSlider("Size", "size", 1, 300);
      addSlider("Strength", "strength", 1, 100);
      const fp = document.createElement("label");
      fp.innerHTML = `<input type="checkbox"${Tools.opts.fingerPaint ? " checked" : ""}> Finger painting`;
      fp.querySelector("input").addEventListener("change", e => { Tools.opts.fingerPaint = e.target.checked; });
      bar.appendChild(fp);
      if (Tools.opts.fingerPaint) addColor();
    } else if (t === "blur") {
      addSelect("Mode", "blurMode", [["blur", "Blur"], ["sharpen", "Sharpen"]]);
      addRetouchOptions("Strength", "strength");
    } else if (t === "dodge") {
      addSelect("Mode", "dodgeMode", [["dodge", "Dodge (lighten)"], ["burn", "Burn (darken)"]]);
      addSelect("Range", "range", [["shadows", "Shadows"], ["midtones", "Midtones"], ["highlights", "Highlights"]]);
      addRetouchOptions("Exposure", "exposure");
    } else if (t === "sponge") {
      addSelect("Mode", "spongeMode", [["saturation", "Saturation"], ["vibrance", "Vibrance"], ["temperature", "Temperature"]]);
      addSelect("", "spongeDir", [["increase", "Increase"], ["decrease", "Decrease"]]);
      addRetouchOptions("Amount", "exposure");
    } else if (t === "colorReplace") {
      addColor();
      addSelect("Mode", "replaceMode", [["auto", "Auto (hue + saturation)"], ["hue", "Hue"],
        ["saturation", "Saturation"], ["brightness", "Brightness"], ["fill", "Fill"]]);
      addSlider("Size", "size", 1, 300);
      addSlider("Opacity", "opacity", 1, 100);
      const tip = document.createElement("label");
      tip.innerHTML = `<input type="checkbox"${Tools.opts.hardTip ? " checked" : ""}> Hard tip`;
      tip.querySelector("input").addEventListener("change", e => { Tools.opts.hardTip = e.target.checked; });
      bar.appendChild(tip);
    } else if (t === "transform" && Transform.active && Transform.active.mode === "distort") {
      addButton("Apply", () => Transform.apply(), true);
      addButton("Cancel", () => Transform.cancel());
      addHint(Transform.readout() + " — Enter applies, Esc cancels");
    } else if (t === "transform") {
      addButton("Apply", () => Transform.apply(), true);
      addButton("Cancel", () => Transform.cancel());
      addButton("Flip H", () => Transform.flip("h"));
      addButton("Flip V", () => Transform.flip("v"));
      addButton("Rotate 90°", () => Transform.rotateBy(Math.PI / 2));
      const lock = document.createElement("label");
      lock.innerHTML = `<input type="checkbox"${Transform.lockAspect ? " checked" : ""}> Lock aspect`;
      lock.querySelector("input").addEventListener("change", e => { Transform.lockAspect = e.target.checked; });
      bar.appendChild(lock);
      addHint(Transform.readout() + " — Shift toggles aspect lock / snaps rotation");
    } else if (t === "zoom") {
      addButton("Fit", () => Editor.fitView());
      addButton("Fill", () => Editor.fillView());
      addButton("100%", () => Editor.setZoom(1));
      addHint("Click to zoom in, Alt+click to zoom out");
    } else if (t === "crop") {
      const apply = addButton("Apply Crop", () => Tools.applyCrop(), true);
      apply.disabled = !Tools.cropRect;
      addButton("Cancel", () => Tools.cancelCrop());
      if (Tools.cropRect) addHint(`${Math.round(Tools.cropRect.w)} × ${Math.round(Tools.cropRect.h)} px — Enter to apply`);
      else addHint("Drag on the canvas to frame the crop");
    } else if (t === "text") {
      addHint("Click on the canvas to place text");
    } else if (t === "select") {
      addSelect("Shape", "selectShape", [["rect", "Rectangle"], ["ellipse", "Ellipse"]]);
      addButton("Deselect", () => Editor.deselect());
      addButton("Select All", () => Editor.selectAll());
      addHint("Drag to select — filters and fills respect the selection");
    } else if (t === "wand") {
      addSlider("Tolerance", "tolerance", 0, 255);
      const check = (text, key, title) => {
        const label = document.createElement("label");
        label.title = title;
        label.innerHTML = `<input type="checkbox"${Tools.opts[key] ? " checked" : ""}> ${text}`;
        label.querySelector("input").addEventListener("change", e => { Tools.opts[key] = e.target.checked; });
        bar.appendChild(label);
      };
      check("Contiguous", "wandContiguous", "Only pixels connected to where you click");
      check("All layers", "wandAll", "Compare colors of the whole picture, not just the active layer");
      addButton("Deselect", () => Editor.deselect());
      addButton("Invert", () => Sel.invert());
      addHint("Click a color to select it · Shift adds · Alt subtracts");
    } else if (t === "lasso") {
      addSelect("Mode", "lassoMode", [["free", "Freehand"], ["polygon", "Polygon"]]);
      bar.lastChild.querySelector("select").addEventListener("change", () => Lasso.cancel());
      addButton("Deselect", () => Editor.deselect());
      if (Lasso.pending()) {
        addButton("Close shape", () => Lasso.finish(), true);
        addHint("Click the first point or double-click to close · Backspace removes a point · Esc cancels");
      } else {
        addHint(Tools.opts.lassoMode === "polygon" ? "Click to place corners" : "Drag around the area to select");
      }
    } else if (t === "eyedropper") {
      addColor();
    } else if (t === "move") {
      addHint("Drag to move the active layer");
    } else if (t === "hand") {
      addHint("Drag to pan");
    }
  },

  // ---- layers panel ---------------------------------------------------------------

  wireLayerPanel() {
    document.getElementById("lb-add").addEventListener("click", () => Editor.addLayer());
    document.getElementById("lb-dup").addEventListener("click", () => Editor.duplicateLayer());
    document.getElementById("lb-del").addEventListener("click", () => Editor.deleteLayer());
    document.getElementById("lb-merge").addEventListener("click", () => Editor.mergeDown());
    document.getElementById("lb-up").addEventListener("click", () => Editor.moveLayer(1));
    document.getElementById("lb-down").addEventListener("click", () => Editor.moveLayer(-1));

    const blend = document.getElementById("blend-mode");
    blend.addEventListener("change", () => {
      const layer = Editor.activeLayer();
      if (!layer) return;
      History.record("Blend mode");
      layer.blend = blend.value;
      Editor.render();
    });

    const opacity = document.getElementById("layer-opacity");
    let opacityGestureRecorded = false;
    opacity.addEventListener("input", () => {
      const layer = Editor.activeLayer();
      if (!layer) return;
      if (!opacityGestureRecorded) { History.record("Layer opacity"); opacityGestureRecorded = true; }
      layer.opacity = opacity.value / 100;
      document.getElementById("layer-opacity-val").textContent = opacity.value + "%";
      Editor.render();
    });
    opacity.addEventListener("change", () => { opacityGestureRecorded = false; });
  },

  refreshLayers() {
    const list = document.getElementById("layers");
    list.innerHTML = "";
    if (!Editor.doc) return;
    const layers = Editor.doc.layers;
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const row = document.createElement("div");
      row.className = "layer-row" + (i === Editor.doc.active ? " active" : "");

      const eye = document.createElement("button");
      eye.className = "eye" + (layer.visible ? "" : " off");
      eye.textContent = "👁";
      eye.title = "Toggle visibility";
      eye.addEventListener("click", (e) => {
        e.stopPropagation();
        History.record(layer.visible ? "Hide layer" : "Show layer");
        layer.visible = !layer.visible;
        Editor.render();
        UI.refreshLayers();
      });

      const thumb = document.createElement("canvas");
      thumb.className = "layer-thumb";
      thumb.width = 44; thumb.height = 34;
      const tctx = thumb.getContext("2d");
      const scale = Math.min(44 / layer.canvas.width, 34 / layer.canvas.height);
      const tw = layer.canvas.width * scale, th = layer.canvas.height * scale;
      tctx.drawImage(layer.canvas, (44 - tw) / 2, (34 - th) / 2, tw, th);

      const name = document.createElement("span");
      name.className = "layer-name";
      name.textContent = layer.name;
      name.title = "Double-click to rename";
      name.addEventListener("dblclick", () => {
        const newName = prompt("Layer name:", layer.name);
        if (newName && newName.trim() !== layer.name) {
          History.record("Rename layer");
          layer.name = newName.trim();
          UI.refreshLayers();
        }
      });

      row.appendChild(eye);
      row.appendChild(thumb);
      row.appendChild(name);
      row.dataset.index = i;
      row.addEventListener("click", () => { if (!UI._layerDragged) Editor.setActive(i); });
      row.addEventListener("pointerdown", (e) => UI.startLayerDrag(e, row, i));
      list.appendChild(row);
    }

    const active = Editor.activeLayer();
    if (active) {
      document.getElementById("blend-mode").value = active.blend;
      const op = Math.round(active.opacity * 100);
      document.getElementById("layer-opacity").value = op;
      document.getElementById("layer-opacity-val").textContent = op + "%";
    }
  },

  // Drag a layer row up or down to reorder; a line shows where it will land.
  startLayerDrag(e, row, index) {
    if (e.button !== 0 || e.target.closest(".eye")) return;
    const list = document.getElementById("layers");
    const startY = e.clientY;
    let dragging = false, gap = -1;
    this._layerDragged = false;
    const marker = document.createElement("div");
    marker.className = "layer-drop-line";
    const rows = () => [...list.querySelectorAll(".layer-row")];

    const move = (ev) => {
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < 5) return;
        dragging = true;
        this._layerDragged = true;
        row.classList.add("dragging");
        try { row.setPointerCapture(ev.pointerId); } catch (err) { /* synthetic pointer */ }
        list.appendChild(marker);
      }
      row.style.transform = `translateY(${ev.clientY - startY}px)`;
      // gap k = the slot before the k-th other row (top to bottom), or after the last
      const all = rows().filter(r => r !== row);
      if (!all.length) return;
      gap = all.length;
      for (let k = 0; k < all.length; k++) {
        const r = all[k].getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) { gap = k; break; }
      }
      const ref = all[gap];
      const lr = list.getBoundingClientRect();
      const y = ref ? ref.getBoundingClientRect().top : all[all.length - 1].getBoundingClientRect().bottom;
      marker.style.top = (y - lr.top + list.scrollTop - 2) + "px";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      marker.remove();
      if (!dragging) return;
      row.classList.remove("dragging");
      row.style.transform = "";
      // rows run top layer first, so the gap among the other rows is the
      // moved layer's new row; turn it back into a layer index
      if (gap < 0) return;
      const n = Editor.doc.layers.length;
      Editor.reorderLayer(index, n - 1 - gap);
      setTimeout(() => { this._layerDragged = false; }, 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  },

  // ---- status bar / title ------------------------------------------------------------

  updateStatus() {
    const doc = Editor.doc;
    document.getElementById("status-doc").textContent = doc ? `${doc.width} × ${doc.height} px` : "";
    document.getElementById("zoom-level").textContent = Math.round(Editor.view.zoom * 100) + "%";
  },

  updatePos() {
    const p = Editor.pointer;
    document.getElementById("status-pos").textContent =
      p.over ? `${Math.floor(p.x)}, ${Math.floor(p.y)}` : "";
  },

  setHint(text) {
    document.getElementById("status-hint").textContent = text;
  },

  // A short message over the canvas; errors stay up longer.
  toast(text, kind, ms) {
    let box = document.getElementById("toasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "toasts";
      document.body.appendChild(box);
    }
    const el = document.createElement("div");
    el.className = "toast" + (kind === "error" ? " error" : "");
    el.textContent = text;
    el.addEventListener("click", () => el.remove());
    box.appendChild(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.remove(), ms || (kind === "error" ? 9000 : 3000));
    this.setHint(text);
  },

  updateTitle() {
    const status = { unsaved: "Unsaved changes", saving: "Saving…", saved: "Saved", failed: "Not saved" };
    const name = Editor.projectName || Editor.suggestedName || "Untitled";
    const field = document.getElementById("doc-name");
    if (field && document.activeElement !== field) field.value = name;
    document.title = name + " — Pixel";
    const parts = [];
    if (Editor.doc) parts.push(`${Editor.doc.width}×${Editor.doc.height}`);
    const st = typeof Autosave !== "undefined" ? status[Autosave.state] : "";
    if (st) parts.push(st);
    document.getElementById("doc-title").textContent = parts.join(" · ");
  },

  refreshAll() {
    this.refreshLayers();
    this.updateStatus();
    this.updateTitle();
    Editor.render();
  },

  // ---- zoom controls -------------------------------------------------------------------

  wireZoomControls() {
    document.getElementById("zoom-in").addEventListener("click", () => Editor.setZoom(Editor.view.zoom * 1.25));
    document.getElementById("zoom-out").addEventListener("click", () => Editor.setZoom(Editor.view.zoom / 1.25));
    document.getElementById("zoom-level").addEventListener("click", () => Editor.setZoom(1));
    document.getElementById("zoom-fit").addEventListener("click", () => Editor.fitView());
  },

  // ---- dialogs ---------------------------------------------------------------------------

  show(id) { document.getElementById(id).showModal(); },

  wireDialogs() {
    document.querySelectorAll("dialog .dlg-cancel").forEach(btn =>
      btn.addEventListener("click", () => btn.closest("dialog").close()));

    // Project name in the top bar: Enter or clicking away renames, Esc reverts.
    const nameField = document.getElementById("doc-name");
    nameField.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); nameField.blur(); }
      else if (e.key === "Escape") { nameField.value = Editor.projectName || Editor.suggestedName || "Untitled"; nameField.blur(); }
      e.stopPropagation();
    });
    nameField.addEventListener("focus", () => nameField.select());
    nameField.addEventListener("blur", () => UI.renameProject(nameField.value));

    // Gallery
    document.getElementById("logo").addEventListener("click", () => { Transform.apply(); UI.openGallery(); });
    document.getElementById("gallery-search").addEventListener("input", () => UI.renderGallery());
    document.getElementById("gallery-new").addEventListener("click", () => {
      document.getElementById("dlg-projects").close();
      UI.show("dlg-new");
    });
    document.getElementById("gallery-open").addEventListener("click", () => document.getElementById("file-input").click());
    document.getElementById("gallery-import").addEventListener("click", () => document.getElementById("import-input").click());
    document.getElementById("import-input").addEventListener("change", (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      if (files.length) UI.importProjects(files);
    });

    // New
    document.getElementById("new-ok").addEventListener("click", () => {
      const w = Utils.clamp(+document.getElementById("new-width").value || 1280, 1, 8000);
      const h = Utils.clamp(+document.getElementById("new-height").value || 800, 1, 8000);
      Editor.newDocument(w, h, document.getElementById("new-bg").value);
      document.getElementById("dlg-new").close();
    });
    document.getElementById("new-open-image").addEventListener("click", () => {
      document.getElementById("dlg-new").close();
      document.getElementById("file-input").click();
    });

    // Image size (aspect-linked)
    const rsW = document.getElementById("rs-width");
    const rsH = document.getElementById("rs-height");
    rsW.addEventListener("input", () => {
      if (document.getElementById("rs-aspect").checked && Editor.doc) {
        rsH.value = Math.max(1, Math.round(rsW.value * Editor.doc.height / Editor.doc.width));
      }
    });
    rsH.addEventListener("input", () => {
      if (document.getElementById("rs-aspect").checked && Editor.doc) {
        rsW.value = Math.max(1, Math.round(rsH.value * Editor.doc.width / Editor.doc.height));
      }
    });
    document.getElementById("rs-ok").addEventListener("click", () => {
      const w = Utils.clamp(+rsW.value || 1, 1, 8000);
      const h = Utils.clamp(+rsH.value || 1, 1, 8000);
      Editor.resizeImage(w, h);
      document.getElementById("dlg-resize").close();
    });

    // Canvas size
    document.getElementById("cs-ok").addEventListener("click", () => {
      const w = Utils.clamp(+document.getElementById("cs-width").value || 1, 1, 8000);
      const h = Utils.clamp(+document.getElementById("cs-height").value || 1, 1, 8000);
      Editor.resizeCanvas(w, h);
      document.getElementById("dlg-canvas").close();
    });

    // Text
    document.getElementById("text-ok").addEventListener("click", () => {
      const text = document.getElementById("text-input").value;
      if (text.trim() && this._textPoint) {
        Editor.addTextLayer(this._textPoint, {
          text,
          size: Utils.clamp(+document.getElementById("text-size").value || 48, 6, 500),
          family: document.getElementById("text-font").value,
          color: document.getElementById("text-color").value,
          bold: document.getElementById("text-bold").checked,
          italic: document.getElementById("text-italic").checked,
        });
      }
      document.getElementById("dlg-text").close();
    });

    // Export
    const fmt = document.getElementById("export-format");
    const qRow = document.getElementById("export-quality-row");
    const q = document.getElementById("export-quality");
    fmt.addEventListener("change", () => { qRow.style.display = fmt.value === "image/png" ? "none" : "flex"; });
    q.addEventListener("input", () => { document.getElementById("export-quality-val").textContent = q.value; });
    document.getElementById("export-ok").addEventListener("click", () => {
      if (!Editor.doc) return;
      const mime = fmt.value;
      const flat = Editor.flattenToCanvas();
      let out = flat;
      if (mime === "image/jpeg") {
        out = Utils.createCanvas(flat.width, flat.height);
        const ctx = out.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(flat, 0, 0);
      }
      const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[mime];
      const name = (document.getElementById("export-name").value.trim() || "image") + "." + ext;
      Utils.downloadDataURL(out.toDataURL(mime, q.value / 100), name);
      document.getElementById("dlg-export").close();
    });

    // Save project
    document.getElementById("save-ok").addEventListener("click", async () => {
      const name = document.getElementById("save-name").value.trim();
      if (!name) return;
      try {
        await Storage.save(name);
        Editor.projectName = name;
        Autosave.setState("saved");
        UI.setHint(`Saved "${name}"`);
      } catch (err) {
        UI.setHint("Save failed: " + err.message);
      }
      document.getElementById("dlg-save").close();
    });
  },

  openTextDialog(point) {
    this._textPoint = point;
    document.getElementById("text-input").value = "";
    this.show("dlg-text");
    document.getElementById("text-input").focus();
  },

  openResizeDialog() {
    if (!Editor.doc) return;
    document.getElementById("rs-width").value = Editor.doc.width;
    document.getElementById("rs-height").value = Editor.doc.height;
    this.show("dlg-resize");
  },

  openCanvasDialog() {
    if (!Editor.doc) return;
    document.getElementById("cs-width").value = Editor.doc.width;
    document.getElementById("cs-height").value = Editor.doc.height;
    this.show("dlg-canvas");
  },

  openExportDialog() {
    if (!Editor.doc) return;
    document.getElementById("export-name").value = Editor.projectName || "image";
    document.getElementById("export-quality-row").style.display =
      document.getElementById("export-format").value === "image/png" ? "none" : "flex";
    this.show("dlg-export");
  },

  // Ctrl+S: save now under the current name (autosave names new documents),
  // and keep this point as a version that can be restored later.
  saveProject() {
    if (!Editor.doc) return;
    Editor.dirty = true;
    Autosave.flush().then(async () => {
      if (Autosave.state !== "saved") return;
      await Storage.saveVersion(Editor.projectName);
      UI.toast(`Saved "${Editor.projectName}" — version kept (File › Versions)`);
    }).catch(err => UI.toast("Save failed: " + err.message, "error"));
  },

  // Rename the open project (or name and save a new document).
  async renameProject(raw) {
    const name = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 120);
    const current = Editor.projectName || Editor.suggestedName || "Untitled";
    if (!Editor.doc || !name || name === current) { UI.updateTitle(); return; }
    try {
      if ((await Storage.names()).has(name)) throw new Error(`"${name}" is already used by another project`);
      if (Editor.projectName) {
        await Autosave.flush();
        await History._persisting; // don't let a history save land under the old name
        await Storage.rename(Editor.projectName, name);
        Editor.projectName = name;
      } else {
        Editor.projectName = name;
        Editor.dirty = true;
        await Autosave.flush();
      }
      UI.toast(`Renamed to "${name}"`);
    } catch (err) {
      UI.toast("Couldn't rename: " + err.message, "error");
    }
    UI.updateTitle();
  },

  // ---- versions ------------------------------------------------------------------

  async openVersions() {
    const dlg = document.getElementById("dlg-versions");
    const list = document.getElementById("versions-list");
    if (!Editor.projectName) {
      list.innerHTML = "<p class='note'>This document hasn't been saved yet. Press Ctrl+S to keep a version.</p>";
      dlg.showModal();
      return;
    }
    document.getElementById("versions-title").textContent = `Versions of "${Editor.projectName}"`;
    list.innerHTML = "<p class='note'>Loading…</p>";
    if (!dlg.open) dlg.showModal();
    const rows = await Storage.versions(Editor.projectName);
    list.innerHTML = rows.length ? "" : "<p class='note'>No versions yet. Each Ctrl+S keeps one.</p>";
    for (const v of rows) {
      const row = document.createElement("div");
      row.className = "version-row";
      const img = document.createElement(v.thumb ? "img" : "div");
      img.className = "version-thumb";
      if (v.thumb) img.src = v.thumb;
      const text = document.createElement("div");
      text.className = "version-text";
      text.innerHTML = "<div class='vt-date'></div><div class='vt-meta'></div>";
      text.querySelector(".vt-date").textContent = Utils.formatDate(v.created);
      text.querySelector(".vt-meta").textContent = `${v.width}×${v.height} · ${v.layerCount} layer${v.layerCount === 1 ? "" : "s"}`;
      const restore = document.createElement("button");
      restore.textContent = "Restore";
      restore.addEventListener("click", async () => {
        await Storage.restoreVersion(v.id);
        dlg.close();
        UI.toast("Restored the version from " + Utils.formatDate(v.created) + " (Ctrl+Z undoes it)");
      });
      const del = document.createElement("button");
      del.className = "danger";
      del.textContent = "Delete";
      del.addEventListener("click", async () => {
        if (!confirm("Delete this version?")) return;
        await Storage.removeVersion(v.id);
        UI.openVersions();
      });
      row.append(img, text, restore, del);
      list.appendChild(row);
    }
  },

  // ---- History panel ---------------------------------------------------------------

  // Rows: the oldest kept state, then one row per action. The current state is
  // highlighted; undone actions stay listed (dimmed) until a new action.
  renderHistory() {
    const list = document.getElementById("history-list");
    if (!list) return;
    const undo = History.undoStack, redo = History.redoStack;
    const rows = [{ label: History.dropped ? `Earlier (${History.dropped} older steps not kept)` : "Start" }];
    for (const s of undo) rows.push({ label: s.label, disk: !!s.spilled });
    const current = rows.length - 1;
    for (let i = redo.length - 1; i >= 0; i--) rows.push({ label: redo[i].label, undone: true });
    list.innerHTML = "";
    rows.forEach((r, i) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "history-row" + (i === current ? " current" : "") + (r.undone ? " undone" : "");
      el.textContent = r.label;
      if (r.disk) el.title = "Kept on disk";
      el.addEventListener("click", () => History.goTo(i));
      list.appendChild(el);
    });
    const cur = list.children[current];
    if (cur) cur.scrollIntoView({ block: "nearest" });
    const info = document.getElementById("history-info");
    if (info) info.textContent = `${undo.length} step${undo.length === 1 ? "" : "s"}` + (History.diskSteps ? ` · ${History.diskSteps} on disk` : "");
  },

  // ---- gallery -------------------------------------------------------------------------

  async openGallery() {
    const dlg = document.getElementById("dlg-projects");
    const list = document.getElementById("projects-list");
    if (!dlg.open) dlg.showModal();
    list.innerHTML = "<p class='note'>Loading…</p>";
    try {
      this._gallery = await Storage.list();
    } catch (err) {
      list.textContent = "Could not read projects: " + err.message;
      return;
    }
    this.renderGallery();
  },

  renderGallery() {
    const list = document.getElementById("projects-list");
    const q = document.getElementById("gallery-search").value.trim().toLowerCase();
    const all = this._gallery || [];
    const rows = all.filter(p => !q || p.name.toLowerCase().includes(q));
    list.innerHTML = "";
    if (!all.length) {
      list.innerHTML = "<p class='note'>Nothing saved yet. Save with Ctrl+S, or drop a Pixlr backup .zip here to import it.</p>";
      return;
    }
    for (const p of rows) {
      const card = document.createElement("div");
      card.className = "gallery-card";
      card.tabIndex = 0;
      card.title = p.name;
      const thumb = document.createElement("div");
      thumb.className = "gallery-thumb";
      if (p.thumb) {
        const img = document.createElement("img");
        img.src = p.thumb;
        img.alt = "";
        thumb.appendChild(img);
      } else {
        thumb.textContent = "No preview";
      }
      const name = document.createElement("div");
      name.className = "gallery-name";
      name.textContent = p.name;
      const meta = document.createElement("div");
      meta.className = "gallery-meta";
      meta.textContent = `${p.width}×${p.height} · ${p.layerCount} layer${p.layerCount === 1 ? "" : "s"} · ${Utils.formatDate(p.updated)}`;
      const del = document.createElement("button");
      del.className = "gallery-del";
      del.title = "Delete";
      del.textContent = "×";
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete "${p.name}"? This can't be undone.`)) return;
        await Storage.remove(p.name);
        this._gallery = this._gallery.filter(r => r !== p);
        this.renderGallery();
      });
      const open = async () => {
        await Autosave.flush(); // keep the current work before switching
        if (Editor.projectName === p.name) {
          document.getElementById("dlg-projects").close();
          return;
        }
        try {
          await Storage.load(p.name);
          document.getElementById("dlg-projects").close();
        } catch (err) {
          UI.setHint("Load failed: " + err.message);
        }
      };
      card.addEventListener("click", open);
      card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
      card.append(thumb, name, meta, del);
      list.appendChild(card);
    }
    if (!rows.length) list.innerHTML = "<p class='note'>No matches.</p>";
  },

  // Import .pxz files or Pixlr backup zips, then show them in the gallery
  // (a single document opens straight away).
  async importProjects(files) {
    const label = document.querySelector("#dlg-projects .gallery-status");
    const progress = (i, n) => {
      const msg = `Importing ${i + 1} of ${n}…`;
      UI.setHint(msg);
      if (label) label.textContent = msg;
    };
    let result;
    try {
      result = await Pxz.importFiles(files, progress);
    } catch (err) {
      UI.setHint("Import failed: " + err.message);
      if (label) label.textContent = "";
      return;
    }
    const n = result.imported.length;
    let msg = n ? `Imported ${n} project${n === 1 ? "" : "s"}.` : "Nothing was imported.";
    if (result.failed.length) msg += ` ${result.failed.length} failed: ${result.failed.join(", ")}`;
    UI.setHint(msg);
    if (label) label.textContent = msg;
    if (n === 1 && files.length === 1 && files[0].name.toLowerCase().endsWith(".pxz")) {
      await Storage.load(result.imported[0]);
      document.getElementById("dlg-projects").close();
    } else {
      this.openGallery();
    }
  },

  // ---- filter window (see filterpanel.js) -------------------------------------------

  // Filters and adjustments open in a floating, non-blocking window.
  openFilterDialog(key) {
    FilterPanel.open(key);
  },
};
