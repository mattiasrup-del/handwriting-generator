"""Graves-style handwriting synthesis (LSTM + attention window + mixture density output), numpy inference.

Weights: the pretrained IAM-OnDB checkpoint from github.com/sjvasquez/handwriting-synthesis, exported to
weights.npz (see export in README). Batched: every line of a page is written in parallel.

Usage as a library:
    hs = HandSynth()
    out = hs.write(["Hello world", "second line"], style=9, bias=0.9, seed=1)
    # out[i] = {"strokes": [[[x, y], ...], ...], "xh": x-height, "w": width, "char_x": [...]} with y down, baseline at 0
"""
import os
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ALPHABET = ['\x00', ' ', '!', '"', '#', "'", '(', ')', ',', '-', '.',
            '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', ';',
            '?', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K',
            'L', 'M', 'N', 'O', 'P', 'R', 'S', 'T', 'U', 'V', 'W', 'Y',
            'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l',
            'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x',
            'y', 'z']
A2N = {c: i for i, c in enumerate(ALPHABET)}
SUPPORTED = set(ALPHABET[1:])
NA = len(ALPHABET)
# letters that sit on the baseline and stay inside the x-height (used to measure baseline / x-height)
XH_CHARS = set('acemnorsuvwxz')
BASE_CHARS = set('abcdehiklmnorstuvwxzABCDEFGHIKLMNORSTUVWXZ0123456789')


def encode(s):
    return np.array([A2N[c] for c in s] + [0], dtype=np.int64)


def sigmoid(x):
    return 0.5 * (1.0 + np.tanh(0.5 * x))


def savgol7(v):
    """savgol_filter(v, 7, 3, mode='nearest') without scipy"""
    if len(v) < 7:
        return v
    c = np.array([-2, 3, 6, 7, 6, 3, -2], dtype=np.float64) / 21.0
    p = np.concatenate([np.full(3, v[0]), v, np.full(3, v[-1])])
    return np.convolve(p, c[::-1], mode='valid')


class HandSynth:
    def __init__(self, weights=os.path.join(HERE, 'weights.npz'), styles=os.path.join(HERE, 'hs', 'styles')):
        W = np.load(weights)
        self.K1, self.b1 = W['lstm_cell__kernel'], W['lstm_cell__bias']
        self.K2, self.b2 = W['lstm_cell_1__kernel'], W['lstm_cell_1__bias']
        self.K3, self.b3 = W['lstm_cell_2__kernel'], W['lstm_cell_2__bias']
        self.Wa, self.ba = W['attention__weights'], W['attention__biases']
        self.Wg, self.bg = W['gmm__weights'], W['gmm__biases']
        self.styles_dir = styles
        self.H = 400

    # one LSTMCell step (tf.contrib.rnn.LSTMCell: gates i, j, f, o; forget_bias 1.0)
    def _lstm(self, x, h, c, K, b):
        z = np.concatenate([x, h], 1) @ K + b
        i, j, f, o = np.split(z, 4, axis=1)
        c = sigmoid(f + 1.0) * c + sigmoid(i) * np.tanh(j)
        return sigmoid(o) * np.tanh(c), c

    def _step(self, x, S, onehot, mask, U):
        h1, c1 = self._lstm(np.concatenate([S['w'], x], 1), S['h1'], S['c1'], self.K1, self.b1)
        ap = np.concatenate([S['w'], x, h1], 1) @ self.Wa + self.ba
        ap = np.logaddexp(0, ap)  # softplus
        alpha, beta, kappa = np.split(ap, 3, axis=1)
        kappa = S['kappa'] + kappa / 25.0
        beta = np.maximum(beta, 0.01)
        phi = (alpha[:, :, None] * np.exp(-np.square(kappa[:, :, None] - U[None, None, :]) / beta[:, :, None])).sum(1)
        w = np.einsum('bl,bla->ba', phi * mask, onehot)
        h2, c2 = self._lstm(np.concatenate([x, h1, w], 1), S['h2'], S['c2'], self.K2, self.b2)
        h3, c3 = self._lstm(np.concatenate([x, h2, w], 1), S['h3'], S['c3'], self.K3, self.b3)
        return dict(h1=h1, c1=c1, h2=h2, c2=c2, h3=h3, c3=c3, kappa=kappa, w=w, phi=phi)

    def _sample_out(self, S, bias, rng):
        B, M = S['h3'].shape[0], 20
        z = S['h3'] @ self.Wg + self.bg
        pis, sig, rho, mu, e = z[:, :M], z[:, M:3 * M], z[:, 3 * M:4 * M], z[:, 4 * M:6 * M], z[:, 6 * M]
        pis = pis * (1 + bias[:, None])
        sig = sig - bias[:, None]
        pis = np.exp(pis - pis.max(1, keepdims=True)); pis /= pis.sum(1, keepdims=True)
        pis = np.where(pis < 0.01, 0, pis); pis /= pis.sum(1, keepdims=True)
        sig = np.maximum(np.exp(sig), 1e-4)
        rho = np.clip(np.tanh(rho), -1 + 1e-8, 1 - 1e-8)
        e = np.clip(sigmoid(e), 1e-8, 1 - 1e-8)
        e = np.where(e < 0.01, 0, e)
        k = (pis.cumsum(1) > rng.random((B, 1))).argmax(1)
        ar = np.arange(B)
        m1, m2, s1, s2, r = mu[ar, k], mu[ar, M + k], sig[ar, k], sig[ar, M + k], rho[ar, k]
        n1, n2 = rng.standard_normal(B), rng.standard_normal(B)
        dx = m1 + s1 * n1
        dy = m2 + s2 * (r * n1 + np.sqrt(1 - r * r) * n2)
        eos = (rng.random(B) < e).astype(np.float64)
        return np.stack([dx, dy, eos], 1)

    def _prime(self, style):
        """run the style sample once; returns (state for batch 1, primer char codes)"""
        key = style
        if not hasattr(self, '_pcache'): self._pcache, self._line = {}, {}
        if key in self._pcache: return self._pcache[key]
        px = np.load(os.path.join(self.styles_dir, f'style-{style}-strokes.npy')).astype(np.float32)
        pc = np.load(os.path.join(self.styles_dir, f'style-{style}-chars.npy')).tobytes().decode('utf-8') + ' '
        enc = encode(pc)[:-1]
        L = len(enc); onehot = np.zeros((1, L, NA), np.float32); onehot[0, np.arange(L), enc] = 1
        mask = np.ones((1, L), np.float32); U = np.arange(L, dtype=np.float32)
        Z = lambda n: np.zeros((1, n), np.float32)
        S = dict(h1=Z(400), c1=Z(400), h2=Z(400), c2=Z(400), h3=Z(400), c3=Z(400), kappa=Z(10), w=Z(NA), phi=Z(L))
        cis = []
        for t in range(len(px)):
            S = self._step(px[t:t + 1], S, onehot, mask, U); cis.append(int(S['phi'].argmax()))
        self._pcache[key] = (S, enc)
        # the input at step t+1 is the point drawn while attending at step t
        chars = [pc[c] if c < len(pc) else ' ' for c in [cis[0]] + cis[:-1]]
        self._line[key] = self._primer_line(px, chars)
        return S, enc

    def _primer_line(self, px, chars):
        """baseline of the style sample (y down) as a line a + b*x, and where its pen ends.
        The model keeps writing on this line, so every generated chunk shares one exact baseline."""
        xy = np.cumsum(px[:, :2].astype(np.float64), 0); xy[:, 1] = -xy[:, 1]
        cuts = np.where(px[:, 2] == 1)[0] + 1
        okc = np.array([c in BASE_CHARS for c in chars])
        bots = []
        for seg, ok in zip(np.split(xy, cuts), np.split(okc, cuts)):
            y = seg[:, 1]
            for m in range(1, len(y) - 1):
                if ok[m] and y[m] >= y[m - 1] and y[m] >= y[m + 1]: bots.append(seg[m])
        B = np.array(bots); spread = np.percentile(xy[:, 1], 90) - np.percentile(xy[:, 1], 10)
        a, b = np.median(B[:, 1]), 0.0
        for _ in range(4):  # robust fit: keep the bottoms near the line (drop descenders / dots)
            r = B[:, 1] - (a + b * B[:, 0]); keep = np.abs(r) < 0.22 * spread
            if keep.sum() < 4: break
            b, a = np.polyfit(B[keep, 0], B[keep, 1], 1)
            # bias toward the lower cluster: letters sit ON the line
            r = B[keep, 1] - (a + b * B[keep, 0]); a += np.percentile(r, 50)
        return dict(a=float(a), b=float(b), end=xy[-1].copy())

    def generate(self, texts, style=None, bias=0.75, seed=0, max_steps_per_char=40):
        """Returns per text: (offsets [T,3], attention char index per step relative to the text, finished flag)."""
        rng = np.random.default_rng(seed)
        B = len(texts)
        bias = np.full(B, float(bias), np.float32)
        if style is not None:
            S0, penc = self._prime(style)
        else:
            S0, penc = None, np.zeros(0, np.int64)
        seqs = [np.concatenate([penc, encode(t)]) for t in texts]
        starts = [len(penc)] * B
        L = max(len(q) for q in seqs)
        onehot = np.zeros((B, L, NA), np.float32); mask = np.zeros((B, L), np.float32); lens = np.zeros(B, int)
        for i, q in enumerate(seqs):
            onehot[i, np.arange(len(q)), q] = 1; mask[i, :len(q)] = 1; lens[i] = len(q)
        U = np.arange(L, dtype=np.float32)
        if S0 is not None:
            S = {k: np.repeat(v, B, 0) for k, v in S0.items() if k != 'phi'}
            S['phi'] = np.zeros((B, L), np.float32)
            x = self._sample_out(S, bias, rng).astype(np.float32)
        else:
            Z = lambda n: np.zeros((B, n), np.float32)
            S = dict(h1=Z(400), c1=Z(400), h2=Z(400), c2=Z(400), h3=Z(400), c3=Z(400), kappa=Z(10), w=Z(NA), phi=Z(L))
            x = np.tile(np.array([[0.0, 0.0, 1.0]], np.float32), (B, 1))
        T = max_steps_per_char * max(len(t) for t in texts) + 20
        outs, idxs = [], []
        done = np.zeros(B, bool); finished = np.zeros(B, bool)
        for t in range(T):
            outs.append(np.where(done[:, None], 0, x))
            S = self._step(x, S, onehot, mask, U)
            ci = S['phi'].argmax(1)
            idxs.append(np.where(done, -10**6, ci))
            x = self._sample_out(S, bias, rng).astype(np.float32)
            fin = ((ci >= lens - 1) & (x[:, 2] == 1)) | (ci >= lens)
            finished |= fin & ~done
            done |= fin
            if done.all():
                break
        outs = np.stack(outs, 1); idxs = np.stack(idxs, 1)
        start = outs[:, 0, :2].astype(np.float64)  # the first sample is the pen travelling to the start, not ink
        outs, idxs = outs[:, 1:], idxs[:, 1:]
        res = []
        for i in range(B):
            keep = idxs[i] > -10**6
            res.append((outs[i][keep], idxs[i][keep] - starts[i], bool(finished[i]), start[i]))
        return res

    def calibrate(self, style, bias):
        """typical x-height of this style (model units)"""
        key = (style, round(float(bias), 2))
        if not hasattr(self, '_xh'): self._xh = {}
        if key not in self._xh:
            self._prime(style)
            ts = ["some common words are written on a line", "measure the size of these small letters", "a nice sunny morning in the summer",
                  "we eat cereal or toast", "ten mice ran over a stone", "an ocean wave comes in"]
            g = self.generate(ts, style=style, bias=bias, seed=99)
            # where the model's own writing sits relative to the style sample's line (it continues slightly higher)
            self._line.setdefault(style + 1000, dict(self._line[style]))  # keep the raw fit
            raw = self._line[style + 1000]; d = []
            for (o, c, f, st), t in zip(g, ts):
                ab = np.cumsum(o[:, :2].astype(np.float64), 0) + raw['end'] * [1, -1] + st; ab[:, 1] *= -1
                ch = np.array([t[k] if 0 <= k < len(t) else ' ' for k in c])
                ok = np.isin(ch, list(BASE_CHARS))
                if ok.sum() > 10: d.append(np.percentile(ab[ok, 1], 93) - (raw['a'] + raw['b'] * ab[ok, 0].mean()))
            self._line[style] = dict(raw, a=raw['a'] + float(np.median(d)))
            xs = [r['xh_raw'] for r in (self._post(o, c, t, None, line=self._line_for(style, st)) for (o, c, f, st), t in zip(g, ts)) if r and r.get('xh_raw')]
            self._xh[key] = float(np.median(xs))
        return self._xh[key]

    def _line_for(self, style, start):
        if style is None: return None
        L = self._line[style]
        return dict(a=L['a'], b=L['b'], origin=L['end'] * [1, -1] + np.asarray(start))  # origin in model coords (y up)

    ANCHOR = 'an '

    @staticmethod
    def _tokens(ins):
        """inserted-space indices -> (first, last) index ranges of each spaced-out acronym"""
        toks = []
        for j in ins:
            if toks and j - toks[-1][1] <= 2: toks[-1][1] = j + 1
            else: toks.append([j - 1, j + 1])
        return toks

    @staticmethod
    def spaced(t):
        """'NADH, FADH2' -> 'N A D H, F A D H2' (the model writes capitals in a row badly, spaced ones well).
        Returns the new text and the indices of the inserted spaces."""
        out, ins = [], []
        for i, ch in enumerate(t):
            if i > 0 and ch.isupper() and t[i - 1].isupper():
                ins.append(len(out)); out.append(' ')
            out.append(ch)
        return ''.join(out), ins

    def write(self, texts, style=None, bias=0.75, seed=0, batch=128, cands=3, targets=None, log=None):
        """texts -> best-of-N strokes, x-height 1, baseline y=0, y pointing down.
        targets: optional desired width/x-height ratio per text (picks the candidate that fits best)."""
        xh = self.calibrate(style, bias) if style is not None else None
        sp = [self.spaced(t) for t in texts]
        orig, texts = texts, [a for a, _ in sp]
        need_anchor = [len(t.strip()) < 4 or not any(c in BASE_CHARS for c in t) for t in texts]
        jobs = []  # (text index, candidate)
        for i in range(len(texts)):
            for c in range(cands): jobs.append((i, c))
        gen_text = [(self.ANCHOR + texts[i]) if need_anchor[i] else texts[i] for i, _ in jobs]
        order = sorted(range(len(jobs)), key=lambda k: len(gen_text[k]))
        cand = [[] for _ in texts]
        for b0 in range(0, len(order), batch):
            ids = order[b0:b0 + batch]
            gen = self.generate([gen_text[k] for k in ids], style=style, bias=bias, seed=seed * 7919 + b0)
            for k, (off, ci, fin, st) in zip(ids, gen):
                i = jobs[k][0]
                if need_anchor[i]: ci = ci - len(self.ANCHOR)
                r = self._post(off, ci, texts[i], xh, line=self._line_for(style, st), close=sp[i][1])
                if r: r['score'] = self._score(r, ci, texts[i], fin, None if targets is None else targets[i]); cand[i].append(r)
            if log: log(min(b0 + batch, len(order)), len(order))
        out = []
        for i in range(len(texts)):
            cs = sorted(cand[i], key=lambda r: r['score'])
            out.append(cs[0] if cs else None)
        return out

    def _score(self, r, ci, text, finished, target):
        s = 0.0 if finished else 5.0
        n = len(text)
        steps = np.bincount(ci[(ci >= 0) & (ci < n)], minlength=n)
        for j, ch in enumerate(text):
            if ch != ' ' and steps[j] == 0: s += 0.7  # skipped a character
        nz = steps[[j for j, ch in enumerate(text) if ch != ' ']] if n else steps
        if len(nz) and np.median(nz) > 0 and nz.max() > 5 * np.median(nz) + 6: s += 1.5  # stalled / scribbled
        if (ci >= n).sum() > 12: s += 2.0  # kept writing past the text
        if target:
            s += 1.2 * abs(np.log(max(r['w'], 0.3) / target))
        return s

    def _post(self, off, ci, text, xh_style, line=None, close=()):
        if len(off) < 2:
            return None
        xy = np.cumsum(off[:, :2].astype(np.float64), 0) + (line['origin'] if line else 0)
        eos = off[:, 2]
        cuts = np.where(eos == 1)[0] + 1
        parts, pc, a = [], [], 0
        for b in list(cuts) + [len(xy)]:
            if b > a:
                seg = xy[a:b].copy()
                seg[:, 0], seg[:, 1] = savgol7(seg[:, 0]), savgol7(seg[:, 1])
                # drop whole pen strokes that belong to the anchor / primer (attention mostly before the text)
                med = np.median(ci[a:b])
                if ci[a:b].min() >= len(text) and parts and (len(seg) < 5 or np.abs(np.diff(seg, axis=0)).sum() < 0.35 * (xh_style or 8)):
                    pass  # a dot / flick after the text was finished
                elif med >= 0:
                    if len(seg) == 1: seg = np.vstack([seg, seg + [0.35, -0.25]])  # a dot: tiny tick
                    parts.append(seg); pc.append(np.maximum(ci[a:b], 0)[:len(seg)] if len(ci[a:b]) >= len(seg) else np.full(len(seg), max(ci[a], 0)))
            a = b
        if parts and len(parts[0]) == 2 and np.allclose(parts[0][1] - parts[0][0], [0.35, -0.25]) and text[:1] not in '.:;':
            parts.pop(0); pc.pop(0)  # the pen's first touch after priming, not a real dot
        if not parts:
            return None
        pts = np.vstack(parts); cis = np.concatenate(pc)
        if len(pts) < 2:
            return None
        P = pts.copy(); P[:, 1] = -P[:, 1]
        chars = np.array([text[c] if 0 <= c < len(text) else ' ' for c in cis])
        isx = np.isin(chars, list(XH_CHARS)); isb = np.isin(chars, list(BASE_CHARS))
        ys = P[:, 1]
        top = np.percentile(ys[isx], 7) if isx.sum() > 8 else None
        base0 = np.percentile(ys[isb], 93) if isb.sum() > 4 else np.percentile(ys, 85)
        xh_raw = float(base0 - top) if top is not None else None
        sc = xh_style or xh_raw or 8.0
        if line is not None:  # the line the model was writing on
            P[:, 1] -= line['a'] + line['b'] * P[:, 0]
            # ...corrected by this chunk's own baseline when there is enough on-the-line writing to measure it
            bots, k = [], 0
            for seg, cc in zip(parts, pc):
                y = P[k:k + len(seg), 1]; k += len(seg)
                for m in range(1, len(y) - 1):
                    if y[m] >= y[m - 1] and y[m] >= y[m + 1] and 0 <= cc[m] < len(text) and text[cc[m]] in BASE_CHARS: bots.append(y[m])
            bots = np.array(bots); bots = bots[np.abs(bots) < 0.6 * sc]
            if len(bots) >= 3:
                P[:, 1] -= np.clip(np.median(bots), -0.5 * sc, 0.5 * sc) * min(1.0, len(bots) / 6)
            if top is not None: xh_raw = float(-np.percentile(P[isx, 1], 7))
            P[:, 0] -= P[:, 0].min(); P /= sc
            segs, k = [], 0
            for seg, cc in zip(parts, pc):
                n = len(seg); segs.append([P[k:k + n].copy(), int(np.median(cc))]); k += n
            # close the gaps left by the spaces inserted between capitals: inside each acronym's span, group
            # overlapping strokes into letters and shrink wide gaps between them to a normal letter gap
            for tok in self._tokens(close):
                n_ins = sum(1 for j in close if tok[0] <= j <= tok[1])
                inside = [q for q, c in segs if tok[0] <= c <= tok[1]]
                if not inside: continue
                x0 = min(q[:, 0].min() for q in inside); x1 = max(q[:, 0].max() for q in inside)
                iv = sorted((q[:, 0].min(), q[:, 0].max()) for q, _ in segs if x0 - 0.05 <= (q[:, 0].min() + q[:, 0].max()) / 2 <= x1 + 0.05)
                cl = []
                for a0, a1 in iv:
                    if cl and a0 <= cl[-1][1] + 0.03: cl[-1][1] = max(cl[-1][1], a1)
                    else: cl.append([a0, a1])
                gaps = [(l1, r0) for (l0, l1), (r0, r1) in zip(cl[:-1], cl[1:]) if r0 - l1 > 0.28][:n_ins]  # leftmost only
                for l1, r0 in reversed(gaps):
                    g = r0 - l1
                    if True:
                        for q, _ in segs:
                            if q[:, 0].min() >= r0 - 1e-6: q[:, 0] -= g - 0.15
            strokes = [q.round(4).tolist() for q, _ in segs]
            return dict(strokes=strokes, w=float(max(q[:, 0].max() for q, _ in segs)), xh_raw=xh_raw)
        # no style line: baseline from the median of the stroke bottoms, ignoring descenders
        bots, k = [], 0
        for seg in parts:
            y = P[k:k + len(seg), 1]; k += len(seg)
            if len(y) < 3: continue
            for m in range(len(y)):
                lo = y[m - 1] if m > 0 else -1e9; hi = y[m + 1] if m < len(y) - 1 else -1e9
                if y[m] >= lo and y[m] >= hi and (0 < m < len(y) - 1 or y[m] > y[min(max(m, 1), len(y) - 2)]): bots.append(y[m])
        if len(bots) >= 2:
            b = np.array(bots); med = np.median(b)
            b = b[np.abs(b - med) < 0.45 * sc]
            # descenders sit far below; the line is the lower cluster of what remains near the median
            base = float(np.percentile(b, 60)) if len(b) else base0
        else:
            base = base0
        P[:, 1] -= base
        P[:, 0] -= P[:, 0].min()
        P /= sc
        strokes, k = [], 0
        for seg in parts:
            n = len(seg); strokes.append(P[k:k + n].round(4).tolist()); k += n
        return dict(strokes=strokes, w=float(P[:, 0].max()), xh_raw=xh_raw)
