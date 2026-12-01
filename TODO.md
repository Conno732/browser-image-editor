# To do

Features are compared against Pixlr Editor (not Express). Most important first.

## Next up
- [x] History panel: list of actions, click to jump back
- [x] Longer undo: shared layer copies, steps past the memory budget spill to disk;
      Ctrl+S versions you can restore (File > Versions)
- [ ] Heal (H): spot / soft / object
- [ ] Spectrum brush color: pick several colors on a band; the stroke fades
      between them as you paint, driven by distance travelled and/or brush
      speed (the band sets how quickly each axis moves through the colors)
- [ ] Graphical Curves editor (the current Curves dialog uses sliders)

## Hosting
- [x] Cloudflare deploy config: static files only (wrangler.jsonc; .assetsignore
      keeps the server, tests and notes local). Deploy with `npx wrangler deploy`.
      Projects stay in browser storage, which is tied to each site address, so
      projects saved on pixel.localhost won't appear there. A downloadable project
      file would fix that. Dragging in from VS Code and from sites that block
      image downloads need the local server, so the hosted copy explains that.

## UI
- [ ] Match Pixlr Editor's layout and workflow (panel placement, tool options bar,
      layer panel controls, Navigator panel). Own name and artwork.
      Needs a reference screenshot of Pixlr Editor.

## Layers
- [x] Free transform (Ctrl+R): move, scale, rotate handles on a layer or selection
- [x] Drag to reorder in the Layers panel
- [x] Free distort (Ctrl+K): perspective corners
- [ ] Layer masks: add, apply, remove, invert, mask to/from selection
- [ ] Editable text layers, with alignment
- [ ] Editable shape layers; bezier path (presets done: rounded rect, triangles, polygon, star, heart, arrow, bubble)
- [ ] Groups, lock, link

## Selection
- [x] Ellipse marquee (M, Shape option); lasso (L): freehand and polygon
- [x] Magic wand (W): tolerance, contiguous, all layers
- [ ] Magnetic lasso
- [x] Add (Shift) and subtract (Alt) with marquee, lasso and wand; Invert Selection (Edit menu)
- [ ] Invert selection (Ctrl+I in Pixlr), save/restore selection, select layer pixels

## Tools
- [x] Brush tips and textures, flow, pen pressure
- [x] Brush depth (lit edge + cast shadow per stroke), multiply/screen blend, color variation
- [x] Sharpen mode on the D brush; dodge/burn ranges; sponge saturation/vibrance/temperature
- [x] Smudge finger painting; color palette with X to cycle
- [x] Liquify (Q): push, grow, shrink, swirl, restore
- [ ] Gradient (G), Cutout (K), Frame (N), Pen (P)
- [ ] Focus/Bokeh (J), Disperse (Y)
- [ ] Brush mirror, scatter; non-contiguous fill
- [ ] Clone: aligned option, sample all layers
- [ ] Crop straighten, fixed ratios, size presets
- [ ] Color harmonies in the picker

## Adjustments
- [x] Curves, Color balance, Highlights/Shadows, Mimic HDR, Auto pop, Auto B&W,
      Monochrome, Threshold Alpha, Desaturate
- [ ] Color lookup (LUT presets)

## Filters
- [x] Radial/Zoom blur, Smooth, Clarity, Grain, Remove noise
- [x] Glitch: Fringe, RGB Split, Scanlines, Interference, Slice
- [x] Wave, Reflect, Fish Eye, Kaleidoscope, Polar Coordinates
- [x] Bloom, Glamour, Dehaze, Mosaic, Halftone
- [ ] Layer styles: drop shadow, inner/outer glow, outline, bevel

## Files
- [x] Gallery, autosave (Pixlr .pxz / backup import removed: the hosted site shouldn't lean on Pixlr)
- [ ] Downloadable project file and zip backup
- [ ] Open image from URL / add URL as layer
- [ ] Element library (Ctrl+B); Close (Ctrl+Q)

## AI (optional, in-browser only)
- [ ] Select subject / background removal, upscale, denoise
