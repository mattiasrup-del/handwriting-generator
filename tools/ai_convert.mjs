// node tools/ai_convert.mjs <pdf> <out.svg> [style=12] [bias=2.3] [seed=7] [extraJSON]
// 1) list the text chunks (headless app)  2) write them with the AI model (ai/gen.py)  3) lay out + export the plotter SVG
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const [pdf, out, style = '12', bias = '2.3', seed = '7', extra = '{}'] = process.argv.slice(2);
const root = new URL('..', import.meta.url).pathname, cdp = root + 'tools/cdp.mjs';
const app = process.env.APP || 'file://' + root + 'src/app.html';
const b64 = readFileSync(pdf).toString('base64'), tmp = out + '.tmp';
writeFileSync(tmp + '.expr.js', `(async()=>JSON.stringify(await HWApp.aiChunks(${JSON.stringify(b64)})))()`);
execFileSync('node', [cdp, app, '@' + tmp + '.expr.js'], { env: { ...process.env, OUT: tmp + '.chunks.json' }, maxBuffer: 1 << 28 });
execFileSync(root + '.venv/bin/python', [root + 'ai/gen.py', tmp + '.chunks.json', tmp + '.ai.json', '--style', style, '--bias', bias, '--seed', seed], { stdio: 'inherit' });
const ai = readFileSync(tmp + '.ai.json', 'utf8');
const opts = Object.assign({ font: 'Handlee', seed: +seed, name: 'x' }, JSON.parse(extra));
writeFileSync(tmp + '.expr.js', `(async()=>{ const r = await HWApp.convertBase64(${JSON.stringify(b64)}, Object.assign(${JSON.stringify(opts)}, {ai: ${ai}})); return JSON.stringify({svg:r.svgs[0], stats:r.stats}); })()`);
execFileSync('node', [cdp, app, '@' + tmp + '.expr.js'], { env: { ...process.env, OUT: tmp + '.res.json' }, maxBuffer: 1 << 28 });
const j = JSON.parse(readFileSync(tmp + '.res.json', 'utf8'));
writeFileSync(out, j.svg); console.log(j.stats, '\nSVG bytes', j.svg.length);
for (const f of ['.chunks.json', '.ai.json', '.expr.js', '.res.json']) try { unlinkSync(tmp + f); } catch {}
