#!/usr/bin/env python3
"""Bark and rock textures -> assets/trees-bark.webp: 4 tiles across (0 rugged broadleaf, 1 the Elder, 2 palm, 3 granite), top row albedo, bottom row height. All tile."""
import os, numpy as np
from PIL import Image
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter, map_coordinates
S = 512; rng = np.random.default_rng(4); Y, X = np.mgrid[0:S, 0:S] / S; G = lambda a, *s: gaussian_filter(a, s if len(s) > 1 else s[0], mode='wrap')
def fnoise(px, py, seed=None): # band noise with feature size px,py pixels, unit variance
    a = G(rng.normal(size=(S, S)), py, px); a -= a.mean(); return a / a.std()
def warp(a, dx, dy): return map_coordinates(a, [(Y * S + dy) % S, (X * S + dx) % S], order=1, mode='grid-wrap')
def cells(nx, ny, stretch, jit=.42): # periodic Worley in a domain where y is squeezed: long vertical plates
    gx, gy = np.meshgrid(np.arange(nx), np.arange(ny)); P = np.stack([((gx + .5 * (gy % 2) + rng.uniform(-jit, jit, gx.shape)) / nx % 1).ravel(), ((gy + .5 + rng.uniform(-jit, jit, gx.shape)) / ny % 1).ravel()], 1); P[:, 1] /= stretch
    d, i = cKDTree(np.vstack([P + [a, b / stretch] for a in (-1, 0, 1) for b in (-1, 0, 1)])).query(np.stack([X.ravel(), Y.ravel() / stretch], 1), 2); i = i % len(P); return d[:, 0].reshape(S, S) * nx, d[:, 1].reshape(S, S) * nx, i[:, 0].reshape(S, S)
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1)); n01 = lambda a: (a - a.min()) / (a.max() - a.min())
def rugged(wide, tall, deep, brk):
    """Old bark: furrows are the zero lines of stretched noise, so ridges split and join; plates are broken across and flake in layers."""
    wx, wy = fnoise(10, 26) * 4 + fnoise(3, 9) * 1.6, fnoise(24, 24) * 8; A, B2, C = fnoise(wide, tall), fnoise(wide * .55, tall * .6), fnoise(wide * .3, tall * .34); f1, f2, i = cells(9, 7, 2.2); brk_ = ss(0, .16, warp(f2 - f1, wx * 2, wy))
    e1 = warp(ss(.02, .62, np.abs(A)), wx, wy); e2 = warp(ss(.0, .5, np.abs(B2)), wx, wy); e3 = warp(ss(0, .45, np.abs(C)), wx, wy); fib = fnoise(1.2, 9) * .6 + fnoise(2.4, 20) * .4
    top = .55 + .20 * fnoise(9, 16) ; q = top * 5 + fnoise(3, 7) * .35; flake = (np.floor(q) + ss(.62, 1., q % 1)) / 5 # layered scales on the ridge tops
    h = deep * e1 ** .7 * (.55 + .45 * e2 ** .8) + .20 * e1 * e2 * (.4 + .6 * e3) + .24 * flake * e1 + brk * (brk_ - 1) * e1 + .040 * fib + .025 * fnoise(1, 1.2); h = np.clip(h, np.percentile(h, .4), np.percentile(h, 99.7)); return n01(h), fib
def ramp(h, *c): c = np.array(c, float); k = np.linspace(0, 1, len(c)); return np.stack([np.interp(h, k, c[:, j]) for j in range(3)], -1)
def mix(a, b, t): return a + (np.array(b, float) - a) * t[..., None]
def cavity(h, r): return np.clip(1 + (h - G(h, r)) * 1.5, .45, 1.3)
out = []
# 0 broadleaf: tight plates, warm gray brown, pale lichen
h, fib = rugged(13, 62, .46, .16); a = ramp(h, (44, 33, 25), (82, 65, 49), (120, 99, 77), (146, 126, 102)); a = mix(a, (150, 128, 104), ss(.4, 1.6, fnoise(60, 60)) * .35); lich = ss(.9, 1.5, fnoise(20, 16) + .5 * fnoise(5, 5)) * ss(.45, .7, h); a = mix(a, (176, 182, 158), lich * .6); a *= cavity(h, 7)[..., None]; out.append((a, h))
# 1 the Elder: broad interlaced ridges with deep furrows, reddish inside
h, fib = rugged(21, 105, .62, .12); a = ramp(h, (38, 26, 19), (88, 63, 44), (134, 104, 76), (172, 144, 112)); a = mix(a, (120, 78, 50), ss(.2, 1.4, fnoise(50, 90)) * .35); a = mix(a, (150, 140, 120), ss(.3, 1.5, fnoise(34, 40)) * .30 * ss(.5, .8, h)); a = a * (1 + .07 * fib[..., None]) * cavity(h, 9)[..., None]; out.append((a, h))
# 2 palm: ring scars, fine vertical cracks
v = Y * 8 + .10 * fnoise(50, 40) + .03 * fnoise(12, 8); f = v % 1; fib = fnoise(1.4, 10); h = .5 + .30 * ss(0, .14, f) * (1 - .75 * f) - .34 * ss(.90, .985, f) + .05 * fib + .05 * fnoise(7, 7) - .20 * ss(1.4, 2.3, fnoise(2.6, 34)); h = n01(np.clip(h, np.percentile(h, .3), np.percentile(h, 99.8))); a = ramp(h, (62, 50, 40), (128, 110, 90), (172, 156, 132), (194, 182, 160)); a = mix(a, (150, 146, 128), ss(.6, 1.6, fnoise(40, 26)) * .4) * cavity(h, 6)[..., None]; out.append((a, h))
# 3 granite
h = .5 + .16 * fnoise(60, 60) + .11 * fnoise(20, 20) + .08 * fnoise(7, 7) + .06 * fnoise(2, 2); f1, f2, _ = cells(4, 4, 1.); e = warp(f2 - f1, fnoise(20, 20) * 16, fnoise(20, 20) * 16); h -= .35 * (1 - ss(0, .05, e)); h = n01(np.clip(h, np.percentile(h, .3), np.percentile(h, 99.8))); a = ramp(h, (44, 46, 48), (92, 94, 95), (128, 128, 125), (158, 156, 150)); sp = fnoise(1.2, 1.2); a *= (1 + .10 * np.clip(sp, -2, 2))[..., None]; a = mix(a, (120, 106, 86), ss(.4, 1.6, fnoise(44, 44)) * .4); a = mix(a, (176, 180, 164), ss(1.1, 1.6, fnoise(12, 12)) * .5) * cavity(h, 8)[..., None]; out.append((a, h))
im = np.zeros((S * 2, S * 4, 3), np.uint8)
for i, (a, h) in enumerate(out): im[:S, i * S:(i + 1) * S] = np.clip(a, 0, 255); im[S:, i * S:(i + 1) * S] = (G(h, .7) * 255)[..., None]
f = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/assets/trees-bark.webp'; Image.fromarray(im).save(f, quality=80, method=6); print(os.path.getsize(f) // 1024, 'KB'); Image.fromarray(im).save('/tmp/treebake/tex.png')
