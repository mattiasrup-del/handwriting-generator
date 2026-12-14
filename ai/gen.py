"""Write the cheat-sheet chunks with the handwriting-synthesis model.
usage: python ai/gen.py chunks.json out.json [--style 12] [--bias 1.8] [--cands 3] [--seed 7]
chunks.json: [[{id, t, target}, ...] per page]  ->  out.json: [{id: {strokes, w}} per page]"""
import argparse, json, sys, time, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from handsynth import HandSynth

ap = argparse.ArgumentParser()
ap.add_argument('chunks'); ap.add_argument('out')
ap.add_argument('--style', type=int, default=12); ap.add_argument('--bias', type=float, default=2.3)
ap.add_argument('--cands', type=int, default=4); ap.add_argument('--seed', type=int, default=7)
a = ap.parse_args()
pages = json.load(open(a.chunks))
flat = [(pi, c) for pi, pg in enumerate(pages) for c in pg]
hs = HandSynth(); t0 = time.time()
def log(done, total): print(f'\r  writing {done}/{total} samples  {time.time() - t0:.0f}s', end='', file=sys.stderr, flush=True)
res = hs.write([c['t'] for _, c in flat], style=a.style, bias=a.bias, seed=a.seed, cands=a.cands,
               targets=[c.get('target') for _, c in flat], log=log)
print(file=sys.stderr)
out = [dict() for _ in pages]; bad = 0
for (pi, c), r in zip(flat, res):
    if r is None: bad += 1; continue
    if r['score'] >= 2: bad += 1
    out[pi][c['id']] = {'strokes': [[[round(x, 3), round(y, 3)] for x, y in s] for s in r['strokes']], 'w': round(r['w'], 3)}
json.dump(out, open(a.out, 'w'), separators=(',', ':'))
print(f'{len(flat)} chunks, {bad} weak (best of {a.cands} still flagged), {time.time() - t0:.0f}s', file=sys.stderr)
