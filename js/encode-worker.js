"use strict";

// PNG compression off the main thread (see Utils.encodePNG). Receives a
// copy of a canvas as an ImageBitmap and sends back the encoded blob.
self.onmessage = async (e) => {
  const { id, bitmap } = e.data;
  try {
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    c.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    self.postMessage({ id, blob: await c.convertToBlob({ type: "image/png" }) });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
