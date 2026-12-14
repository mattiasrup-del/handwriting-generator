// node tools/rotate_landscape.mjs in.svg out.svg  -> A4 portrait sheet turned 90° onto a 297 x 210 mm landscape page
// (the H2D pen module draws in a 300 x 255 mm area, so A4 only fits sideways). Top of the page ends up on the LEFT.
import { readFileSync, writeFileSync } from 'node:fs';
const [inp, out] = process.argv.slice(2);
let s = readFileSync(inp, 'utf8');
const W = 210, H = 297;
s = s.replace(/width="210mm" height="297mm" viewBox="0 0 210 297"/, 'width="297mm" height="210mm" viewBox="0 0 297 210"');
// rotate -90°: (x, y) -> (y, W - x)
s = s.replace(/ d="([^"]+)"/g, (m, d) => ' d="' + d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${(+y).toFixed(2)} ${(W - +x).toFixed(2)}`) + '"');
writeFileSync(out, s);
