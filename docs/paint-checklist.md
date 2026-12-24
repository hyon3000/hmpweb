# Paint checklist (245 features of Windows Paint, Photoshop and GIMP)

The list every Paint task refers to by number. Only the coordinator and the Paint core owner edit this file; feature
agents report the numbers they finished. Made from the feature research of 2026-12-25; programs: P = Windows 11 Paint
(P? = not verified on Windows 11), PS = Photoshop, G = GIMP. Tiers: T1 core, T2 common, T3 advanced or rare.

Status on 2026-12-25 (branch task-paint, after Phase 2 step 0): ✓ done 183, ½ partly done 15, ✗ not done 47.

Group: the proposed parallel group for what is still open (A retouch and brushes, B transform and view, C non-destructive
editing, D selection, paths, text and shapes, E colour and files, F app, G AI models); see the split in the coordinator's
task briefs. How to build a feature: docs/paint-extensions.md.

## A1. Document and layers (1–26: ✓ 22, ½ 0, ✗ 4)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 1 | New document (size, background colour) | P, PS, G | T1 | ✓ |  |  |
| 2 | Open image file | P, PS, G | T1 | ✓ |  |  |
| 3 | Save / Save As | P, PS, G | T1 | ✓ |  |  |
| 4 | Several documents open at once | P, PS, G | T1 | ✗ | F |  |
| 5 | Canvas size in pixels | P, PS, G | T1 | ✓ |  |  |
| 6 | Transparent background | P?, PS, G | T1 | ✓ |  |  |
| 7 | Physical size (cm / in) and resolution (DPI) | PS, G | T2 | ✓ |  |  |
| 8 | Add layer | P?, PS, G | T1 | ✓ |  |  |
| 9 | Delete layer | P?, PS, G | T1 | ✓ |  |  |
| 10 | Duplicate layer | PS, G | T1 | ✓ |  |  |
| 11 | Layer order (raise / lower, z-order) | P?, PS, G | T1 | ✓ |  |  |
| 12 | Layer visibility toggle | P?, PS, G | T1 | ✓ |  |  |
| 13 | Layer opacity | P?, PS, G | T1 | ✓ |  |  |
| 14 | Layer blend modes (multiply, screen, overlay, ...) | PS, G | T2 | ✓ |  |  |
| 15 | Merge down / merge visible layers | P?, PS, G | T1 | ✓ |  |  |
| 16 | Flatten image | PS, G | T2 | ✓ |  |  |
| 17 | Lock layer (pixels / position) | PS, G | T2 | ✓ |  |  |
| 18 | Layer groups / folders | PS, G | T2 | ✓ |  |  |
| 19 | Layer mask (paint black / white on a mask) | PS, G | T2 | ✓ |  |  |
| 20 | Alpha channel and channel view (R, G, B, A) | PS, G | T2 | ✓ |  |  |
| 21 | Adjustment layer (non-destructive colour change) | PS, G | T2 | ✗ | C |  |
| 22 | Re-editable (live) filter on a layer | PS, G | T3 | ✗ | C |  |
| 23 | Layer style (drop shadow, stroke, glow, bevel) | PS | T3 | ✓ |  |  |
| 24 | Smart object (re-editable embedded content) | PS | T3 | ✗ | C |  |
| 25 | Paste as new layer / import an image file as a layer | P?, PS, G | T1 | ✓ |  |  |
| 26 | Clipping mask | PS | T3 | ✓ |  |  |

## A2. Selection (27–46: ✓ 17, ½ 1, ✗ 2)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 27 | Rectangle select | P, PS, G | T1 | ✓ |  |  |
| 28 | Freeform (lasso) select | P, PS, G | T1 | ✓ |  |  |
| 29 | Ellipse select | PS, G | T1 | ✓ |  |  |
| 30 | Select all / deselect | P, PS, G | T1 | ✓ |  |  |
| 31 | Invert selection | PS, G | T1 | ✓ |  |  |
| 32 | Transparent selection (paste without the background) | P | T2 | ✓ |  |  |
| 33 | Move selected pixels | P, PS, G | T1 | ✓ |  |  |
| 34 | Erase selection | P, PS, G | T1 | ✓ |  |  |
| 35 | Magic wand / colour select (contiguous) | PS, G | T1 | ✓ |  |  |
| 36 | Global colour select with tolerance | PS, G | T2 | ✓ |  |  |
| 37 | Polygonal lasso | PS, G | T2 | ✓ |  |  |
| 38 | Magnetic lasso / intelligent scissors | PS, G | T2 | ✗ | D |  |
| 39 | Quick selection (brush-based) | PS | T2 | ✗ | D |  |
| 40 | Subject / foreground selection (AI) | PS, G | T2 | ✓ |  |  |
| 41 | Feather selection | PS, G | T2 | ✓ |  |  |
| 42 | Grow / shrink / smooth / border selection | PS, G | T2 | ✓ |  |  |
| 43 | Selection combine modes (add, subtract, intersect) | PS, G | T2 | ✓ |  |  |
| 44 | Save selection to channel / load selection from channel | PS, G | T2 | ✓ |  |  |
| 45 | Quick mask mode | PS, G | T3 | ✓ |  |  |
| 46 | Selection to path and path to selection | PS, G | T3 | ½ | D | Path to selection works; selection to path is missing. |

## A3. Transform and crop (rotation by any angle; 90 and 180 as presets) (47–64: ✓ 16, ½ 0, ✗ 2)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 47 | Crop to rectangle | P, PS, G | T1 | ✓ |  |  |
| 48 | Crop to selection | P?, PS, G | T2 | ✓ |  |  |
| 49 | Crop with fixed aspect ratio | PS, G | T2 | ✓ |  |  |
| 50 | Resize by percent or pixels | P, PS, G | T1 | ✓ |  |  |
| 51 | Resampling method choice (nearest, bilinear, bicubic, Lanczos) | PS, G | T2 | ✓ |  |  |
| 52 | Skew, horizontal and vertical, in degrees | P, PS, G | T2 | ✓ |  |  |
| 53 | Rotate 90° left / right (preset) | P, PS, G | T1 | ✓ |  |  |
| 54 | Rotate 180° (preset) | P, PS, G | T1 | ✓ |  |  |
| 55 | Flip horizontal / vertical | P, PS, G | T1 | ✓ |  |  |
| 56 | Rotate by any angle (for example 37.5°), with canvas expand or crop | PS, G; P? | T1 | ✓ |  |  |
| 57 | Free transform (scale, rotate, skew handles) | PS, G | T1 | ✓ |  |  |
| 58 | Numeric transform entry (exact % and degrees) | PS, G | T2 | ✓ |  |  |
| 59 | Distort and perspective transform | PS, G | T2 | ✓ |  |  |
| 60 | Warp / cage / mesh transform | PS, G | T3 | ✗ | B |  |
| 61 | Content-aware scale | PS | T3 | ✗ | B |  |
| 62 | Transform preview, commit and cancel | PS, G | T1 | ✓ |  |  |
| 63 | Canvas resize with anchor point | PS, G | T2 | ✓ |  |  |
| 64 | Auto-trim transparent edges | PS, G | T2 | ✓ |  |  |

## A4. Painting and retouch (65–93: ✓ 20, ½ 1, ✗ 8)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 65 | Pencil (hard, 1 px) | P, PS, G | T1 | ✓ |  |  |
| 66 | Brush with size control | P, PS, G | T1 | ✓ |  |  |
| 67 | Brush hardness, opacity and flow | PS, G | T2 | ✓ |  |  |
| 68 | Brush styles (calligraphy, airbrush, oil, watercolour, crayon, marker) | P, PS, G | T2 | ✓ |  |  |
| 69 | Pressure-sensitive pen input | P, PS, G | T2 | ½ | A | Pen pressure is coded (size / opacity) but not tested with a real pen. |
| 70 | Brush dynamics (scatter, jitter, angle) | PS, G | T3 | ✗ | A |  |
| 71 | Custom brush from an image or selection | PS, G | T3 | ✗ | A |  |
| 72 | Eraser | P, PS, G | T1 | ✓ |  |  |
| 73 | Background / magic eraser | PS, G | T3 | ✗ | A |  |
| 74 | Paint bucket fill | P, PS, G | T1 | ✓ |  |  |
| 75 | Fill tolerance (similar colours) | PS, G | T2 | ✓ |  |  |
| 76 | Pattern fill | PS, G | T3 | ✓ |  |  |
| 77 | Gradient tool (linear, radial, reflected, diamond) | PS, G | T1 | ✓ |  |  |
| 78 | Gradient editor (custom colour stops and transparency) | PS, G | T3 | ✓ |  |  |
| 79 | Colour picker / eyedropper from the canvas | P, PS, G | T1 | ✓ |  |  |
| 80 | Eyedropper sample size (point, 3×3, average) | PS, G | T3 | ✓ |  |  |
| 81 | Clone stamp | PS, G | T2 | ✓ |  |  |
| 82 | Healing brush and spot healing | PS, G | T2 | ✓ |  |  |
| 83 | Patch tool | PS, G | T3 | ✗ | A |  |
| 84 | Content-aware fill / object removal (inpaint) | PS | T2 | ✗ | A |  |
| 85 | Smudge | PS, G | T2 | ✓ |  |  |
| 86 | Blur brush | PS, G | T2 | ✓ |  |  |
| 87 | Sharpen brush | PS, G | T2 | ✓ |  |  |
| 88 | Dodge and burn | PS, G | T2 | ✓ |  |  |
| 89 | Sponge (saturate / desaturate brush) | PS | T3 | ✓ |  |  |
| 90 | History brush | PS | T3 | ✗ | A |  |
| 91 | Red-eye removal | PS, G | T3 | ✗ | A |  |
| 92 | Stroke a selection or path with the brush | PS, G | T2 | ✓ |  |  |
| 93 | Perspective clone | G | T3 | ✗ | A |  |

## A5. Colour and adjustments (94–122: ✓ 24, ½ 0, ✗ 5)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 94 | Foreground and background colours | P, PS, G | T1 | ✓ |  |  |
| 95 | Swatch palette and recent colours | P, PS, G | T1 | ✓ |  |  |
| 96 | Colour dialog (hex and RGB entry) | P, PS, G | T1 | ✓ |  |  |
| 97 | HSB / HSL colour model | PS, G | T2 | ✓ |  |  |
| 98 | Colour mode (RGB, grayscale, CMYK, Lab, indexed) | PS, G | T2 | ✗ | E |  |
| 99 | Bit depth (8 / 16 / 32 bit per channel) | PS, G | T3 | ✗ | E |  |
| 100 | ICC colour profile handling | PS, G | T3 | ✗ | E |  |
| 101 | Invert colours | P, PS, G | T1 | ✓ |  |  |
| 102 | Greyscale / desaturate | PS, G | T1 | ✓ |  |  |
| 103 | Brightness / contrast | PS, G | T1 | ✓ |  |  |
| 104 | Levels | PS, G | T1 | ✓ |  |  |
| 105 | Curves | PS, G | T1 | ✓ |  |  |
| 106 | Hue / saturation / lightness | PS, G | T1 | ✓ |  |  |
| 107 | Colour balance | PS, G | T2 | ✓ |  |  |
| 108 | Colour temperature / white balance | PS, G | T2 | ✓ |  |  |
| 109 | Exposure (EV) | PS, G | T2 | ✓ |  |  |
| 110 | Vibrance | PS | T2 | ✓ |  |  |
| 111 | Shadows / highlights | PS, G | T2 | ✓ |  |  |
| 112 | Gamma | PS, G | T2 | ✓ |  |  |
| 113 | Auto levels / auto contrast / auto colour | PS, G | T2 | ✓ |  |  |
| 114 | Posterize | PS, G | T3 | ✓ |  |  |
| 115 | Threshold | PS, G | T3 | ✓ |  |  |
| 116 | Channel mixer | PS, G | T3 | ✓ |  |  |
| 117 | Selective colour | PS | T3 | ✗ | E |  |
| 118 | Gradient map | PS, G | T3 | ✓ |  |  |
| 119 | LUT import (.cube and similar) | PS, G | T3 | ✓ |  |  |
| 120 | Photo filter, sepia and tint | PS, G | T2 | ✓ |  |  |
| 121 | Histogram panel and histogram equalise | PS, G | T2 | ✓ |  |  |
| 122 | Colour to alpha | G | T3 | ✗ | E |  |

## A6. Filters (grouped) (123–157: ✓ 30, ½ 2, ✗ 3)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 123 | Filter preview, and apply to a selection or a layer only | PS, G | T1 | ✓ |  |  |
| 124 | Gaussian blur | PS, G | T1 | ✓ |  |  |
| 125 | Motion blur | PS, G | T2 | ✓ |  |  |
| 126 | Box and median blur | PS, G | T2 | ✓ |  |  |
| 127 | Radial / zoom blur | PS, G | T3 | ✓ |  |  |
| 128 | Lens blur and tilt-shift / focus blur | PS, G | T3 | ✓ |  |  |
| 129 | Unsharp mask | PS, G | T1 | ✓ |  |  |
| 130 | Sharpen and smart sharpen | PS, G | T2 | ✓ |  |  |
| 131 | High-pass | PS | T3 | ✓ |  |  |
| 132 | Add noise | PS, G | T2 | ✓ |  |  |
| 133 | Reduce noise | PS, G | T2 | ✓ |  |  |
| 134 | Despeckle | PS, G | T2 | ✓ |  |  |
| 135 | Liquify | PS | T2 | ✗ | B |  |
| 136 | Lens correction (distortion, vignette) | PS, G | T3 | ✓ |  |  |
| 137 | Wave / ripple | PS, G | T3 | ✓ |  |  |
| 138 | Pinch / spherize / twirl | PS, G | T3 | ✓ |  |  |
| 139 | Polar coordinates | PS, G | T3 | ✓ |  |  |
| 140 | Displace map | PS, G | T3 | ✓ |  |  |
| 141 | Emboss | PS, G | T2 | ✓ |  |  |
| 142 | Find edges | PS, G | T2 | ✓ |  |  |
| 143 | Oil paint | PS, G | T3 | ✓ |  |  |
| 144 | Cartoon, photocopy, cubism (artistic set) | G | T3 | ½ | B | Cartoon and photocopy are done; cubism is missing. |
| 145 | Glowing edges and wind | PS | T3 | ✓ |  |  |
| 146 | Mosaic pixelate | PS, G | T2 | ✓ |  |  |
| 147 | Crystallize and pointillize | PS | T3 | ✓ |  |  |
| 148 | Vignette | PS, G | T2 | ✓ |  |  |
| 149 | Lens flare | PS, G | T3 | ✓ |  |  |
| 150 | Clouds / plasma render | PS, G | T3 | ✓ |  |  |
| 151 | Drop shadow | PS, G | T2 | ✓ |  |  |
| 152 | Bevel and emboss | PS, G | T3 | ✓ |  |  |
| 153 | Remove background (AI) | P?, PS, G | T2 | ½ | G | Select subject is a heuristic (no model); a mask from it works. |
| 154 | Generative fill / generative expand (AI) | P?, PS | T3 | ✗ | G |  |
| 155 | Neural filters (AI) | PS | T3 | ✗ | G |  |
| 156 | Custom convolution kernel | PS | T3 | ✓ |  |  |
| 157 | Filter fade (blend the last filter back) | PS | T3 | ✓ |  |  |

## A7. Text (158–170: ✓ 9, ½ 1, ✗ 3)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 158 | Text tool (click and type) | P, PS, G | T1 | ✓ |  |  |
| 159 | Font family from system fonts | P, PS, G | T1 | ½ | D | 17 fonts to choose from; the computer's own fonts are not listed. |
| 160 | Font size | P, PS, G | T1 | ✓ |  |  |
| 161 | Bold / italic / underline | P, PS, G | T1 | ✓ |  |  |
| 162 | Text colour | P, PS, G | T1 | ✓ |  |  |
| 163 | Text box resize and word wrap | P, PS, G | T2 | ✓ |  |  |
| 164 | Text background (opaque or transparent) | P, G | T2 | ✓ |  |  |
| 165 | Text alignment (left, centre, right) | PS, G | T2 | ✓ |  |  |
| 166 | Editable text layer (re-edit after placing) | PS, G | T2 | ✓ |  |  |
| 167 | Text outline / stroke | PS, G | T3 | ✗ | D |  |
| 168 | Kerning, tracking and leading | PS, G | T3 | ✗ | D |  |
| 169 | Text on a path and warp text | PS, G | T3 | ✗ | D |  |
| 170 | Rasterize text | PS, G | T3 | ✓ |  |  |

## A8. Shapes and paths (171–189: ✓ 14, ½ 4, ✗ 1)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 171 | Line | P, PS, G | T1 | ✓ |  |  |
| 172 | Curve (line bent through handles) | P, PS, G | T2 | ✓ |  |  |
| 173 | Rectangle | P, PS, G | T1 | ✓ |  |  |
| 174 | Rounded rectangle | P, PS | T2 | ✓ |  |  |
| 175 | Ellipse / circle | P, PS, G | T1 | ✓ |  |  |
| 176 | Polygon (click vertices) | P, PS, G | T2 | ✓ |  |  |
| 177 | Triangle and right triangle | P, PS | T2 | ✓ |  |  |
| 178 | Regular polygons and stars | P, PS, G | T3 | ✓ |  |  |
| 179 | Arrows | P, PS | T3 | ✓ |  |  |
| 180 | Callouts and speech bubbles | P, PS | T3 | ✓ |  |  |
| 181 | Outline colour and width | P, PS, G | T1 | ✓ |  |  |
| 182 | Fill colour or pattern for shapes | P, PS, G | T1 | ½ | D | Shapes fill with a colour; no pattern fill. |
| 183 | Dashed and dotted strokes | P, PS, G | T2 | ✓ |  |  |
| 184 | Pen tool (Bézier paths with handles) | PS, G | T1 | ✓ |  |  |
| 185 | Path editing (anchor points, handles) | PS, G | T2 | ½ | D | Anchors can be dragged; curve handles only while drawing. |
| 186 | Stroke path and fill path | PS, G | T2 | ✓ |  |  |
| 187 | Path boolean operations | PS, G | T3 | ✗ | D |  |
| 188 | Editable vector shape layers | PS | T2 | ½ | D | Shapes stay editable until they are put down; no shape layers. |
| 189 | SVG import / export | PS, G | T3 | ½ | E | SVG opens; no SVG export. |

## A9. View and navigation (190–203: ✓ 11, ½ 0, ✗ 3)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 190 | Zoom in / out (menu, keys, mouse wheel) | P, PS, G | T1 | ✓ |  |  |
| 191 | Fit to window | P, PS, G | T1 | ✓ |  |  |
| 192 | 100% actual size | P, PS, G | T1 | ✓ |  |  |
| 193 | Pan / hand tool | P, PS, G | T1 | ✓ |  |  |
| 194 | Full screen | P, PS, G | T2 | ✓ |  |  |
| 195 | Rulers | P?, PS, G | T2 | ✓ |  |  |
| 196 | Grid lines | P, PS, G | T2 | ✓ |  |  |
| 197 | Guides and snapping | PS, G | T2 | ✓ |  |  |
| 198 | Pixel grid at high zoom | PS, G | T3 | ✓ |  |  |
| 199 | Status bar (cursor position, selection size) | P, PS, G | T2 | ✓ |  |  |
| 200 | Navigator / overview panel | PS, G | T3 | ✗ | B |  |
| 201 | Zoom to selection | PS, G | T2 | ✓ |  |  |
| 202 | Rotate or flip the view (not the image) | PS, G | T3 | ✗ | B |  |
| 203 | Several views of one image | PS, G | T3 | ✗ | B |  |

## A10. File formats (204–223: ✓ 12, ½ 4, ✗ 4)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 204 | PNG | P, PS, G | T1 | ✓ |  |  |
| 205 | JPEG with quality setting | P, PS, G | T1 | ✓ |  |  |
| 206 | BMP | P, PS, G | T2 | ✓ |  |  |
| 207 | GIF (single frame) | P, PS, G | T2 | ✓ |  |  |
| 208 | Animated GIF (frames) | PS, G | T3 | ✓ |  |  |
| 209 | TIFF | P, PS, G | T2 | ✓ |  |  |
| 210 | WebP | P?, PS, G | T2 | ✓ |  |  |
| 211 | HEIC / AVIF | P?, PS? | T3 | ½ | E | Opens when the browser can decode it; no own decoder. |
| 212 | PSD (layered Photoshop file, open and save) | PS; G (open only) | T2 | ✓ |  |  |
| 213 | GIMP XCF (layered) | G | T2 | ½ | E | XCF opens with its layers; no XCF save. |
| 214 | OpenRaster ORA (layered) | G | T3 | ✓ |  |  |
| 215 | Paint layered project file | P | T2 | ½ | C | PSD and ORA keep layers; no own project file that keeps everything (text, shapes, styles, feature data). |
| 216 | PDF export (multi-page) | PS, G | T2 | ✗ | E |  |
| 217 | PDF import (page to image) | PS, G | T3 | ✗ | E |  |
| 218 | ICO, TGA, OpenEXR | PS, G | T3 | ½ | E | ICO opens through the browser and TGA through HMP's readers when present; no ICO / TGA save, no OpenEXR. |
| 219 | Camera raw import | PS, G | T3 | ✗ | E |  |
| 220 | Export As (per-format options) | PS, G | T2 | ✓ |  |  |
| 221 | Metadata (EXIF) keep or strip | PS, G | T2 | ✗ | E |  |
| 222 | Drag and drop a file onto the editor to open it | P, PS, G | T1 | ✓ |  |  |
| 223 | Print | P, PS, G | T2 | ✓ |  |  |

## A11. History and misc (224–245: ✓ 8, ½ 2, ✗ 12)

| No. | Feature | Programs | Tier | Status | Group | Notes |
| ---: | --- | --- | :---: | :---: | :---: | --- |
| 224 | Undo | P, PS, G | T1 | ✓ |  |  |
| 225 | Redo | P, PS, G | T1 | ✓ |  |  |
| 226 | Undo depth (many steps) | P, PS, G | T1 | ✓ |  |  |
| 227 | History panel (click a past state to go back) | PS, G | T2 | ✓ |  |  |
| 228 | Named snapshots of the document state | PS | T3 | ✗ | C |  |
| 229 | Copy / cut / paste | P, PS, G | T1 | ✓ |  |  |
| 230 | Paste an image from another app's clipboard | P, PS, G | T1 | ✓ |  |  |
| 231 | Paste into selection | PS | T2 | ✗ | D |  |
| 232 | Copy merged / copy as PNG to clipboard | PS, G | T2 | ✓ |  |  |
| 233 | Drag an image between open documents | PS, G | T3 | ✗ | F |  |
| 234 | Standard keyboard shortcuts | P, PS, G | T1 | ✓ |  |  |
| 235 | Customisable shortcuts | PS, G | T3 | ✗ | F |  |
| 236 | Action / macro recording and playback | PS | T3 | ✗ | F |  |
| 237 | Batch processing of a folder | PS, G | T3 | ✗ | F |  |
| 238 | Scripting (JavaScript or ExtendScript; Python or Scheme) | PS, G | T3 | ✗ | F |  |
| 239 | Autosave and crash recovery | PS, G | T2 | ✗ | F |  |
| 240 | Set as desktop wallpaper | P | T3 | ✗ | F |  |
| 241 | Preferences / settings | P, PS, G | T2 | ½ | F | Settings are remembered; there is no Preferences window. |
| 242 | Dark and light theme | P, PS, G | T3 | ✗ | F |  |
| 243 | Plugin / extension system | PS, G | T3 | ½ | F | Internal extension registry done (ext/index.mjs, docs/paint-extensions.md); people cannot load their own plugins. |
| 244 | Measure tool (distance and angle) | PS, G | T3 | ✗ | F |  |
| 245 | Share (system share sheet) | P | T3 | ✗ | F |  |

## Totals by tier

| Tier | ✓ | ½ | ✗ |
| --- | ---: | ---: | ---: |
| T1 | 69 | 2 | 1 |
| T2 | 79 | 7 | 10 |
| T3 | 35 | 6 | 36 |

## Open items by proposed group

- A retouch and brushes: 69½, 70, 71, 73, 83, 84, 90, 91, 93
- B transform and view: 60, 61, 135, 144½, 200, 202, 203
- C non-destructive editing: 21, 22, 24, 215½, 228
- D selection, paths, text and shapes: 38, 39, 46½, 159½, 167, 168, 169, 182½, 185½, 187, 188½, 231
- E colour and files: 98, 99, 100, 117, 122, 189½, 211½, 213½, 216, 217, 218½, 219, 221
- F app: 4, 233, 235, 236, 237, 238, 239, 240, 241½, 242, 243½, 244, 245
- G AI models (optional; else A, D, C): 153½, 154, 155
