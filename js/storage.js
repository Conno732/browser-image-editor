"use strict";

// Local persistence via IndexedDB. Nothing ever leaves the browser.
//   projects: full records, layer bitmaps as PNG blobs (data URLs in older
//             saves and imports), keyed by name
//   meta:     name, size, layer count, date and a small thumbnail per project,
//             so the gallery can list everything without loading the layers
//   versions: full records saved with Ctrl+S, so a project can go back to them
//   history:  undo steps moved out of memory (cleared on every page load)
const Storage = {
  DB_NAME: "pixel-editor",
  STORE: "projects",
  META: "meta",
  VERSIONS: "versions",
  HISTORY: "history",
  THUMB: 320,
  _db: null,

  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.DB_NAME, 4);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.STORE)) db.createObjectStore(this.STORE, { keyPath: "name" });
        if (e.oldVersion < 2) {
          // Index projects saved before the gallery existed; their thumbnails
          // are drawn the first time the gallery shows them.
          const meta = db.createObjectStore(this.META, { keyPath: "name" });
          req.transaction.objectStore(this.STORE).openCursor().onsuccess = (ev) => {
            const cur = ev.target.result;
            if (!cur) return;
            meta.put(this._metaOf(cur.value, null));
            cur.continue();
          };
        }
        if (e.oldVersion < 3) {
          const v = db.createObjectStore(this.VERSIONS, { keyPath: "id", autoIncrement: true });
          v.createIndex("project", "project");
          db.createObjectStore(this.HISTORY, { keyPath: "key" });
        }
        // find one project's stored undo steps without reading everyone's
        if (e.oldVersion < 4) req.transaction.objectStore(this.HISTORY).createIndex("owner", "owner");
      };
      req.onsuccess = () => {
        this._db = req.result;
        // a newer copy of the app (another tab) needs to upgrade the database
        this._db.onversionchange = () => { this._db.close(); this._db = null; };
        resolve(this._db);
      };
      req.onblocked = () => UI.toast("Close other Pixel tabs (or reload them) so this one can finish loading.", "error");
      req.onerror = () => reject(req.error);
    });
  },

  _metaOf(record, thumb) {
    return {
      name: record.name, width: record.width, height: record.height,
      layerCount: record.layers.length, updated: record.updated, thumb,
    };
  },

  _req(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },

  _done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  },

  // Write a full record and its gallery entry together.
  async putRecord(record, thumb) {
    await this.open();
    const tx = this._db.transaction([this.STORE, this.META], "readwrite");
    tx.objectStore(this.STORE).put(record);
    tx.objectStore(this.META).put(this._metaOf(record, thumb));
    return this._done(tx);
  },

  thumbnailOf(canvas) {
    const k = Math.min(1, this.THUMB / Math.max(canvas.width, canvas.height));
    const t = Utils.createCanvas(Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k)));
    const ctx = t.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, t.width, t.height);
    return t.toDataURL("image/webp", 0.82);
  },

  // A layer's pixels as a PNG blob (a promise). Encoding runs off the main
  // thread, and the result is kept until the layer's pixels change, so
  // moving, hiding or reordering layers doesn't encode anything again.
  _encoded: new WeakMap(),
  encodeLayer(l) {
    History.track(l.ctx);
    const hit = this._encoded.get(l.canvas);
    if (hit && hit.rev === l.ctx.__rev) return hit.blob;
    const blob = Utils.encodePNG(l.canvas); // pixels copied now, compressed in a worker
    this._encoded.set(l.canvas, { rev: l.ctx.__rev, blob });
    blob.catch(() => this._encoded.delete(l.canvas));
    return blob;
  },

  async save(name) {
    if (!Editor.doc) return;
    const doc = Editor.doc;
    const blobs = doc.layers.map(l => this.encodeLayer(l));
    const record = {
      name,
      width: doc.width,
      height: doc.height,
      active: doc.active,
      updated: Date.now(),
      layers: doc.layers.map(l => ({
        id: l.id, // brush undo steps find their layer by id
        name: l.name,
        x: l.x, y: l.y,
        visible: l.visible,
        opacity: l.opacity,
        blend: l.blend,
      })),
    };
    const thumb = this.thumbnailOf(Editor.flattenToCanvas());
    // The record is captured above; edits made while it's being written
    // set dirty again, so clear it now rather than after the write.
    Editor.dirty = false;
    try {
      const data = await Promise.all(blobs);
      record.layers.forEach((l, i) => { l.data = data[i]; });
      await this.putRecord(record, thumb);
    } catch (err) {
      Editor.dirty = true;
      throw err;
    }
  },

  // Gallery entries, newest first. Entries without a thumbnail get one drawn
  // from their layers and stored.
  async list() {
    await this.open();
    const rows = await this._req(this._db.transaction(this.META, "readonly").objectStore(this.META).getAll());
    for (const row of rows) {
      if (row.thumb) continue;
      try {
        const record = await this._get(row.name);
        if (!record) continue;
        row.thumb = this.thumbnailOf(await this._composite(record));
        const tx = this._db.transaction(this.META, "readwrite");
        tx.objectStore(this.META).put(row);
        await this._done(tx);
      } catch (err) {
        // leave it without a preview
      }
    }
    rows.sort((a, b) => b.updated - a.updated);
    return rows;
  },

  // name, or "name (2)", "name (3)"... if it's taken.
  uniqueName(name, taken) {
    if (!taken.has(name)) return name;
    for (let i = 2; ; i++) {
      const n = `${name} (${i})`;
      if (!taken.has(n)) return n;
    }
  },

  async names() {
    await this.open();
    return new Set(await this._req(this._db.transaction(this.META, "readonly").objectStore(this.META).getAllKeys()));
  },

  _get(name) {
    return this._req(this._db.transaction(this.STORE, "readonly").objectStore(this.STORE).get(name));
  },

  async _loadLayers(record) {
    const layers = [];
    for (const meta of record.layers) {
      // layers are stored as PNG blobs (older saves and imports: data URLs)
      const stored = meta.data instanceof Blob;
      const img = stored ? await createImageBitmap(meta.data) : await Utils.loadImageFromDataURL(meta.data);
      const canvas = Utils.layerCanvas(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      if (stored) { // unchanged layers won't need encoding again on the next save
        History.track(ctx);
        this._encoded.set(canvas, { rev: ctx.__rev, blob: Promise.resolve(meta.data) });
      }
      layers.push({
        id: meta.id || Utils.uid(), // older saves have no ids
        name: meta.name,
        canvas,
        ctx,
        x: meta.x, y: meta.y,
        visible: meta.visible,
        opacity: meta.opacity,
        blend: meta.blend,
      });
    }
    return layers;
  },

  async _composite(record) {
    const c = Utils.createCanvas(record.width, record.height);
    const ctx = c.getContext("2d");
    for (const l of await this._loadLayers(record)) {
      if (!l.visible) continue;
      ctx.globalAlpha = l.opacity;
      ctx.globalCompositeOperation = l.blend;
      ctx.drawImage(l.canvas, l.x, l.y);
    }
    return c;
  },

  async load(name) {
    await this.open();
    const record = await this._get(name);
    if (!record) throw new Error("Project not found: " + name);
    const layers = await this._loadLayers(record);
    // keep the outgoing project's history (captured now, written in the
    // background; only wait for it when reopening that same project)
    const leaving = History.persist();
    if (name === Editor.projectName) await leaving;
    Editor.doc = {
      width: record.width,
      height: record.height,
      active: Math.min(record.active, layers.length - 1),
      layers,
    };
    Editor.selection = null;
    Editor.projectName = name;
    Editor.dirty = false;
    Autosave.state = "saved";
    await History.loadFor(name);
    Editor.fitView();
    UI.refreshAll();
  },

  async remove(name) {
    await this.open();
    await History.forget(name);
    const tx = this._db.transaction([this.STORE, this.META, this.VERSIONS], "readwrite");
    tx.objectStore(this.STORE).delete(name);
    tx.objectStore(this.META).delete(name);
    const versions = tx.objectStore(this.VERSIONS).index("project");
    versions.openCursor(IDBKeyRange.only(name)).onsuccess = (e) => {
      const cur = e.target.result;
      if (cur) { cur.delete(); cur.continue(); }
    };
    return this._done(tx);
  },

  // Rename a project, carrying its versions and saved undo history along.
  async rename(from, to) {
    await this.open();
    if (from === to) return;
    if ((await this.names()).has(to)) throw new Error(`"${to}" already exists`);
    const record = await this._get(from);
    if (!record) throw new Error("project not found: " + from);
    const meta = await this._req(this._db.transaction(this.META, "readonly").objectStore(this.META).get(from));
    const tx = this._db.transaction([this.STORE, this.META, this.VERSIONS, this.HISTORY], "readwrite");
    tx.objectStore(this.STORE).put({ ...record, name: to });
    tx.objectStore(this.STORE).delete(from);
    if (meta) tx.objectStore(this.META).put({ ...meta, name: to });
    tx.objectStore(this.META).delete(from);
    tx.objectStore(this.VERSIONS).index("project").openCursor(IDBKeyRange.only(from)).onsuccess = (e) => {
      const cur = e.target.result;
      if (cur) { cur.update({ ...cur.value, project: to }); cur.continue(); }
    };
    const hist = tx.objectStore(this.HISTORY);
    hist.get("index:" + from).onsuccess = (e) => {
      const idx = e.target.result;
      if (!idx) return;
      hist.put({ ...idx, key: "index:" + to });
      hist.delete("index:" + from);
    };
    hist.openCursor().onsuccess = (e) => {
      const cur = e.target.result;
      if (!cur) return;
      if (cur.value.owner === "p:" + from) cur.update({ ...cur.value, owner: "p:" + to });
      cur.continue();
    };
    return this._done(tx);
  },

  // ---- versions (Ctrl+S checkpoints) ----------------------------------------------

  // Store the project as it is saved now as a version of it.
  async saveVersion(name) {
    await this.open();
    const record = await this._get(name);
    const meta = await this._req(this._db.transaction(this.META, "readonly").objectStore(this.META).get(name));
    if (!record) return;
    const tx = this._db.transaction(this.VERSIONS, "readwrite");
    tx.objectStore(this.VERSIONS).add({ project: name, created: Date.now(), thumb: meta ? meta.thumb : null, record });
    return this._done(tx);
  },

  // Versions of a project, newest first (without their layer data).
  async versions(name) {
    await this.open();
    const rows = [];
    await new Promise((resolve, reject) => {
      const req = this._db.transaction(this.VERSIONS, "readonly").objectStore(this.VERSIONS)
        .index("project").openCursor(IDBKeyRange.only(name));
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return resolve();
        const { id, created, thumb, record } = cur.value;
        rows.push({ id, created, thumb, width: record.width, height: record.height, layerCount: record.layers.length });
        cur.continue();
      };
      req.onerror = () => reject(req.error);
    });
    return rows.sort((a, b) => b.created - a.created);
  },

  // Put a version's layers into the open document, as one undoable step.
  async restoreVersion(id) {
    await this.open();
    const v = await this._req(this._db.transaction(this.VERSIONS, "readonly").objectStore(this.VERSIONS).get(id));
    if (!v) throw new Error("version not found");
    const layers = await this._loadLayers(v.record);
    History.record("Restore version");
    Editor.doc.width = v.record.width;
    Editor.doc.height = v.record.height;
    Editor.doc.layers = layers;
    Editor.doc.active = Math.min(v.record.active, layers.length - 1);
    Editor.selection = null;
    Editor.fitView();
    UI.refreshAll();
  },

  async removeVersion(id) {
    await this.open();
    const tx = this._db.transaction(this.VERSIONS, "readwrite");
    tx.objectStore(this.VERSIONS).delete(id);
    return this._done(tx);
  },
};

// Saves the open document shortly after each edit, so every piece of work
// shows up in the gallery. New documents are named "Untitled" (or after the
// image they were opened from) the first time they're saved.
const Autosave = {
  DELAY: 1500,
  enabled: true,
  timer: 0,
  saving: null,   // promise of the save in progress
  state: "",      // "" | "unsaved" | "saving" | "saved" | "failed"

  schedule() {
    if (!Editor.doc || !this.enabled) return;
    this.setState("unsaved");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), this.DELAY);
  },

  // Wait while the user is mid-gesture, mid-transform or previewing a filter.
  busy() {
    return Editor.pointerDown || Transform.active;
  },

  run() {
    if (this.busy()) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.run(), 500);
      return;
    }
    this.flush();
  },

  // Save now if there are unsaved edits. Resolves when the document is saved.
  async flush() {
    clearTimeout(this.timer);
    if (this.saving) await this.saving;
    if (!Editor.doc || !Editor.dirty) return;
    this.saving = (async () => {
      this.setState("saving");
      try {
        if (!Editor.projectName) {
          Editor.projectName = Storage.uniqueName(Editor.suggestedName || "Untitled", await Storage.names());
        }
        await Storage.save(Editor.projectName);
        this.setState(Editor.dirty ? "unsaved" : "saved");
        History.persist();
      } catch (err) {
        this.setState("failed");
        UI.setHint("Autosave failed: " + err.message);
      }
    })();
    try { await this.saving; } finally { this.saving = null; }
    if (Editor.dirty) this.schedule(); // edits arrived during the save
  },

  setState(state) {
    this.state = state;
    UI.updateTitle();
  },
};
