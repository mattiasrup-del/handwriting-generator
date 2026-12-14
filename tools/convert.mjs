// node tools/convert.mjs <pdf> <out.svg> [font] [seed]  -> runs the app headless and saves the plotter SVG
import { readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const [pdf, out, font = 'Handlee', seed = '7', extra = '{}'] = process.argv.slice(2);
const b64 = readFileSync(pdf).toString('base64');
const opts = Object.assign({ font, seed: +seed, name: 'x' }, JSON.parse(extra));
const expr = `(async()=>{ const r = await HWApp.convertBase64(${JSON.stringify(b64)}, ${JSON.stringify(opts)}); return JSON.stringify({svg:r.svgs[0], stats:r.stats}); })()`;
const app = process.env.APP || new URL('../src/app.html', import.meta.url).href;
const res = execFileSync('node', [new URL('./cdp.mjs', import.meta.url).pathname, app, expr], { env: { ...process.env, OUT: out + '.json' }, maxBuffer: 1 << 28 }).toString();
if (res.trim()) console.log(res);
const j = JSON.parse(readFileSync(out + '.json', 'utf8'));
import('node:fs').then(fs => { fs.writeFileSync(out, j.svg); fs.unlinkSync(out + '.json'); console.log(j.stats, '\nSVG bytes', j.svg.length); });
