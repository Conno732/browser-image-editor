# To do

Features are compared against Pixlr Editor (not Express). Most important first.

## Hosting
- [ ] Deploy to Cloudflare Pages (static files, no build step). Projects stay in
      browser storage, which is tied to each site address, so projects saved on
      pixel.localhost won't appear there. A downloadable project file would fix that.

## UI
- [ ] Match Pixlr Editor's layout and workflow (panel placement, tool options bar,
      layer panel controls, Navigator and History panels). Own name and artwork.
      Needs a reference screenshot of Pixlr Editor.

## Layers
- [x] Free transform (Ctrl+R): move, scale, rotate handles on a layer or selection
- [ ] Free distort (Ctrl+K): perspective corners
- [ ] Layer masks: add, apply, remove, invert, mask to/from selection
- [ ] Editable text layers, with alignment
- [ ] Editable shape layers; bezier path (presets done: rounded rect, triangles, polygon, star, heart, arrow, bubble)
- [ ] Groups, lock, link

## Selection
- [ ] Ellipse marquee; lasso (freehand, polygon, magnetic); magic wand (W)
- [ ] Add / subtract / new modes
- [ ] Invert selection (Ctrl+I in Pixlr), save/restore selection, select layer pixels

## Tools
- [ ] Gradient (G), Heal (H), Liquify (Q), Cutout (K), Frame (N), Pen (P)
- [ ] Focus/Bokeh (J), Disperse (Y)
- [ ] Sharpen mode on the D brush; Sponge saturate/vibrance modes
- [ ] Brush mirror, scatter, pen pressure; non-contiguous fill
- [ ] Crop straighten, fixed ratios, size presets
- [ ] Secondary color, color harmonies in the picker

## Adjustments
- [ ] Curves (Ctrl+M), Color balance, Color lookup, Highlights/Shadows, Mimic HDR,
      Auto pop, Auto B&W, Monochrome, Threshold Alpha

## Filters
- [ ] Radial/Zoom blur, Smooth, Clarity, Grain, Remove noise
- [ ] Glitch: Fringe, RGB Split, Scanlines, Interference, Slice
- [ ] Wave, Reflect, Fish Eye, Kaleidoscope, Polar Coordinates
- [ ] Bloom, Glamour, Dehaze, Mosaic, Halftone
- [ ] Layer styles: drop shadow, inner/outer glow, outline, bevel

## Files
- [ ] Downloadable project file and zip backup
- [ ] Open image from URL / add URL as layer
- [ ] Element library (Ctrl+B); Close (Ctrl+Q)

## AI (optional, in-browser only)
- [ ] Select subject / background removal, upscale, denoise
