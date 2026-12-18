# Cutout

A gSender plugin that cuts a rectangle or a circle — inside or outside the line, as an
opening or a part — with an adjustable corner radius (rectangles) and holding tabs. GRBL-safe output
(`G0`/`G1`, plus `G2`/`G3` for rounded corners).

- **Shape** – *Rectangle* or *Circle*. A circle takes a diameter; zero is measured on its
  bounding square (centre or any corner).
- **Size and corner radius** – width, height, one radius for all four corners
  (`0` = sharp).
- **Inside or outside** – the bit runs on the inside or outside of the line, so
  the finished rectangle is exactly the size you typed. A round bit can't cut
  sharp *inside* corners; the plugin warns and uses the tool radius instead.
- **Circles and corners: Arcs (G2/G3) or Lines (G1)** – under *More options*, Arcs by default. Rounded corners are
  written as `G2`/`G3` arcs (helical while the bit ramps down); straight sides and
  tabs stay `G1`. Switch it off for short `G1` chords instead, same path to within
  about 0.01 mm.
- **No plunge** – the bit ramps down along the outline, one stepdown per lap,
  then runs one flat lap at full depth.
- **Tabs** – 1–4 per straight side (on a circle: 1–8 tabs spread evenly around it), with length and height. Choose **trapezoid**
- **Tabs where you click** – switch *Where* to **Where I click** for a top view of the path: click it to add a tab, drag a tab to slide it along, hold it (or right-click) to remove it. **Auto-place tabs** starts from the even layout; **Clear all** starts over.
  (default: sloped sides at up to 45°, so the bit climbs over them, easier on the
  cutter; length is measured at the base) or **rectangular** (vertical sides). Sides too short for
  them are skipped, with a warning.
- **Zero** – tap the centre or any corner of the little diagram; the G-code is shifted so X0 Y0 sits there. Z0 is the stock top.
- **Climb or conventional** direction, same Slow / Medium / High speed presets as the other plugins.

```bash
npm install                                     # at the repo root
npm run dev --workspace plugins/cutout     # standalone, mocked gSender
npm test --workspace plugins/cutout
npm run build --workspace plugins/cutout   # → plugins/cutout/ui
```

## Picture shape

Pick **Picture** as the shape to cut out the outline of a shape in an image. Upload the picture (colour works: it is turned to black and white), move the **threshold** until the black-and-white preview shows the shape in black, and switch on **Invert** if the shape is the light part. Set the picture's real size by width or height.

**SVG files** are read as vectors, not pixels: the cut follows the drawing's exact curves and straight lines, with none of the stair steps a low-resolution picture gives. Every filled area counts (by its colour, through the same threshold and invert); strokes and text are left out, so convert text and lines to filled paths in your drawing program first. An SVG drawn to a real size (width in mm, cm or in) starts at that size.

The bit runs one bit radius outside the shape (**Outside the line**, the shape is kept) or inside it (**Inside the line**, the shape is removed). Only the outer outlines are cut, so holes inside the shape stay and it comes out in one piece; separate shapes are cut one after another, each with its own tabs (**Tabs per outline**, spread evenly, or placed by hand). The traced outline is evened out before it is cut, so the pixel steps of the picture don't make the machine zigzag.

X0 Y0 is a corner or the centre of the **whole picture**. Use the same picture, size and zero as in the Height Map plugin, and the cut lines up with the carving, so you can cut it free.
