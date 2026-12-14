# Plotting the handwritten cheat sheet on the H2D (Bambu Suite, pen module)

Files (in `../output/`, also copied to `~/FinalsStudy/out/`):
- `Bio_Cheat_Sheet_H2D_landscape_AI.svg`: **use this one in Suite.** A4 turned sideways (297 × 210 mm), because the
  H2D pen area is 300 × 255 mm and A4 doesn't fit upright. The top of the page is on the LEFT.
- `Bio_Cheat_Sheet_A4_handwritten_AI.svg`: the same sheet, A4 portrait.
- `test_patch_landscape.svg` (this folder): the first ~26 lines only. Plot it on scrap paper to tune the settings.

## Bambu Suite settings

Installed as a custom material **Handwriting Paper** (account 3902163406, H2D-10W):
`~/Library/Application Support/Bambu Suite/user/3902163406/preset2d/Material/Handwriting Paper/`.
Delete that folder and `Handwriting Paper.info` next to it to remove it.


| Setting | Value | Why |
|---|---|---|
| Material | Generic 80g Printer Paper | the system paper preset, LightGrip mat |
| Processing type | **Drawing** (line), not Drawing Fill | the SVG is single-line strokes; Fill would hatch |
| Pen | Fine Point 0.3mm, or your own 0.3–0.4 mm gel pen (set its width) | letters are ~1.3–1.6 mm tall; 0.5 mm closes up e/a/o |
| Speed | **30** (preset default 50) | closer to real writing speed; ink goes down evenly, no skipped starts |
| Pressure | **40** (preset default 45) | a light, even hand. Broken/pale lines: +5. Blotchy/fat lines: −5 |
| Passes | **1** | two passes look machine-traced; bold words are already double-stroked in the file |
| Drawing direction | **restricted (down/right)** | strokes run the way a hand moves, so ink starts/ends like real writing |
| Stroke end type | **Round** | a pen tip is round |

These are starting points: Bambu doesn't publish pen numbers for the H2D, so tune them with the test patch.

## Placing the sheet
1. Tape a sheet of A4 sideways on the LightGrip mat, top edge of the page to the LEFT, all four corners down.
2. Import the landscape SVG (it comes in at 297 × 210 mm; don't let Suite rescale it) and line it up with the paper
   using the camera view. The writing comes within ~1 mm of the paper edges, like the original PDF, so check
   placement carefully.
3. Plot `test_patch_landscape.svg` first on scrap paper, adjust pressure/speed, then the full sheet.

## For the most natural result
- A real **gel or ballpoint** pen looks the most like handwriting (Bambu's Fine Point is a fine-liner: very even).
  The pen module takes 10.5–12.5 mm barrels; thinner pens need an adapter (MakerWorld: "Pen adapter for H2D / H2S / H2C").
- Blue ink reads as handwritten faster than black.
- Ordinary 80 g printer paper, not cardstock.
