#!/usr/bin/env python3
"""Turns the sculpt into the game's maps:  python3 tools/sculpt/export.py [sculpt dir] [out dir] [relief=1]
coral-coat-<size>.webp   sRGB coat with the hairs, shading in the hollows
coral-relief-<size>.jpg  R,G = tangent-space normal xy, B = roughness.
coral-hair-1024.webp     her blues alone, for the strands of the fur.   Same UV layout as assets/panther-color.webp."""
import sys, os, ctypes, numpy as np
from PIL import Image
D = sys.argv[1] if len(sys.argv) > 1 else '/tmp/coral-sculpt'; OUT = sys.argv[2] if len(sys.argv) > 2 else D; RELIEF = float(sys.argv[3]) if len(sys.argv) > 3 else 1.; HAIR = .42
lib = ctypes.CDLL(D + '/strands.so'); ptr = lambda a: a.ctypes.data_as(ctypes.c_void_p); q = np.load(D + '/sculpt.npz'); S = int(q['S']); M = q['mask']; P = q['P']
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree
def neighbours(k=5):
    """The skin beyond each chart border: texel outside -> the texel elsewhere in the atlas that shows the same spot, so relief and hairs run through the seams."""
    d, (iy, ix) = distance_transform_edt(~M, return_indices=True); oy, ox = np.nonzero((d > 0) & (d <= k)); vy, vx = iy[oy, ox], ix[oy, ox]; ID = q['ID']; Pg = P
    # texel steps in metres, one sided and inside the same chart
    def step(ax):
        a = np.zeros((len(vy), 3), np.float32); done = np.zeros(len(vy), bool)
        for sgn in (1, -1):
            y1, x1 = np.clip(vy + sgn * 2 * (ax == 0), 0, S - 1), np.clip(vx + sgn * 2 * (ax == 1), 0, S - 1); ok = M[y1, x1] & ~done & M[(vy + y1) // 2, (vx + x1) // 2]; v = (Pg[y1, x1] - Pg[vy, vx]) * sgn * .5; ok &= np.linalg.norm(v, axis=1) < .004; a[ok] = v[ok]; done |= ok
        return a
    p = Pg[vy, vx] + step(0) * (oy - vy)[:, None] + step(1) * (ox - vx)[:, None]; p[:, 0] = np.abs(p[:, 0]); din = distance_transform_edt(M); ey, ex = np.nonzero(M & (din < 14)); N = q['N']; nn = N[vy, vx]; w = .004
    dd, j = cKDTree(np.c_[Pg[ey, ex], N[ey, ex] * w]).query(np.c_[p, nn * w], workers=-1, distance_upper_bound=.0025); ok = np.isfinite(dd); return oy[ok], ox[ok], ey[j[ok]], ex[j[ok]]
oy, ox, ey, ex = neighbours(); print(len(oy), 'border texels joined')
def grow(a, k=24):
    a = np.ascontiguousarray(a, np.float32).copy(); a[oy, ox] = a[ey, ex]; m = M.astype(np.uint8).copy(); m[oy, ox] = 1; lib.dilate(S, 1 if a.ndim == 2 else a.shape[2], ptr(a), ptr(m), k); return a
def slopes():
    """Normal xy for three's per-pixel tangent frame."""
    H = grow(q['A'] + q['h'] * HAIR); hu = np.zeros_like(H); hv = np.zeros_like(H); Pg = P.copy(); Pg[oy, ox] = P[ey, ex]
    for a, ax in ((hu, 1), (hv, 0)):  # central differences, one sided where the atlas jumps to another part of the body
        Hf = np.roll(H, -1, ax) - H; Hb = H - np.roll(H, 1, ax); jf = np.linalg.norm(np.roll(Pg, -1, ax) - Pg, axis=2) > .004; jb = np.roll(jf, 1, ax); wf = (~jf).astype(np.float32); wb = (~jb).astype(np.float32); a[:] = (Hf * wf + Hb * wb) / np.maximum(wf + wb, 1)
    # texels per metre from the position map: gradient lengths of u and v
    du = q['DU'][np.maximum(q['ID'], 0)]; dv = q['DV'][np.maximum(q['ID'], 0)]; g11 = (du * du).sum(2); g22 = (dv * dv).sum(2); g12 = (du * dv).sum(2); det = np.maximum(g11 * g22 - g12 ** 2, 1e-18); t = np.sqrt(np.maximum(g22, g11) / det); t[~M] = 0; t = grow(np.minimum(t, 1 / 1.2e-4)); return -hu * t * RELIEF, -hv * t * RELIEF
nx, ny = slopes(); print('slope rms', float(np.sqrt((nx[M] ** 2 + ny[M] ** 2).mean())))
c = np.zeros((S, S, 3), np.float32); c[M] = q['coat'] * (.55 + .45 * q['cav'][:, None]) * 1.117; c = grow(c); r = np.zeros((S, S), np.float32); r[M] = q['rough']; r = grow(r)
_, (iy, ix) = distance_transform_edt(np.abs(c).sum(2) == 0, return_indices=True); c = c[iy, ix]; r = r[iy, ix]
def half(a): return (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) * .25
s = S; toks = [(c, nx, ny, r)]
while s >= 1024:
    c, nx, ny, r = toks[-1]; l = 1 / np.sqrt(1 + nx * nx + ny * ny); Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255 + .5).astype(np.uint8)).save(f'{OUT}/coat-{s}.png'); Image.fromarray((np.stack([nx * l * .5 + .5, ny * l * .5 + .5, r], 2).clip(0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/relief-{s}.png')
    toks.append(tuple(half(a) for a in (c, nx, ny, r))); s //= 2
for s in (1024, 2048, 4096):  # what the game loads
    if s > S: continue
    if s > 1024: Image.open(f'{OUT}/coat-{s}.png').save(f'{OUT}/coral-coat-{s}.webp', quality=86, method=6)
    Image.open(f'{OUT}/relief-{s}.png').save(f'{OUT}/coral-relief-{s}.jpg', quality=86, subsampling=0, optimize=True)
print('maps in', OUT)
Image.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../assets/panther-color.webp')).convert('RGB').resize((1024, 1024), Image.LANCZOS).save(f'{OUT}/coral-hair-1024.webp', quality=90, method=6)
