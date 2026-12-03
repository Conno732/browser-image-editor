"use strict";

// Snapshot-based undo/redo with a History panel.
//
// Most steps are whole-document snapshots. Brush strokes are patches
// instead: just the pixels the stroke covered, as they were before it
// ({ patch: true, layerId, x, y, canvas, geom }). Undoing a patch swaps those
// pixels with the layer's current ones, so the same entry, now holding the
// stroke, moves to the redo stack. A full-size copy per stroke filled the
// memory budget after a few strokes on a large image, and every stroke after
// that wrote one to disk.
//
// Snapshots share layer copies: each layer's drawing context is wrapped so
// every edit bumps a revision counter, and a snapshot only copies the layers
// that changed since the last one. That keeps deep history cheap. When the
// copies held in memory pass a budget, the oldest steps are written to disk
// (IndexedDB) instead of being dropped, and undo loads them back. Each
// project's history is also saved with it (after autosaves and before
// switching documents), so it's still there when the project is reopened.
const History = {
  undoStack: [],   // states before each action, oldest first; { label, ... } or spilled stubs
  redoStack: [],   // states undone, most recent last
  maxSteps: 1000,
  memoryBudget: 600 * 1024 * 1024, // bytes of layer copies kept in memory
  diskSteps: 0,    // spilled steps still on disk
  dropped: 0,      // steps beyond maxSteps that were discarded
  session: Math.random().toString(36).slice(2),
  seq: 0,
  _cache: new Map(), // layer id -> { canvas, rev, copy } for sharing
  _queue: Promise.resolve(),
  _pending: 0,

  // ---- revisions ------------------------------------------------------------------

  DRAW_METHODS: ["clearRect", "fillRect", "strokeRect", "fillText", "strokeText",
    "fill", "stroke", "drawImage", "putImageData"],

  // Wrap a layer context once so any drawing bumps ctx.__rev.
  track(ctx) {
    if (ctx.__rev !== undefined) return;
    ctx.__rev = 0;
    for (const name of this.DRAW_METHODS) {
      const orig = ctx[name];
      ctx[name] = function () { this.__rev++; return orig.apply(this, arguments); };
    }
  },

  // A copy of the layer's pixels, reused if the layer hasn't changed.
  _copyOf(l) {
    this.track(l.ctx);
    const c = this._cache.get(l.id);
    if (c && c.canvas === l.canvas && c.rev === l.ctx.__rev) return c.copy;
    const copy = Utils.cloneCanvas(l.canvas);
    this._cache.set(l.id, { canvas: l.canvas, rev: l.ctx.__rev, copy });
    return copy;
  },

  snapshot(label) {
    const doc = Editor.doc;
    return {
      label,
      width: doc.width,
      height: doc.height,
      active: doc.active,
      selection: Editor.selection ? { ...Editor.selection } : null,
      layers: doc.layers.map(l => ({
        id: l.id, name: l.name, x: l.x, y: l.y,
        visible: l.visible, opacity: l.opacity, blend: l.blend,
        canvas: this._copyOf(l),
      })),
    };
  },

  restore(snap) {
    const layers = snap.layers.map(meta => {
      const canvas = Utils.layerClone(meta.canvas); // the stored copy stays untouched
      const ctx = canvas.getContext("2d");
      this.track(ctx);
      // the restored layer matches the stored copy, so it can be shared again
      this._cache.set(meta.id, { canvas, rev: ctx.__rev, copy: meta.canvas });
      return {
        id: meta.id, name: meta.name, x: meta.x, y: meta.y,
        visible: meta.visible, opacity: meta.opacity, blend: meta.blend,
        canvas, ctx,
      };
    });
    Editor.doc = {
      width: snap.width,
      height: snap.height,
      active: Math.min(snap.active, layers.length - 1),
      layers,
    };
    Editor.selection = snap.selection ? { ...snap.selection } : null;
    UI.refreshAll();
  },

  // ---- actions -------------------------------------------------------------------

  // Call BEFORE mutating the document.
  // viewOnly: a step that doesn't change the pixels (a selection), so
  // there's nothing new to save.
  record(label, viewOnly = false) {
    if (!Editor.doc) return;
    Transform.apply(); // any other edit bakes a pending transform first
    if (!viewOnly) {
      Editor.doc.pristine = false;
      Editor.dirty = true;
      Autosave.schedule();
    }
    this.undoStack.push(this.snapshot(label || "Edit"));
    this.redoStack.length = 0;
    this._trim();
    UI.renderHistory();
  },

  // A brush stroke is starting: do what record() does for the document,
  // without a snapshot. pushPatch() adds the step when the stroke ends.
  prepare() {
    if (!Editor.doc) return;
    Transform.apply();
    const layer = Editor.activeLayer();
    if (layer) this.track(layer.ctx); // so later checks notice the stroke
    Editor.doc.pristine = false;
    Editor.dirty = true;
    Autosave.schedule();
  },

  // Add a finished stroke as a step: r = { x, y, w, h } in layer pixels,
  // before = a copy of the whole layer from before the stroke.
  pushPatch(label, layer, r, before) {
    if (!Editor.doc) return;
    const cw = layer.canvas.width, ch = layer.canvas.height;
    const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
    const w = Math.min(cw, Math.ceil(r.x + r.w)) - x, h = Math.min(ch, Math.ceil(r.y + r.h)) - y;
    if (w <= 0 || h <= 0) return;
    const canvas = Utils.createCanvas(w, h);
    canvas.getContext("2d").drawImage(before, x, y, w, h, 0, 0, w, h);
    this.undoStack.push({
      patch: true, label, layerId: layer.id, x, y, w, h, canvas,
      geom: { x: layer.x, y: layer.y, w: cw, h: ch },
      active: Editor.doc.active,
      selection: Editor.selection ? { ...Editor.selection } : null,
    });
    this.redoStack.length = 0;
    this._trim();
    UI.renderHistory();
  },

  // Swap a patch's pixels with the layer's. Returns the entry for the other
  // stack, or null if the layer isn't the shape it was (nothing changes then).
  _swapPatch(p) {
    const doc = Editor.doc;
    const i = doc.layers.findIndex(l => l.id === p.layerId);
    const layer = doc.layers[i];
    const g = p.geom;
    if (!layer || layer.x !== g.x || layer.y !== g.y || layer.canvas.width !== g.w || layer.canvas.height !== g.h) return null;
    const now = Utils.createCanvas(p.w, p.h);
    now.getContext("2d").drawImage(layer.canvas, p.x, p.y, p.w, p.h, 0, 0, p.w, p.h);
    const ctx = layer.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(p.x, p.y, p.w, p.h);
    ctx.drawImage(p.canvas, p.x, p.y);
    ctx.restore();
    doc.active = i;
    const selection = Editor.selection ? { ...Editor.selection } : null;
    Editor.selection = p.selection ? { ...p.selection } : null;
    return { ...p, canvas: now, active: i, selection };
  },

  // Undo/redo run in order. Steps held in memory apply immediately; steps on
  // disk are loaded first. Both return a promise that settles when done.
  undo() {
    if (typeof Tools !== "undefined") Tools.finishStroke(); // a stroke in progress becomes its step first
    if (Transform.active) { Transform.cancel(); return Promise.resolve(); }
    return this._run(() => this._step(this.undoStack, this.redoStack));
  },

  redo() {
    if (typeof Tools !== "undefined") Tools.finishStroke();
    if (Transform.active) return Promise.resolve();
    return this._run(() => this._step(this.redoStack, this.undoStack));
  },

  _run(fn) {
    if (this._pending) return this._track(this._queue.then(fn));
    const r = fn();
    return r instanceof Promise ? this._track(r) : Promise.resolve();
  },

  _track(p) {
    this._pending++;
    this._queue = p.catch(err => UI.setHint("History: " + err.message)).finally(() => { this._pending--; });
    return this._queue;
  },

  _step(from, to) {
    if (!from.length || !Editor.doc) return;
    const target = from[from.length - 1];
    const applyPatch = (p) => {
      const other = this._swapPatch(p);
      if (!other) throw new Error("that step no longer fits the layer");
      from.pop();
      to.push(other);
      Editor.dirty = true;
      Autosave.schedule();
      Editor.render();
      UI.refreshAll();
      UI.renderHistory();
    };
    if (target.patch) return target.spilled ? this._load(target).then(applyPatch) : applyPatch(target);
    const apply = (snap) => {
      from.pop();
      to.push(this.snapshot(target.label));
      this.restore(snap);
      Editor.dirty = true;
      Autosave.schedule();
      UI.renderHistory();
    };
    if (!target.spilled) return apply(target);
    return this._load(target).then(apply);
  },

  // Jump to the state shown at row `index` of the History panel
  // (0 = the oldest kept state).
  // Steps in memory apply right away; ones on disk queue up in order.
  goTo(index) {
    const current = this.undoStack.length;
    let done = Promise.resolve();
    for (let i = current; i > index; i--) done = this.undo();
    for (let i = current; i < index; i++) done = this.redo();
    return done;
  },

  // Start a fresh history (a new or different document). What was saved for
  // a project stays on disk.
  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this._cache.clear();
    this.session = Math.random().toString(36).slice(2);
    this.diskSteps = 0;
    this.dropped = 0;
    if (typeof UI !== "undefined" && UI.renderHistory) UI.renderHistory();
  },

  // ---- memory budget and disk ----------------------------------------------------
  //
  // On disk (Storage.HISTORY), each stored layer copy is a PNG record
  // { key, owner, blob }; steps refer to copies by key, so a layer shared by
  // many steps is stored once. owner is "s:<session>" for copies of a
  // document that isn't saved yet (removed on the next page load) or
  // "p:<project>" once that project's history has been saved. A project's
  // step list is the record "index:<project>".

  _blobKeys: new WeakMap(), // layer copy -> { key, written } of its stored PNG

  _owner() {
    return Editor.projectName ? "p:" + Editor.projectName : "s:" + this.session;
  },

  // Bytes of distinct layer copies held by in-memory steps.
  memoryUsed() {
    const seen = new Set();
    let bytes = 0;
    for (const s of this.undoStack.concat(this.redoStack)) {
      if (s.spilled) continue;
      if (s.patch) { bytes += s.w * s.h * 4; continue; }
      for (const l of s.layers) {
        if (seen.has(l.canvas)) continue;
        seen.add(l.canvas);
        bytes += l.canvas.width * l.canvas.height * 4;
      }
    }
    return bytes;
  },

  _trim() {
    while (this.undoStack.length > this.maxSteps) {
      const old = this.undoStack.shift();
      this.dropped++;
      if (old.spilled) this.diskSteps--;
    }
    let used = this.memoryUsed();
    // keep the most recent steps in memory; spill the oldest first
    for (let i = 0; i < this.undoStack.length - 2 && used > this.memoryBudget; i++) {
      if (this.undoStack[i].spilled) continue;
      this.undoStack[i] = this._spill(this.undoStack[i]);
      used = this.memoryUsed();
    }
  },

  // Store a layer copy as PNG (once) and return { key, written }.
  _write(canvas, owner) {
    let entry = this._blobKeys.get(canvas);
    if (entry) return entry;
    const key = owner + ":" + this.session + ":" + (this.seq++);
    entry = {
      key,
      written: (async () => {
        const blob = await Utils.encodePNG(canvas);
        await Storage.open();
        const tx = Storage._db.transaction(Storage.HISTORY, "readwrite");
        tx.objectStore(Storage.HISTORY).put({ key, owner, blob });
        await Storage._done(tx);
      })(),
    };
    entry.written.catch(() => {});
    this._blobKeys.set(canvas, entry);
    return entry;
  },

  // A step as stored: its layers point at stored copies instead of canvases.
  _stubOf(snap, owner) {
    if (snap.spilled) return snap;
    if (snap.patch) {
      const e = this._write(snap.canvas, owner);
      const { canvas, ...meta } = snap;
      return { ...meta, spilled: true, blob: e.key, written: e.written };
    }
    const entries = snap.layers.map(l => this._write(l.canvas, owner));
    return {
      spilled: true, label: snap.label,
      width: snap.width, height: snap.height, active: snap.active, selection: snap.selection,
      layers: snap.layers.map(({ canvas, ...meta }, i) => ({ ...meta, blob: entries[i].key })),
      written: Promise.all(entries.map(e => e.written)),
    };
  },

  // Replace an in-memory step with its stored form.
  _spill(snap) {
    this.diskSteps++;
    return this._stubOf(snap, this._owner());
  },

  async _load(stub) {
    await stub.written;
    await Storage.open();
    const store = Storage._db.transaction(Storage.HISTORY, "readonly").objectStore(Storage.HISTORY);
    if (stub.patch) {
      const rec = await Storage._req(store.get(stub.blob));
      if (!rec) throw new Error("that step is no longer on disk");
      const bmp = await createImageBitmap(rec.blob);
      const canvas = Utils.createCanvas(bmp.width, bmp.height);
      canvas.getContext("2d").drawImage(bmp, 0, 0);
      this._blobKeys.set(canvas, { key: stub.blob, written: Promise.resolve() });
      this.diskSteps--;
      const { spilled, written, blob, ...rest } = stub;
      return { ...rest, canvas };
    }
    const recs = await Promise.all(stub.layers.map(l => Storage._req(store.get(l.blob))));
    const layers = [];
    for (let i = 0; i < stub.layers.length; i++) {
      if (!recs[i]) throw new Error("that step is no longer on disk");
      const bmp = await createImageBitmap(recs[i].blob);
      const canvas = Utils.createCanvas(bmp.width, bmp.height);
      canvas.getContext("2d").drawImage(bmp, 0, 0);
      this._blobKeys.set(canvas, { key: stub.layers[i].blob, written: Promise.resolve() });
      const { blob, ...meta } = stub.layers[i];
      layers.push({ ...meta, canvas });
    }
    this.diskSteps--;
    const { spilled, written, ...rest } = stub;
    return { ...rest, layers };
  },

  // ---- per-project history -----------------------------------------------------------

  // Save the open document's history under its project, so it's there the
  // next time the project is opened. Writes only layer copies not stored yet,
  // then removes stored copies the project no longer uses.
  persist() {
    const name = Editor.projectName;
    if (!name || !Editor.doc) return Promise.resolve();
    const owner = "p:" + name;
    const undo = this.undoStack.map(s => this._stubOf(s, owner));
    const redo = this.redoStack.map(s => this._stubOf(s, owner));
    const dropped = this.dropped;
    const unnamed = "s:" + this.session;
    const job = async () => {
      await Promise.all(undo.concat(redo).map(s => s.written));
      // very detailed wand selections aren't worth their size in every stored step
      const sel = (s) => s.selection && s.selection.rects && s.selection.rects.length + s.selection.edges.length > 80000 ? null : s.selection;
      const strip = (s) => {
        if (s.patch) { const { spilled, written, ...rest } = s; return { ...rest, selection: sel(s) }; }
        return { label: s.label, width: s.width, height: s.height, active: s.active, selection: sel(s), layers: s.layers };
      };
      const used = new Set();
      for (const s of undo.concat(redo)) {
        if (s.patch) used.add(s.blob);
        else for (const l of s.layers) used.add(l.blob);
      }
      await Storage.open();
      const tx = Storage._db.transaction(Storage.HISTORY, "readwrite");
      const store = tx.objectStore(Storage.HISTORY);
      store.put({ key: "index:" + name, owner: "index", undo: undo.map(strip), redo: redo.map(strip), dropped });
      // Only this project's records are visited (by the owner index).
      const byOwner = store.index("owner");
      byOwner.openKeyCursor(IDBKeyRange.only(owner)).onsuccess = (e) => {
        const cur = e.target.result;
        if (!cur) return;
        if (!used.has(cur.primaryKey)) store.delete(cur.primaryKey); // no step uses it any more
        cur.continue();
      };
      // copies made before the project had a name become the project's
      byOwner.openCursor(IDBKeyRange.only(unnamed)).onsuccess = (e) => {
        const cur = e.target.result;
        if (!cur) return;
        if (used.has(cur.primaryKey)) cur.update({ ...cur.value, owner });
        cur.continue();
      };
      await Storage._done(tx);
    };
    this._persisting = (this._persisting || Promise.resolve()).then(job, job);
    this._persisting.catch(err => UI.setHint("Couldn't save history: " + err.message));
    return this._persisting;
  },

  // Load a project's saved history (steps stay on disk until undone into).
  async loadFor(name) {
    this.clear();
    await Storage.open();
    const idx = await Storage._req(Storage._db.transaction(Storage.HISTORY, "readonly")
      .objectStore(Storage.HISTORY).get("index:" + name));
    if (idx) {
      const stub = (s) => ({ ...s, spilled: true, written: Promise.resolve() });
      this.undoStack = idx.undo.map(stub);
      this.redoStack = idx.redo.map(stub);
      this.dropped = idx.dropped || 0;
      this.diskSteps = this.undoStack.length + this.redoStack.length;
    }
    UI.renderHistory();
  },

  // Remove a project's saved history.
  async forget(name) {
    await Storage.open();
    const tx = Storage._db.transaction(Storage.HISTORY, "readwrite");
    tx.objectStore(Storage.HISTORY).delete("index:" + name);
    this._dropOwners(tx, IDBKeyRange.only("p:" + name));
    return Storage._done(tx);
  },

  // On page load: copies of documents that never got saved are no use now.
  async dropUnsaved() {
    await Storage.open();
    const tx = Storage._db.transaction(Storage.HISTORY, "readwrite");
    this._dropOwners(tx, IDBKeyRange.bound("s:", "s:\uffff"));
    return Storage._done(tx);
  },

  // Delete the stored copies whose owner is in the range, without reading them.
  _dropOwners(tx, range) {
    const store = tx.objectStore(Storage.HISTORY);
    store.index("owner").openKeyCursor(range).onsuccess = (e) => {
      const cur = e.target.result;
      if (!cur) return;
      store.delete(cur.primaryKey);
      cur.continue();
    };
  },
};
