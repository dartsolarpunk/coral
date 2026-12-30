#!/usr/bin/env python3
"""Coral's dense sculpt. Every texel of a 4096 atlas is one sculpted point (about ten million on her left half, mirrored to the right).
Anatomy (tendons, skin folds, nose leather, whisker beds) and about ten million hairs in locks are laid over the body that tools/bake-panther.py made.
  python3 tools/sculpt/sculpt.py [size=4096] [out=/tmp/coral-sculpt]
Writes <out>/sculpt.npz: P, N, h (height above the game mesh, m), coat (linear), rough, cav, mask. export.py turns it into the game's maps."""
import sys, os, json, struct, subprocess, ctypes, time, re
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE)); S = int(sys.argv[1]) if len(sys.argv) > 1 else 4096; OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/coral-sculpt'; os.makedirs(OUT, exist_ok=True); t0 = time.time()
def say(*a): print('%5.1fs' % (time.time() - t0), *a, flush=True)
SO = OUT + '/strands.so'; CPP = HERE + '/strands.cpp'
if not os.path.exists(SO) or os.path.getmtime(SO) < os.path.getmtime(CPP): subprocess.check_call(['g++', '-O3', '-march=native', '-fopenmp', '-ffast-math', '-shared', '-fPIC', '-o', SO, CPP])
lib = ctypes.CDLL(SO); lib.strands.restype = ctypes.c_long; ptr = lambda a: a.ctypes.data_as(ctypes.c_void_p); f32 = lambda a: np.ascontiguousarray(a, np.float32); cf = ctypes.c_float

# ---- the game's model
def load(p=ROOT + '/assets/panther.bin'):
    b = open(p, 'rb').read(); jl = struct.unpack('<I', b[4:8])[0]; h = json.loads(b[8:8 + jl]); base = 8 + jl; out = {'bones': h['bones']}
    for m in h['meshes']:
        n = m['nv']; g = lambda o, t, c: np.frombuffer(b, t, c, base + o); lo, hi = np.array(m['lo']), np.array(m['hi']); P = lo + g(m['pos'], '<u2', n * 3).reshape(-1, 3) / 65535 * (hi - lo); o = g(m['nor'], '<i2', n * 2).reshape(-1, 2) / 32767; z = 1 - abs(o).sum(1); t = np.maximum(-z, 0); N = np.c_[o + np.where(o >= 0, -t[:, None], t[:, None]), z]; N /= np.linalg.norm(N, axis=1)[:, None]
        d = dict(P=P, N=N, I=g(m['idx'], '<u2', m['ni']).reshape(-1, 3).astype(int), si=g(m['si'], 'u1', n * 4).reshape(-1, 4), sw=g(m['sw'], 'u1', n * 4).reshape(-1, 4) / 255.)
        if 'uv' in m: d['uv'] = g(m['uv'], '<u2', n * 2).reshape(-1, 2) / 65535
        if 'ao' in m: d['ao'] = g(m['ao'], 'u1', n) / 255
        out[m['name']] = d
    return out
G = load(); L = G['lod0']; I = L['I'][L['P'][L['I']][:, :, 0].mean(1) > 0]; I = I[np.argsort(L['P'][I][:, :, 0].mean(1), kind='stable')];  # a hidden strip in the groin shares texels with the thigh: the outer one is drawn last and wins
TP = f32(L['P'][I]); TN = f32(L['N'][I]); UV = f32(L['uv'][I]); nt = len(I)
src = open(ROOT + '/src/panther/skeleton.js').read().replace("import * as THREE from 'three';", '').replace('export ', '') + ';console.log(JSON.stringify(BONES))'; BB = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', src])); B = {b[0]: np.array(b[2:5], float) for b in BB}
def bone_len(n):
    if n.startswith('tail'): return .020 if int(n[4:]) > 8 else .0145
    for r, v in ((r'^(head|brow|lip|lid|eye)', .0068), (r'^(jaw|tongue)', .0062), (r'^ear', .0048), (r'^neck', .0165), (r'^(chest|spine|hips)', .0150), (r'^(scapula|humerus|femur)', .0135), (r'^(radius|tibia)', .0098), (r'^(carpus|tarsus)', .0070), (r'^([fh]\d|dew|.*Toe)', .0046)):
        if re.match(r, n): return v
    return .013
BL = np.array([bone_len(b[0]) for b in BB]); PAW = np.array([bool(re.match(r'^([fh]\d|dew|.*Toe|carpus|tarsus)', b[0])) for b in BB], float); vlen = (BL[L['si']] * L['sw']).sum(1) / L['sw'].sum(1); vpaw = (PAW[L['si']] * L['sw']).sum(1) / L['sw'].sum(1)
oP = np.zeros((S, S, 3), np.float32); oN = np.zeros((S, S, 3), np.float32); ID = np.full((S, S), -1, np.int32); lib.raster(S, nt, ptr(UV), ptr(TP), ptr(TN), ptr(oP), ptr(oN), ptr(ID))
X3 = np.zeros((S, S, 3), np.float32); d_ = np.zeros((S, S, 3), np.float32); i2 = np.full((S, S), -1, np.int32); lib.raster(S, nt, ptr(UV), ptr(f32(np.stack([vlen, vpaw, L['ao']], 1)[I])), ptr(TN), ptr(X3), ptr(d_), ptr(i2)); del d_, i2
M = ID >= 0; P = oP[M].copy(); N = oN[M].copy(); LEN, PAWW, AO = X3[M].T.copy(); del X3; n = len(P); x, y, z = P.T; say(n, 'sculpt points on the left half')
coat = np.asarray(Image.open(ROOT + '/assets/panther-color.webp').convert('RGB').resize((S, S), Image.LANCZOS)).astype(np.float32) / 255; C = coat[M]; del coat
ss = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
def noise(p, f, seed=0):
    """Smooth 3D value noise, -1..1."""
    rng = np.random.default_rng(seed); T = rng.random(4096).astype(np.float32); q = p * f + 517.3 + seed * 3.7; i = np.floor(q).astype(np.int32); t = q - i; t = t * t * (3 - 2 * t); r = np.zeros(len(p), np.float32); H = lambda a, b, c: T[(a * 73856093 ^ b * 19349663 ^ c * 83492791) & 4095]
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1): r += H(i[:, 0] + a, i[:, 1] + b, i[:, 2] + c) * (t[:, 0] if a else 1 - t[:, 0]) * (t[:, 1] if b else 1 - t[:, 1]) * (t[:, 2] if c else 1 - t[:, 2])
    return r * 2 - 1
def cells(p, f, seed=5):
    """Distance to the nearest and second nearest of jittered points: pebbled leather."""
    rng = np.random.default_rng(seed); T = rng.random((4096, 3)).astype(np.float32); q = p * f + 300; i = np.floor(q).astype(np.int32); d1 = np.full(len(p), 9., np.float32); d2 = d1.copy()
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            for c in (-1, 0, 1): j = i + [a, b, c]; o = T[(j[:, 0] * 73856093 ^ j[:, 1] * 19349663 ^ j[:, 2] * 83492791) & 4095]; d = np.linalg.norm(j + o - q, axis=1); d2 = np.where(d < d1, d1, np.minimum(d2, d)); d1 = np.minimum(d1, d)
    return d1, d2

# ---- anatomy: heights in metres
V = L['P'][L['P'][:, 0] > 0]; VN = L['N'][L['P'][:, 0] > 0]; tree = cKDTree(V)
def side(pts):  # (z, y) on the side view -> outermost skin point
    o = []
    for zz, yy in pts: d = np.hypot(V[:, 2] - zz, V[:, 1] - yy); k = np.nonzero((d < .014) & (VN[:, 0] > .1))[0]; o.append(V[k[np.argmax(V[k, 0])]] if len(k) else V[np.argmin(d + (VN[:, 0] < 0))]); o[-1] = np.array([o[-1][0], yy, zz])
    return np.array(o)
NW = .92   # as in bake-panther.py
def snap(pts): return V[tree.query(np.asarray(pts, float))[1]]
A = np.zeros(n, np.float32); MUSCLE = .9
cloud = cKDTree(P[::23]); cloudN = N[::23]; cloudP = P[::23]
def line(pts, w, amp, taper=True, belly=0.):
    """Ridge (amp > 0) or groove along a curve on the skin. belly: soft swelling of the masses on both sides."""
    from scipy.interpolate import PchipInterpolator
    from scipy.ndimage import gaussian_filter1d
    pts = np.asarray(pts, float); t = np.linspace(0, 1, len(pts)); m = max(24, int(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum() / (w * .25))); u = np.linspace(0, 1, m); Q = gaussian_filter1d(PchipInterpolator(t, pts)(u), 2, axis=0, mode='nearest'); j = cloud.query(Q, k=8)[1]; off = ((Q[:, None] - cloudP[j]) * cloudN[j]).sum(2).mean(1); Q = gaussian_filter1d(Q - off[:, None] * cloudN[j].mean(1), 3, axis=0, mode='nearest')  # slide the smooth curve onto the skin
    R_ = 3 * w * (2.2 if belly else 1); k = np.nonzero(((P > Q.min(0) - R_) & (P < Q.max(0) + R_)).all(1))[0]
    if not len(k): return
    d, j = cKDTree(Q).query(P[k], distance_upper_bound=R_); ok = np.isfinite(d); k, j = k[ok], j[ok]; v = P[k] - Q[j]; Tg = np.gradient(Q, axis=0); Tg /= np.linalg.norm(Tg, axis=1)[:, None]; inner = (j > 0) & (j < m - 1); al = (v * Tg[j]).sum(1); v -= Tg[j] * (al * inner)[:, None]; nd = (v * N[k]).sum(1); d2 = (v * v).sum(1) - np.minimum(nd ** 2, w * w * .5); uu = np.clip(u[j] + al * inner / max(w * .25 * m, 1e-6), .001, .999); e = np.sin(np.pi * uu) ** .7 if taper else 1.
    A[k] += amp * e * (np.exp(-d2 / w ** 2) - belly * (np.exp(-d2 / (2.4 * w) ** 2)))
for p_, w, a in (
    ([(.255, .755), (.33, .67), (.405, .575)], .010, .0016), ([(.300, .655), (.333, .56), (.350, .49)], .0075, -.0026), ([(.165, .67), (.200, .55), (.250, .45)], .0095, -.0024), ([(.235, .64), (.268, .53), (.285, .45)], .0065, -.0018),  # scapula, deltoid, triceps
    ([(.66, .635), (.53, .595), (.43, .55)], .0085, -.0022), ([(.645, .705), (.52, .670), (.43, .635)], .0085, -.0017),  # neck straps
    ([(.205, .60), (.05, .555), (-.12, .590), (-.25, .66)], .013, -.0015), ([(-.205, .62), (-.262, .545), (-.300, .495)], .013, -.0030), ([(-.235, .60), (-.285, .535)], .008, -.0014),  # back edge, flank folds
    ([(-.425, .69), (-.405, .56), (-.365, .45)], .011, -.0024), ([(-.50, .63), (-.495, .50), (-.445, .40)], .0095, -.0024), ([(-.34, .69), (-.305, .56), (-.285, .47)], .011, -.0019),  # thigh
    ([(-.36, .385), (-.46, .305), (-.525, .25)], .0072, -.0018), ([(-.49, .335), (-.545, .27), (-.567, .235)], .0052, .0018), ([(-.52, .30), (-.555, .25)], .0045, -.0016),  # calf, Achilles
    ([(.305, .385), (.318, .27), (.327, .17)], .0052, -.0015), ([(.282, .375), (.297, .27), (.303, .17)], .0050, -.0014), ([(.33, .37), (.340, .28), (.338, .18)], .0045, -.0011), ([(.32, .40), (.309, .33), (.322, .25), (.314, .19)], .0024, .0008)): line(side(p_), w * 1.9, a * MUSCLE, belly=.55 if a < 0 else 0.)
for q in range(8): z0 = .175 - q * .046; line(side([(z0, .675), (z0 + .004, .60), (z0 + .030, .515)]), .0130, .0010)  # ribs under the coat
for q, z0 in enumerate((.625, .592, .556, .515)): line([(.012, .80, z0), (.055, .765, z0 + .010), (.080, .70, z0 + .018), (.075, .64, z0 + .022)], .0060, -.0006)  # loose skin on the nape
for s_, c_ in (('f', 'carpus'), ('h', 'tarsus')):  # tendons fan out to the toes; skin creases over each joint
    for q in range(1, 5): a, b, c = B['%s%daL' % (s_, q)], B['%s%dbL' % (s_, q)], B[c_ + 'L']; up = np.array([0, .035, .004]); line([c * [1, 0, 1] + [(a[0] - c[0]) * .35, .115 if s_ == 'f' else .12, .022], (a + c * [1, 0, 1] + [0, .05, .02]) / 2 + up * .7, a + up * .75, b + up * .5], .0036, .0014)
    for q in range(1, 5):
        b = B['%s%dbL' % (s_, q)]
        for k in range(3): zz = b[2] - .004 + k * .0042; line([(b[0] - .009, b[1] + .012, zz), (b[0], b[1] + .022, zz + .001), (b[0] + .009, b[1] + .012, zz)], .0012, -.00055)
for k in range(4): line([(.085, .150 + k * .009, .350 - k * .002), (.110, .149 + k * .009, .356 - k * .002), (.135, .150 + k * .009, .345 - k * .002)], .0026, -.0005)  # wrist folds
# head
EYE = B['eyeL']; GZ = np.array([.32, 0., 1.]); GZ /= np.linalg.norm(GZ); re_ = np.linalg.norm(P - EYE, axis=1); fr = ((P - EYE) @ GZ > -.004) & (z > .79); rad = np.hypot(re_, 0); ang = np.arctan2(y - EYE[1], (P - EYE) @ np.array([.92, 0, -.39]))
A += fr * .00050 * np.sin((re_ - .0205) * 2 * np.pi / .0040) * ss(.0195, .0215, re_) * ss(.036, .026, re_) * (.55 + .45 * np.cos(ang * 2 + .4)); A += fr * .0011 * np.exp(-((re_ - .0212) / .0016) ** 2)  # lids and the folds round them
line([(.066, .736, .838), (.082, .730, .800), (.092, .732, .755)], .0075, .0014); line([(.040, .735, .905), (.055, .716, .890), (.063, .694, .877), (.060, .676, .862)], .0050, -.0014); line([(.026, .796, .876), (.052, .8005, .853), (.076, .794, .812)], .0060, .0018)
line([(.024, .7830, .8820), (.044, .7890, .8700), (.066, .7850, .8400), (.080, .776, .815)], .0030, -.0017); line([(.0060, .788, .884), (.0085, .804, .866), (.0070, .824, .830), (.0050, .836, .79)], .0038, -.0011); line([(.0170, .797, .878), (.0215, .812, .858), (.0190, .828, .820)], .0034, -.0011)   # crease over the lid, the frown between the brows
line([(.0315, .7580, .8850), (.0285, .7450, .9030), (.0280, .7300, .9200)], .0030, -.0017); line([(.034, .7500, .8850), (.050, .7435, .8740), (.068, .7500, .8480)], .0034, -.0011)   # tear line beside the nose, fold under the eye
for q in range(6): y0 = .806 + q * .0062; zz = .866 - q * .011; line([(.004, y0, zz), (.017, y0 + .0022 * (-1) ** q, zz - .002), (.031, y0 - .0015, zz - .008), (.047, y0 - .004, zz - .020)], .0036, -.00042 * (1 + .6 * (-1) ** q))   # folds of the forehead
for q in range(4): y0 = .7015 - q * .0062; line([(.024, y0 + .0015, .950), (.040, y0, .936), (.050, y0 - .001, .910), (.053, y0 - .0025, .885)], .0017, -.0008)   # furrows between the rows of whiskers  # cheekbone, whisker-bed edge, brow, furrow
for q in range(5): zz = .944 - q * .0085; line([(.0015, .7540 + q * .0035, zz), (.010, .7520 + q * .0035, zz - .001), (.022, .7430 + q * .0035, zz - .004)], .0019, -.00025)  # wrinkles over the nose
line([(.010, .640, .944), (.030, .643, .925), (.040, .650, .890)], .0032, -.0009)
beds = []
for row, (y0, nn) in enumerate(((.6985, 6), (.6910, 7), (.6840, 6), (.7050, 4), (.6785, 5))):
    for j in range(nn): z0 = .9360 - .0098 * j - .003 * (row % 2); beds.append((np.interp(z0, [.86, .88, .905, .92, .935], [.050, .0510, .0515, .0490, .0420]), y0 - .001 * j, z0))
beds = snap(beds); db = cKDTree(beds).query(P, distance_upper_bound=.006)[0]; db = np.where(np.isfinite(db), db, 1.); A += .00036 * np.exp(-((db - .0016) / .0010) ** 2) - .00055 * np.exp(-(db / .0007) ** 2)
def seg(a, b): a, b = np.array(a), np.array(b); d = b - a; q = np.clip((P - a) @ d / (d @ d), 0, 1); return np.linalg.norm(P - a - q[:, None] * d, axis=1)
nostril = np.minimum(seg((.0095 * NW, .7110, .9665), (.0170 * NW, .7150, .9630)), seg((.0170 * NW, .7150, .9630), (.0222 * NW, .7183, .9575))); hw = NW * np.interp(y, [.7025, .7045, .7090, .7150, .7200, .7250, .7285, .7310, .7325], [.0004, .0050, .0125, .0205, .0270, .0290, .0270, .0190, .0004]); leather = ss(1.05, .95, x / hw) * ss(.938, .946, z) * ((y > .7025) & (y < .7325))  # as noseleather() in bake-panther.py
# bare skin: nose, pads, lips, mouth, lid rims
lum = C.max(1); red = C[:, 0] > C[:, 2]; earin = (z < .76) & (y > .77) & (lum < .52); bare = np.maximum(red, ss(.56, .47, lum) * ~earin).astype(np.float32); inn = leather; bare = np.maximum(bare, inn); hole = ss(.0066, .0036, nostril); nose = bare * (z > .938) * (y > .700) * (1 - hole); pads = bare * ((y < .04)) * ~red
for w_, f_, a_ in ((nose, 820, .00020), (pads, 560, .00030)):
    k = np.nonzero(w_ > .02)[0]
    if len(k): d1, d2 = cells(P[k], f_); A[k] += w_[k] * a_ * (np.clip((d2 - d1) * 2.2, 0, 1) - .5)
A += .00045 * noise(P, 42, 1) + .00018 * noise(P, 120, 2); k = np.nonzero(red)[0]; A[k] += .00022 * noise(P[k], 420, 3); say('anatomy', A.min(), A.max())

# ---- the coat
leg = np.clip((.50 - y) / .14, 0, 1) * np.clip((z + .62) / .03, 0, 1); F = np.stack([np.zeros(n), -.25 - leg * 1.6, -1 + leg * .75], 1)
hd = ss(.72, .82, z); nz_ = np.array([0, .712, .975]); fd = P - nz_; fd /= np.linalg.norm(fd, axis=1)[:, None] + 1e-6; F = F * (1 - hd)[:, None] + (fd * [1.25, 1., 1.] + [0, -.10, 0]) * hd[:, None]
paw = ss(.35, .8, PAWW); F += (paw * ss(.10, .05, y))[:, None] * np.array([0, .9, 2.3]); ear = np.zeros(n, np.float32); k = np.nonzero((y > .765) & (x > .04) & (z > .65) & (z < .78))[0]; ew = ((np.isin(L['si'], [G['bones'].index(b) for b in ('earL', 'earTipL')]) * L['sw']).sum(1) / L['sw'].sum(1))[L['P'][:, 0] > 0]; dd, jj = tree.query(P[k], k=6, workers=-1); ww = 1 / (dd + 1e-3); ear[k] = ss(.35, .85, (ew[jj] * ww).sum(1) / ww.sum(1)); F = F * (1 - ear)[:, None] + np.array([.35, 1., -.25]) * ear[:, None]
F -= N * (F * N).sum(1)[:, None]; F /= np.linalg.norm(F, axis=1)[:, None] + 1e-9
ln = LEN * (1 - bare) * (.25 + .75 * ss(.02, .16, np.linalg.norm(P - nz_, axis=1))) * ss(.0185, .029, re_) * (.35 + .65 * ss(.15, .45, AO)); ln[bare > .5] = 0; ln *= 1 + .25 * ((np.abs(z) < .35) & (N[:, 1] < -.4) & (y > .3))
FL = np.zeros((S, S, 3), np.float32); FL[M] = F; LN = np.zeros((S, S), np.float32); LN[M] = ln; NZ = np.zeros((S, S, 2), np.float32); NZ[M, 0] = noise(P, 26, 7) * .8 + noise(P, 70, 8) * .5; H = np.full((S, S), -1., np.float32); T = np.full((S, S), .62, np.float32); R = np.full((S, S), -1, np.int32); K = np.zeros((S, S), np.float32); say('groomed')
dens = (S / 4096) ** 2; cnt = lib.strands(S, ptr(ID), ptr(oP), ptr(oN), nt, ptr(UV), ptr(TP), ptr(FL), ptr(LN), ptr(NZ), cf(4.6), int(max(8, 95 * dens)), cf(1.25), ptr(H), ptr(T), ptr(R), ptr(K), ctypes.c_uint64(88172645463325252)); say('%.1f million hairs' % (cnt / 1e6))
h = np.maximum(H[M], 0); r = R[M]; t = T[M]; s = K[M]; full = np.zeros((S, S, 3), np.float32); full[M] = C ** 2.2; root = np.where(r >= 0, r, np.nonzero(M.ravel())[0]); c = full.reshape(-1, 3)[root]; under = (r < 0) & (ln > .0004); tone = np.where(ln > .0004, np.where(under, .80 - .30 * ss(.003, .010, ln), 1 + (t * (.80 + .28 * s) - 1) * (.6 + .4 * ss(.003, .010, ln))), 1.); c = c * tone[:, None]
c += (np.array([.02, .06, .08]) * (np.clip(s - .75, 0, 1) * 1.2)[:, None]) * (r >= 0)[:, None] * c.max(1)[:, None]  # sun-bleached tips
drift = 1 + .10 * noise(P, 9, 21) + .07 * noise(P, 31, 22); c *= drift[:, None]; dots = np.exp(-(db / .0011) ** 2) * .75; c *= (1 - dots)[:, None]
k = np.nonzero(nose > .02)[0]; d1, d2 = cells(P[k], 820); c[k] *= (.72 + .55 * np.clip((d2 - d1) * 2, 0, 1))[:, None]; k = np.nonzero(pads > .02)[0]; d1, d2 = cells(P[k], 560); c[k] *= (.72 + .5 * np.clip((d2 - d1) * 2, 0, 1))[:, None]
ink = np.array([.004, .010, .030]); w_ = np.maximum(ss(.0060, .0034, nostril), ss(.0042, .0022, x) * ss(.948, .956, z) * ss(.662, .667, y) * ss(.716, .708, y) * .85); blue = inn * (C[:, 1] > .36); c = c * (1 - blue)[:, None] + np.array([.010, .011, .015]) * blue[:, None]; c = c * (1 - w_)[:, None] + ink * w_[:, None]  # nostril and lip groove
# cavity from the finished relief
hh = np.zeros((S, S), np.float32); hh[M] = A + h * .8; m = M.astype(np.float32); bl = lambda a, q: (gaussian_filter(a * m, q) / np.maximum(gaussian_filter(m, q), 1e-3))[M]; q = S / 4096; cav = np.clip(1 + (hh[M] - bl(hh, 5 * q)) / .0010 * .30, .35, 1.12) * np.clip(1 + (bl(hh, 3 * q) - bl(hh, 26 * q)) / .0016 * .25, .55, 1.10)
rough = np.where(ln > .0004, .60 - .10 * np.clip(s, 0, 1) + .10 * (1 - np.clip(cav, 0, 1)), .55); rough = np.where(nose > .3, .30, rough); rough = np.where(pads > .3, .62, rough); rough = np.where(red, .28, rough); say('shaded')
e1, e2 = TP[:, 1] - TP[:, 0], TP[:, 2] - TP[:, 0]; u1, u2 = (UV[:, 1] - UV[:, 0]) * S, (UV[:, 2] - UV[:, 0]) * S; D = u1[:, 0] * u2[:, 1] - u1[:, 1] * u2[:, 0]; D = np.where(np.abs(D) < 1e-9, 1e-9, D)[:, None]  # metres per texel along u and v, per triangle
np.savez(OUT + '/sculpt.npz', DU=f32((e1 * u2[:, 1:] - e2 * u1[:, 1:]) / D), DV=f32((e2 * u1[:, :1] - e1 * u2[:, :1]) / D), S=S, mask=M, P=oP, N=oN, ID=ID, A=(lambda a: (a.__setitem__(M, A), a)[1])(np.zeros((S, S), np.float32)), h=(lambda a: (a.__setitem__(M, h), a)[1])(np.zeros((S, S), np.float32)), coat=np.clip(c, 0, 1).astype(np.float32), cav=cav.astype(np.float32), rough=rough.astype(np.float32), furry=(ln > .0004)); say('saved')
