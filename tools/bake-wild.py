#!/usr/bin/env python3
"""Sculpts the wild animals (boar, dragon lizard, eagle, falcon) from code: signed-distance muscles -> marching cubes -> decimated levels
of detail -> skin weights, baked shade and colour per vertex -> hair tufts and feathers -> assets/wild-<name>.bin
Usage: python3 tools/bake-wild.py [boar|dragon|eagle|falcon ...]     needs numpy, scipy, scikit-image, fast-simplification"""
import sys, os, json, struct
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from skimage.measure import marching_cubes
import fast_simplification
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = lambda *v: np.array(v, float)
def nrm(v): v = np.asarray(v, float); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): return a + (b - a) * (t[..., None] if np.ndim(t) and np.ndim(a) != np.ndim(t) else t)
def hexc(h): h = h.lstrip('#'); c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]); return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
def noise(p, f, seed=0):
    """smooth value noise -1..1 at points p (n,3)"""
    r = np.random.RandomState(seed).rand(32, 32, 32) * 2 - 1; return map_coordinates(r, (np.asarray(p) * f).T % 32, order=1, mode='grid-wrap') * 1.4

class Sculpt:
    """Prims are tubes with an elliptic, changing cross section. Each carries the bones it moves with at its two ends."""
    def __init__(s, lo, hi, step):
        s.lo = A(*lo); s.step = step; s.n = np.ceil((A(*hi) - s.lo) / step).astype(int) + 1; s.F = np.full(s.n, 1.0, np.float32); s.prims = []; s.bones = []
    def bone(s, name, parent, p, mirror=False):
        if mirror: s.bone(name + 'L', parent[0] if isinstance(parent, tuple) else parent, p); q = A(*p); q[0] *= -1; s.bone(name + 'R', parent[1] if isinstance(parent, tuple) else parent, q)
        else: s.bones.append((name, parent, A(*p)))
    def idx(s, n): return [b[0] for b in s.bones].index(n)
    def pos(s, n): return s.bones[s.idx(n)][2]
    @staticmethod
    def dist(P, pr):
        a, b, ra, rb, H = pr['a'], pr['b'], pr['ra'], pr['rb'], pr['H']; d = b - a; L = np.linalg.norm(d) + 1e-9; w = d / L; u = H - w * np.dot(H, w); u = u / (np.linalg.norm(u) + 1e-9); v = np.cross(w, u); q = P - a; z = q @ w; t = np.clip(z / L, 0, 1); ru = ra[0] + (rb[0] - ra[0]) * t; rv = ra[1] + (rb[1] - ra[1]) * t; e = z - t * L; rm = np.minimum(ru, rv)
        k = np.sqrt((q @ u / ru) ** 2 + (q @ v / rv) ** 2 + (e / (rm * pr['cap'])) ** 2); return (k - 1) * rm, t
    def tube(s, pts, radii, bones, k=.03, hint=(1, 0, 0), cap=1., op=1, mirror=True, tag=''):
        """pts: list of points. radii: per point r or (r across hint, r other). bones: per point bone name (use * for L/R)."""
        pts = [A(*p) for p in pts]; R = [(r, r) if np.isscalar(r) else r for r in radii]
        if isinstance(bones, str): bones = [bones] * len(pts)
        sides = [1, -1] if mirror and max(abs(p[0]) for p in pts) > 1e-6 else [1]
        for sd in sides:
            M = A(sd, 1, 1); nm = [b.replace('*', 'L' if sd > 0 else 'R') for b in bones]
            for i in range(len(pts) - 1):
                pr = dict(a=pts[i] * M, b=pts[i + 1] * M, ra=A(*R[i]), rb=A(*R[i + 1]), H=A(*hint), cap=cap, ba=nm[i], bb=nm[i + 1], op=op, tag=tag); s._add(pr, k)
                if op > 0: s.prims.append(pr)
    def ball(s, c, r, bone, k=.02, op=1, mirror=True, tag='', ax=(0, 0, 1), hint=(1, 0, 0)):
        """ellipsoid r = (hint, third, along ax)"""
        r = (r, r, r) if np.isscalar(r) else r; e = nrm(A(*ax)) * 1e-4; c = A(*c); s.tube([c - e, c + e], [(r[0], r[1])] * 2, bone, k, hint, cap=r[2] / min(r[0], r[1]), op=op, mirror=mirror, tag=tag)
    def _add(s, pr, k):
        m = max(pr['ra'].max(), pr['rb'].max()) * max(1, pr['cap']) + k + .02; lo = np.minimum(pr['a'], pr['b']) - m; hi = np.maximum(pr['a'], pr['b']) + m
        i0 = np.clip(((lo - s.lo) / s.step).astype(int), 0, s.n); i1 = np.clip(((hi - s.lo) / s.step).astype(int) + 1, 0, s.n)
        if (i1 <= i0).any(): return
        ax = [s.lo[i] + np.arange(i0[i], i1[i]) * s.step for i in range(3)]; G = np.stack(np.meshgrid(*ax, indexing='ij'), -1); d, _ = s.dist(G, pr); sl = tuple(slice(i0[i], i1[i]) for i in range(3)); f = s.F[sl]
        if pr['op'] > 0: h = np.maximum(k - np.abs(f - d), 0) / k; s.F[sl] = np.minimum(f, d) - h * h * k * .25
        else: d = -d; h = np.maximum(k - np.abs(f - d), 0) / k; s.F[sl] = np.maximum(f, d) + h * h * k * .25
    def sample(s, P): return map_coordinates(s.F, ((P - s.lo) / s.step).T, order=1, mode='nearest')
    def normal(s, P, e=None): e = e or s.step * 1.2; return nrm(np.stack([s.sample(P + np.eye(3)[i] * e) - s.sample(P - np.eye(3)[i] * e) for i in range(3)], 1))
    def ao(s, P, N):
        o = np.zeros(len(P))
        for d, w in ((.02, .3), (.05, .3), (.10, .25), (.18, .15)): o += w * np.clip(1 - s.sample(P + N * d) / d, 0, 1)
        g = np.clip(.5 + .5 * N[:, 1], 0, 1); return np.clip(1 - .85 * o, .12, 1) * (.72 + .28 * g)
    def weights(s, P, soft):
        nb = len(s.bones); W = np.zeros((len(P), nb)); ix = {b[0]: i for i, b in enumerate(s.bones)}
        for pr in s.prims:
            d, t = s.dist(P, pr); r = float(min(pr['ra'].min(), pr['rb'].min())); w = np.exp(-np.maximum(d, 0) / (soft * (r + .015))); t = ss(.15, .85, t) if pr['ba'] != pr['bb'] else t; W[:, ix[pr['ba']]] = np.maximum(W[:, ix[pr['ba']]], w * (1 - t)); W[:, ix[pr['bb']]] = np.maximum(W[:, ix[pr['bb']]], w * t)
        W = W ** 1.6; return W / W.sum(1, keepdims=True)
    def mesh(s, tris):
        v, f, _, _ = marching_cubes(s.F, 0); v = v * s.step + s.lo; out = []
        f = biggest(v, f)
        for n in tris:
            q, g = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int32), target_reduction=float(np.clip(1 - n / len(f), 0, .999)), agg=4); q = q.astype(float)
            for _ in range(2): q -= s.normal(q) * s.sample(q)[:, None] * .9       # back onto the sculpted surface
            out.append((q, orient(q, s.normal(q), g)))
        print('  sculpt %d triangles ->' % len(f), [len(g) for _, g in out]); return out
def biggest(v, f):
    import scipy.sparse as sp; from scipy.sparse.csgraph import connected_components as cc
    g = sp.coo_matrix((np.ones(len(f) * 3), (np.r_[f[:, 0], f[:, 1], f[:, 2]], np.r_[f[:, 1], f[:, 2], f[:, 0]])), shape=(len(v), len(v))); _, l = cc(g, False); k = np.bincount(l[f[:, 0]]).argmax(); return f[l[f[:, 0]] == k]
def smooth(f, W, n, k=.5):
    import scipy.sparse as sp
    m = len(W); i = np.r_[f[:, 0], f[:, 1], f[:, 2], f[:, 1], f[:, 2], f[:, 0]]; j = np.r_[f[:, 1], f[:, 2], f[:, 0], f[:, 0], f[:, 1], f[:, 2]]; g = sp.csr_matrix((np.ones(len(i)), (i, j)), (m, m)); g.data[:] = 1; g = sp.diags(1 / np.maximum(np.asarray(g.sum(1)).ravel(), 1)) @ g
    for _ in range(n): W = W * (1 - k) + (g @ W) * k
    return W

# mat: 0 hide, 1 bare skin, 2 horn (tusk, hoof, claw, beak), 3 eye, 4 hair card, 5 feather card, 6 body feathers
class Mesh:
    def __init__(m): m.P = []; m.N = []; m.W = []; m.C = []; m.X = []; m.V = []; m.I = []; m.k = 0
    def add(m, P, N, W, C, ao, mat, uv=None, f=None, piv=None):
        n = len(P); P = np.asarray(P, float); m.P.append(P); m.N.append(np.broadcast_to(N, (n, 3))); m.W.append(np.broadcast_to(W, (n, np.shape(W)[-1]))); m.C.append(np.concatenate([np.broadcast_to(C, (n, 3)), np.broadcast_to(np.reshape(ao, (-1, 1)), (n, 1))], 1))
        uv = np.zeros((n, 2)) if uv is None else uv; m.X.append(np.concatenate([np.broadcast_to(np.reshape(mat, (-1, 1)), (n, 1)), uv, np.zeros((n, 1))], 1)); m.V.append(np.zeros((n, 4)) if piv is None else np.broadcast_to(piv, (n, 4))); m.I.append(np.asarray(f) + m.k); m.k += n
    def blob(m, c, r, W, col, mat, seg=10, rows=7, ax=(0, 0, 1), ao=1., colf=None):
        ax = nrm(A(*ax)); u = nrm(np.cross(ax, [0, 1, 0]) if abs(ax[1]) < .9 else np.cross(ax, [1, 0, 0])); v = np.cross(ax, u); r = A(*((r,) * 3 if np.isscalar(r) else r)); P = []; N = []; C = []
        for i in range(rows + 1):
            a = np.pi * i / rows
            for j in range(seg): b = 2 * np.pi * j / seg; n = A(np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)); P.append(A(*c) + u * n[0] * r[0] + v * n[1] * r[1] + ax * n[2] * r[2]); N.append(nrm(u * n[0] / r[0] + v * n[1] / r[1] + ax * n[2] / r[2])); C.append(col if colf is None else colf(a))
        f = [(i * seg + j, (i + 1) * seg + j, (i + 1) * seg + (j + 1) % seg) for i in range(rows) for j in range(seg)] + [(i * seg + j, (i + 1) * seg + (j + 1) % seg, i * seg + (j + 1) % seg) for i in range(rows) for j in range(seg)]
        m.add(P, N, W, np.array(C), ao, mat, f=orient(np.array(P), np.array(N), np.array(f)))
    def horn(m, pts, r, W, cols, mat=2, seg=7, ao=1., flat=1.):
        """curved tapering spike through pts"""
        pts = np.array(pts, float); n = len(pts); T = nrm(np.gradient(pts, axis=0)); P = []; N = []; C = []; u = nrm(np.cross(T[0], [0.3, .9, .2])); L = np.linspace(0, 1, n)
        for i in range(n):
            u = nrm(u - T[i] * (u @ T[i])); v = np.cross(T[i], u); rr = np.interp(L[i], np.linspace(0, 1, len(r)), r)
            for j in range(seg): b = 2 * np.pi * j / seg; d = u * np.cos(b) + v * np.sin(b) * flat; P.append(pts[i] + d * rr); N.append(nrm(d)); C.append(mix(cols[0], cols[1], L[i]))
        f = [(i * seg + j, i * seg + (j + 1) % seg, (i + 1) * seg + j) for i in range(n - 1) for j in range(seg)] + [((i + 1) * seg + j, i * seg + (j + 1) % seg, (i + 1) * seg + (j + 1) % seg) for i in range(n - 1) for j in range(seg)]
        m.add(P, N, W, np.array(C), ao, mat, f=orient(np.array(P), np.array(N), np.array(f)))
def orient(P, N, f): g = np.cross(P[f[:, 1]] - P[f[:, 0]], P[f[:, 2]] - P[f[:, 0]]); s = (g * (N[f].mean(1))).sum(1) < 0; f = f.copy(); f[s] = f[s][:, ::-1]; return f

def export(name, bones, lods, extra=None):
    J = [b[0] for b in bones]; head = {'name': name, 'bones': [[b[0], b[1] or '', *[round(float(x), 5) for x in b[2]]] for b in bones], 'lods': [], **(extra or {})}; blob = b''
    def put(a): nonlocal blob; o = len(blob); blob += a.tobytes(); blob += b'\0' * (-len(blob) % 4); return o
    for m in lods:
        P = np.concatenate(m.P); N = nrm(np.concatenate(m.N)); W = np.concatenate(m.W); C = np.concatenate(m.C); X = np.concatenate(m.X); V = np.concatenate(m.V); I = np.concatenate(m.I); n = len(P); S = float(np.abs(P).max()) * 1.001
        k = np.argsort(-W, 1)[:, :4]; w = np.take_along_axis(W, k, 1); w = w / w.sum(1, keepdims=True); w8 = np.round(w * 255).astype(int); w8[:, 0] += 255 - w8.sum(1); k = np.where(w8 > 0, k, 0)
        assert n < 65536; e = dict(n=n, tris=len(I), scale=S); e['pos'] = put(np.concatenate([np.round(P / S * 32767), np.zeros((n, 1))], 1).astype('<i2')); e['nor'] = put(np.concatenate([np.round(N * 127), np.zeros((n, 1))], 1).astype('i1')); e['ski'] = put(k.astype('u1')); e['skw'] = put(w8.astype('u1'))
        c = np.clip(C, 0, 1); c[:, :3] = np.sqrt(c[:, :3]); e['col'] = put(np.round(c * 255).astype('u1')); x = X.copy(); x[:, 0] /= 255; e['aux'] = put(np.round(np.clip(x, 0, 1) * 255).astype('u1'))
        if np.abs(V).max() > 0: q = V.copy(); q[:, :3] /= S; q[:, 3] /= 4; e['piv'] = put(np.round(np.clip(q, -1, 1) * 32767).astype('<i2'))
        e['idx'] = put(I.astype('<u2').ravel()); head['lods'].append(e); print('  lod: %d vertices, %d triangles' % (n, len(I)))
    h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4); open('%s/assets/wild-%s.bin' % (ROOT, name), 'wb').write(struct.pack('<I', len(h)) + h + blob); print('  assets/wild-%s.bin %.0f KB' % (name, (len(h) + len(blob)) / 1024))
def one(s, b): w = np.zeros(len(s.bones)); w[s.idx(b)] = 1; return w

def tufts(m, s, P, N, f, W, col, ao, count, size, flow, dens, lift=.45, seed=3, wide=.5):
    """Hair cards scattered over the surface. size(p)->length, flow(p)->direction, dens(p)->0..1"""
    r = np.random.RandomState(seed); a = np.linalg.norm(np.cross(P[f[:, 1]] - P[f[:, 0]], P[f[:, 2]] - P[f[:, 0]]), axis=1); c = P[f].mean(1); a = a * dens(c, N[f].mean(1)); t = r.choice(len(f), count, p=a / a.sum()); b = r.rand(count, 2); b = np.where(b.sum(1, keepdims=True) > 1, 1 - b, b); bb = np.stack([1 - b.sum(1), b[:, 0], b[:, 1]], 1)
    q = (P[f[t]] * bb[..., None]).sum(1); n = nrm((N[f[t]] * bb[..., None]).sum(1)); w = (W[f[t]] * bb[..., None]).sum(1); cc = (col[f[t]] * bb[..., None]).sum(1); o = (ao[f[t]] * bb).sum(1); L = size(q) * (.7 + .6 * r.rand(count)); d = flow(q); d = nrm(d - n * (d * n).sum(1, keepdims=True)); lf = lift(q) if callable(lift) else lift; d2 = nrm(d + n * (np.reshape(lf, (-1, 1)) * (.6 + .8 * r.rand(count, 1)))); sd = nrm(np.cross(n, d) + n * (r.rand(count, 1) - .5) * 1.2); wd = L * wide
    tint = .92 + .22 * r.rand(count, 1); base = q - n * .004; bend = d * .25 * L[:, None] - n * .06 * L[:, None]
    X = np.stack([base - sd * wd[:, None] / 2, base + sd * wd[:, None] / 2, base + d2 * L[:, None] * .55 + sd * wd[:, None] * .5, base + d2 * L[:, None] * .55 - sd * wd[:, None] * .5, base + d2 * L[:, None] + bend + sd * wd[:, None] * .4, base + d2 * L[:, None] + bend - sd * wd[:, None] * .4], 1).reshape(-1, 3)
    uv = np.tile([[0, 0], [1, 0], [1, .55], [0, .55], [1, 1], [0, 1]], (count, 1)).astype(float); i = np.arange(count)[:, None] * 6; F = np.concatenate([i + np.array([[0, 1, 2]]), i + [[0, 2, 3]], i + [[3, 2, 4]], i + [[3, 4, 5]]]); rep = lambda v: np.repeat(v, 6, 0)
    root = np.tile([1., 1., 1.2, 1.2, 1.65, 1.65], count)[:, None]; m.add(X, rep(n), rep(w), np.clip(rep(cc * tint) * root, 0, 1), rep(np.minimum(1, o * 1.05)), 4, uv, F)

# ============================================================================================= boar
def boar():
    s = Sculpt((-.34, -.02, -.72), (.34, 1.02, .92), .0052); b = s.bone
    b('hips', None, (0, .66, -.40)); b('spine', 'hips', (0, .70, -.12)); b('chest', 'spine', (0, .70, .16)); b('neck', 'chest', (0, .70, .36)); b('head', 'neck', (0, .655, .49)); b('jaw', 'head', (0, .560, .515)); b('snout', 'head', (0, .505, .745)); b('tail1', 'hips', (0, .74, -.60)); b('tail2', 'tail1', (0, .62, -.655))
    b('ear', 'head', (.070, .745, .475), True); b('fA', 'chest', (.115, .56, .235), True); b('fB', ('fAL', 'fAR'), (.120, .420, .175), True); b('fC', ('fBL', 'fBR'), (.112, .225, .205), True); b('fD', ('fCL', 'fCR'), (.112, .085, .200), True)
    b('hA', 'hips', (.100, .60, -.395), True); b('hB', ('hAL', 'hAR'), (.132, .435, -.315), True); b('hC', ('hBL', 'hBR'), (.112, .265, -.490), True); b('hD', ('hCL', 'hCR'), (.112, .085, -.450), True)
    T = s.tube
    # trunk: deep chest and a high, narrow hump over the shoulders, tapering to a slim rump
    T([(0, .625, -.50), (0, .615, -.36), (0, .605, -.12), (0, .612, .10), (0, .632, .27), (0, .668, .40)], [(.105, .125), (.142, .162), (.162, .186), (.168, .214), (.150, .205), (.118, .152)], ['hips', 'hips', 'spine', 'chest', 'chest', 'neck'], .07, cap=.8)
    T([(0, .800, -.22), (0, .845, .06), (0, .855, .22), (0, .800, .40)], [(.050, .045), (.060, .058), (.056, .062), (.050, .055)], ['spine', 'chest', 'chest', 'neck'], .10)       # withers hump
    T([(.045, .720, -.52), (.055, .700, -.34)], [.070, .080], 'hips', .06); T([(.09, .47, -.05), (.085, .455, .12)], [.085, .09], ['spine', 'chest'], .08)                                  # rump, belly
    # shoulder and foreleg
    T([(.085, .76, .17), (.130, .600, .235), (.128, .455, .185)], [(.040, .075), (.062, .100), (.048, .070)], ['chest', 'fA*', 'fA*'], .06); T([(.125, .47, .165), (.120, .40, .180), (.112, .235, .205)], [(.040, .056), (.036, .044), (.027, .029)], ['fA*', 'fB*', 'fB*'], .025)
    T([(.112, .245, .207), (.112, .205, .207)], [.031, .029], ['fB*', 'fC*'], .012); T([(.112, .205, .205), (.112, .095, .200)], [(.0235, .0245), (.0215, .0235)], ['fC*', 'fC*'], .010); T([(.112, .095, .200), (.112, .052, .218)], [(.0275, .028), (.029, .031)], ['fC*', 'fD*'], .010)
    # hind leg: big ham, thin shank
    T([(.085, .66, -.42), (.125, .555, -.375), (.130, .435, -.340)], [(.066, .120), (.068, .130), (.046, .080)], ['hips', 'hA*', 'hA*'], .06); T([(.128, .46, -.33), (.122, .365, -.405), (.112, .285, -.478)], [(.042, .066), (.034, .046), (.024, .030)], ['hA*', 'hB*', 'hB*'], .03)
    T([(.112, .290, -.500), (.112, .250, -.488)], [.0265, .027], ['hB*', 'hC*'], .012); T([(.112, .255, -.485), (.112, .095, -.452)], [(.0235, .026), (.0215, .0235)], ['hC*', 'hC*'], .010); T([(.112, .095, -.452), (.112, .052, -.434)], [(.0265, .028), (.0285, .031)], ['hC*', 'hD*'], .010)
    for z, B in ((.206, 'fD*'), (-.446, 'hD*')):
        T([(.098, .050, z + .008), (.0955, .016, z + .030)], [(.0145, .021), (.0165, .027)], B, .006); T([(.126, .050, z + .008), (.1285, .016, z + .030)], [(.0145, .021), (.0165, .027)], B, .006); T([(.112, .080, z - .030), (.112, .060, z - .038)], [(.020, .010), (.018, .009)], B, .008)
    # neck and the long wedge of the head
    T([(0, .690, .36), (0, .668, .49)], [(.120, .145), (.098, .118)], ['neck', 'head'], .05); T([(0, .662, .50), (0, .628, .60), (0, .578, .69), (0, .537, .775)], [(.088, .098), (.066, .072), (.047, .050), (.040, .040)], ['head', 'head', 'head', 'snout'], .035)
    T([(.045, .600, .50), (.040, .572, .585)], [(.042, .060), (.030, .036)], 'head', .035)                                                                                                    # jowls
    T([(0, .555, .50), (0, .530, .60), (0, .500, .715)], [(.055, .040), (.040, .028), (.026, .017)], ['jaw', 'jaw', 'jaw'], .018)                                                             # lower jaw
    T([(.020, .715, .55), (.052, .702, .535)], [.016, .020], 'head', .02); s.ball((0, .531, .792), (.043, .041, .013), 'snout', .008, ax=(0, -.35, 1)); s.ball((.0165, .533, .806), (.0085, .0110, .012), 'snout', .006, op=-1); s.ball((.051, .672, .578), (.017, .016, .020), 'head', .012, op=-1)
    T([(.032, .533, .60), (.033, .515, .69), (.030, .507, .735)], [(.012, .0032), (.010, .0030), (.008, .003)], 'head', .006, op=-1)                                                         # mouth line
    # ears: upright cups
    T([(.066, .742, .478), (.092, .800, .470), (.108, .862, .462)], [(.030, .014), (.034, .012), (.010, .007)], 'ear*', .014, hint=(.6, -.1, .8)); T([(.078, .765, .488), (.102, .835, .478)], [(.017, .008), (.015, .008)], 'ear*', .008, hint=(.6, -.1, .8), op=-1)
    T([(0, .735, -.585), (0, .665, -.640), (0, .56, -.660)], [.018, .010, .007], ['tail1', 'tail1', 'tail2'], .02)
    s.F = np.where(np.abs(np.arange(s.n[2]) * s.step + s.lo[2])[None, None] < 9, s.F, s.F); L = s.mesh([13000, 3200, 900]); lods = []
    DARK, GREY, TAN, SKIN = hexc('#40352c'), hexc('#7a6852'), hexc('#a68d6c'), hexc('#6a5550')
    for li, (P, f) in enumerate(L):
        N = s.normal(P, .008); W = smooth(f, s.weights(P, .55), [6, 3, 1][li]); ao = s.ao(P, N); x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]; n1 = noise(P, 7, 1) * .5 + noise(P, 19, 2) * .3
        c = mix(np.tile(GREY, (len(P), 1)), np.tile(TAN, (len(P), 1)), np.clip(ss(.55, .84, y + n1 * .12) * .35 + n1 * .3, 0, 1)); leg = 1 - ss(.24, .40, y); c = mix(c, np.tile(DARK, (len(P), 1)), np.clip(leg * .9 + ss(.80, .92, y) * ss(-.3, .1, z) * .8, 0, 1)); c = mix(c, np.tile(DARK, (len(P), 1)), ss(.56, .74, z) * .55); cheek = np.exp(-(((z - .585) / .05) ** 2 + ((y - .585) / .035) ** 2)); c = mix(c, np.tile(hexc('#b49c7c'), (len(P), 1)), cheek * .55)
        mat = np.zeros(len(P)); nose = ss(.772, .785, z) * (y > .44); c = mix(c, np.tile(SKIN, (len(P), 1)), nose); mat[nose > .5] = 1; hoof = (y < .042); c[hoof] = hexc('#1a1512'); mat[hoof] = 2; inn = (N[:, 2] > .3) & (y > .755) & (x > .055) & (z > .46); c[inn] = mix(c[inn], np.tile(hexc('#54403a'), (inn.sum(), 1)), np.full(inn.sum(), .7))
        m = Mesh(); m.add(P, N, W, c * (.9 + .2 * noise(P, 40, 5)[:, None]), ao, mat, f=f)
        if li < 2:
            for sd in (1, -1):
                h = one(s, 'head'); iris = lambda a: hexc('#050303') if a < .62 else hexc('#3a1a0c') if a < 1.15 else hexc('#120b08'); m.blob((.0505 * sd, .671, .578), .0150, h, None, 3, 12, 8, ax=(.80 * sd, .1, .6), colf=iris)
                m.horn([(.034 * sd, .518, .690), (.050 * sd, .528, .705), (.060 * sd, .555, .708), (.0585 * sd, .586, .692)], [.0088, .0085, .0060, .0012], one(s, 'jaw'), (hexc('#b8a582'), hexc('#efe6cf')), seg=[8, 5][li]); m.horn([(.036 * sd, .546, .672), (.050 * sd, .548, .680), (.056 * sd, .566, .682)], [.0085, .0075, .0025], h, (hexc('#a8936e'), hexc('#dccfae')), seg=[7, 4][li])
            size = lambda q: .058 + .055 * np.exp(-((np.abs(q[:, 0]) / .05) ** 2)) * ss(.74, .84, q[:, 1]) + .02 * ss(.46, .40, q[:, 1]) * ss(.3, .36, q[:, 1]) + .05 * (q[:, 2] < -.62)
            flow = lambda q: np.stack([np.sign(q[:, 0]) * .1, -.35 - 2.5 * (1 - ss(.34, .5, q[:, 1])), np.where(q[:, 2] > .42, -1.0, -1.0)], 1)
            dens = lambda q, n: (ss(.26, .40, q[:, 1]) * (1 - ss(.56, .70, q[:, 2])) + .3 * (q[:, 2] < -.6)) * (1 + 2.6 * np.exp(-((np.abs(q[:, 0]) / .05) ** 2)) * ss(.72, .82, q[:, 1]))
            lift = lambda q: .42 + .70 * np.exp(-((np.abs(q[:, 0]) / .045) ** 2)) * ss(.76, .84, q[:, 1]); tufts(m, s, P, N, f, W, c, ao, [2300, 480][li], (lambda q: size(q) * [1, 1.7][li]), flow, dens, lift, wide=[.55, .7][li])
        lods.append(m)
    export('boar', s.bones, lods)

# ============================================================================================= dragon lizard
def dragon():
    s = Sculpt((-.50, -.03, -1.95), (.50, .56, 1.16), .0062); b = s.bone; Y = .285
    b('hips', None, (0, Y, -.24)); b('spine1', 'hips', (0, Y, -.02)); b('spine2', 'spine1', (0, Y, .17)); b('chest', 'spine2', (0, Y, .36)); b('neck1', 'chest', (0, .305, .53)); b('neck2', 'neck1', (0, .335, .67)); b('head', 'neck2', (0, .355, .79)); b('jaw', 'head', (0, .335, .805)); b('tongue1', 'jaw', (0, .328, .96)); b('tongue2', 'tongue1', (0, .326, 1.06))
    par = 'hips'; TZ = [-.42, -.60, -.79, -.98, -1.17, -1.36, -1.55]; TY = [.265, .225, .180, .135, .098, .070, .050]
    for i in range(7): b('tail%d' % (i + 1), par, (0, TY[i], TZ[i])); par = 'tail%d' % (i + 1)
    b('fA', 'chest', (.115, .285, .37), True); b('fB', ('fAL', 'fAR'), (.285, .270, .315), True); b('fC', ('fBL', 'fBR'), (.300, .055, .375), True); b('hA', 'hips', (.105, .270, -.25), True); b('hB', ('hAL', 'hAR'), (.290, .285, -.150), True); b('hC', ('hBL', 'hBR'), (.305, .060, -.290), True)
    T = s.tube
    T([(0, .275, -.42), (0, .285, -.26), (0, .275, -.05), (0, .272, .15), (0, .285, .34), (0, .305, .48)], [(.088, .085), (.118, .112), (.150, .128), (.162, .134), (.135, .122), (.098, .098)], ['tail1', 'hips', 'spine1', 'spine2', 'chest', 'neck1'], .06)
    T([(0, .305, .46), (0, .325, .60), (0, .350, .74)], [(.098, .096), (.080, .084), (.070, .072)], ['chest', 'neck1', 'neck2'], .04); T([(0, .262, .50), (0, .272, .62), (0, .300, .74)], [(.060, .048), (.062, .050), (.050, .040)], ['chest', 'neck1', 'neck2'], .03)    # loose throat
    for i, z in enumerate((.505, .555, .600, .645, .69)): T([(.030, .245 + i * .012, z), (.078 - i * .003, .300 + i * .008, z - .012), (.050, .370 + i * .004, z - .02)], [.012, .013, .008], ['chest' if i < 1 else 'neck1' if i < 3 else 'neck2'] * 3, .016)                   # skin folds
    T([(0, .270, -.38), (0, .225, -.60), (0, .180, -.79), (0, .135, -.98), (0, .098, -1.17), (0, .070, -1.36), (0, .050, -1.55), (0, .034, -1.86)], [(.088, .092), (.068, .082), (.052, .070), (.040, .058), (.031, .047), (.023, .036), (.017, .026), (.005, .008)], ['tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'tail7', 'tail7'], .03)
    # head: long, flat, blunt
    T([(0, .355, .76), (0, .362, .84), (0, .357, .93), (0, .348, 1.035)], [(.070, .056), (.069, .046), (.052, .036), (.034, .025)], 'head', .025, cap=.8); T([(0, .312, .77), (0, .318, .86), (0, .322, .95), (0, .326, 1.030)], [(.062, .032), (.056, .022), (.042, .017), (.027, .013)], 'jaw', .010, cap=.8)
    T([(.047, .395, .830), (.043, .392, .895), (.026, .374, .97)], [.013, .012, .008], 'head', .014); s.ball((.060, .377, .868), (.014, .013, .017), 'head', .008, op=-1); s.ball((.026, .366, 1.024), (.006, .006, .008), 'head', .004, op=-1); s.ball((.066, .345, .775), (.005, .017, .010), 'head', .006, op=-1)
    T([(.066, .3345, .80), (.055, .3370, .93), (.032, .3385, 1.05)], [(.013, .0035), (.012, .0032), (.012, .003)], 'head', .005, op=-1); T([(0, .3385, 1.062), (.02, .3385, 1.055)], [(.006, .003)] * 2, 'head', .004, op=-1)
    # sprawling legs
    T([(.085, .300, .37), (.190, .290, .335), (.285, .272, .315)], [(.070, .062), (.056, .052), (.044, .044)], ['chest', 'fA*', 'fA*'], .05, hint=(0, 0, 1)); T([(.285, .275, .314), (.300, .170, .335), (.300, .075, .370)], [(.045, .046), (.041, .042), (.031, .031)], ['fA*', 'fB*', 'fB*'], .025); T([(.300, .070, .372), (.312, .034, .415)], [(.034, .025), (.041, .018)], ['fB*', 'fC*'], .02)
    T([(.075, .285, -.25), (.185, .285, -.200), (.290, .285, -.150)], [(.092, .076), (.074, .066), (.052, .054)], ['hips', 'hA*', 'hA*'], .05, hint=(0, 0, 1)); T([(.290, .285, -.152), (.306, .180, -.215), (.305, .080, -.282)], [(.052, .054), (.046, .048), (.032, .033)], ['hA*', 'hB*', 'hB*'], .025); T([(.305, .070, -.288), (.320, .034, -.225)], [(.035, .026), (.043, .018)], ['hB*', 'hC*'], .02)
    claws = []
    for cx, cz, B, ln in ((.313, .418, 'fC*', .066), (.321, -.222, 'hC*', .082)):
        for a, k in ((-.80, .75), (-.36, .98), (.05, 1.08), (.46, 1.02), (1.05, .72)):
            d = A(np.sin(a), 0, np.cos(a)); p0 = A(cx, .032, cz) + d * .018; p1 = p0 + d * ln * k * .55 + A(0, .006, 0); p2 = p0 + d * ln * k - A(0, .013, 0); T([p0, p1, p2], [.0140, .0125, .0098], B, .008); claws.append((p2, d, B))
    L = s.mesh([15000, 3800, 1000]); lods = []; BASE, PALE, DK = hexc('#7d7660'), hexc('#b3a988'), hexc('#4a473e')
    for li, (P, f) in enumerate(L):
        N = s.normal(P, .009); W = smooth(f, s.weights(P, .5), [6, 3, 1][li]); ao = s.ao(P, N); x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]; full = lambda c: np.tile(c, (len(P), 1)); n1 = noise(P, 9, 1) * .5 + noise(P, 23, 2) * .35
        c = mix(full(BASE), full(DK), np.clip(ss(.30, .42, y) * .45 + n1 * .45, 0, 1)); c = mix(c, full(PALE), np.clip((1 - ss(-.75, .05, N[:, 1])) * .6 * (y > .1), 0, 1)); rust = ss(.45, .8, z) * (1 - ss(.92, 1.0, z)) * np.clip(.45 + n1, 0, 1); c = mix(c, full(hexc('#a0774c')), rust * .6); band = ss(.2, .8, .5 + .5 * np.sin(z * 26 + n1 * 2.5)) * ss(-.3, -.7, z); c = mix(c, full(hexc('#a89c74')), band * .4); legs = ss(.2, .3, x); c = mix(c, full(DK), legs * .35); spots = np.clip(noise(P, 55, 9) * 1.5 - .5, 0, 1); c = mix(c, full(hexc('#c4b586')), spots * .35)
        mouth = (np.abs(y - .3375) < .006) & (z > .80) & (N[:, 1] ** 2 > .3); c[mouth] = hexc('#4a2622'); mat = np.zeros(len(P)); m = Mesh(); m.add(P, N, W, np.clip(c, 0, 1), ao, mat, f=f)
        if li < 2:
            for sd in (1, -1):
                h = one(s, 'head'); iris = lambda a: hexc('#040302') if a < .55 else hexc('#a8701c') if a < 1.2 else hexc('#1c140c'); m.blob((.0590 * sd, .3765, .868), .0128, h, None, 3, 12, 8, ax=(.86 * sd, .15, .42), colf=iris)
                for p, d, B in claws: M = A(sd, 1, 1); q = p * M; e = d * M; m.horn([q - e * .004, q + e * .014 + A(0, .003, 0), q + e * .028 - A(0, .010, 0)], [.0075, .0056, .0008], one(s, B.replace('*', 'L' if sd > 0 else 'R')), (hexc('#39322a'), hexc('#15110e')), seg=[6, 4][li])
                tz = np.linspace(.86, 1.03, 9)
                if li == 0:
                    for zz in tz: w = np.interp(zz, [.80, .93, 1.05], [.056, .043, .020]); m.horn([(w * sd, .3405, zz), (w * sd, .3335, zz - .0015), (w * sd * .97, .3290, zz - .004)], [.0030, .0024, .0004], h, (hexc('#cfc4a4'), hexc('#efe8d4')), seg=4)
            t1, t2 = one(s, 'tongue1'), one(s, 'tongue2'); col = (hexc('#c79a62'), hexc('#d8b070')); m.horn([(0, .3355, .90), (0, .3350, .99), (0, .334, 1.06)], [.0060, .0062, .0052], t1, col, mat=1, seg=6, flat=.4)
            for sd in (1, -1): m.horn([(0, .334, 1.05), (.010 * sd, .333, 1.10), (.026 * sd, .331, 1.155)], [.0045, .0034, .0008], t2, col, mat=1, seg=5, flat=.5)
        lods.append(m)
    export('dragon', s.bones, lods)

# ============================================================================================= raptors
def raptor(name, q):
    """Rest pose: gliding, wings straight out along X. q holds the measures. Feathers are single curved vanes; each knows its root and how far it turns when the wing folds."""
    k = q['k']; s = Sculpt((-.62 * k, -.36 * k, -.34 * k), (.62 * k, .16 * k, .44 * k), .0030 * k); b = s.bone; K = lambda *p: tuple(v * k for v in p)
    b('body', None, K(0, 0, 0)); b('neck1', 'body', K(0, .028, .135)); b('neck2', 'neck1', K(0, .045, .205)); b('head', 'neck2', K(0, .058, .262)); b('jaw', 'head', K(0, .046, .285)); b('tail', 'body', K(0, .012, -.225))
    E, Wr, Tp = q['arm']; b('wA', 'body', K(.062, .040, .085), True); b('wB', ('wAL', 'wAR'), K(E, .040, .062), True); b('wC', ('wBL', 'wBR'), K(Wr, .040, .110), True); b('wD', ('wCL', 'wCR'), K(Tp, .040, .085), True)
    b('lA', 'body', K(.044, -.030, -.055), True); b('lB', ('lAL', 'lAR'), K(.052, -.095, .010), True); b('lC', ('lBL', 'lBR'), K(.052, -.190, -.050), True); b('lD', ('lCL', 'lCR'), K(.052, -.262, -.036), True)
    TOES = [(-.42, 1.0), (.02, 1.12), (.46, 1.0), (3.05, .82)]
    for i, (a, l) in enumerate(TOES): b('t%d' % i, ('lDL', 'lDR'), K(.052 + np.sin(a) * .012, -.266, -.034 + np.cos(a) * .012), True)
    sc = lambda R: [(r[0] * k, r[1] * k) if not np.isscalar(r) else r * k for r in R]; T = lambda p, r, bn, kk=.03, **o: s.tube([K(*x) for x in p], sc(r), bn, kk * k, **o); f = q['fat']
    T([(0, .008, -.255), (0, .002, -.16), (0, -.010, -.02), (0, -.004, .09), (0, .018, .16)], [(.030, .024), (.066 * f, .060 * f), (.090 * f, .088 * f), (.082 * f, .082 * f), (.058, .062)], ['tail', 'body', 'body', 'body', 'neck1'], .05); T([(0, .020, .14), (0, .042, .205), (0, .058, .255)], [(.056, .058), (.048, .050), (.043, .044)], ['body', 'neck1', 'neck2'], .03)
    T([(0, .064, .248), (0, .066, .290)], [(.0420, .042), (.034, .033)], 'head', .02); T([(.024, .0800, .262), (.0335, .0790, .292), (.0270, .0755, .312)], [.0095, .0075, .004], 'head', .010); B0 = q['beak']
    T([(.062, .038, .085), (E * .6, .040, .072), (E, .040, .062)], [(.030, .026), (.024, .020), (.020, .016)], ['wA*', 'wA*', 'wB*'], .03, hint=(0, 0, 1)); T([(E, .040, .062), ((E + Wr) / 2, .040, .088), (Wr, .040, .110)], [(.021, .015), (.019, .013), (.017, .011)], ['wB*', 'wB*', 'wC*'], .015, hint=(0, 0, 1)); T([(Wr, .040, .110), ((Wr + Tp) / 2, .040, .104), (Tp, .040, .085)], [(.017, .011), (.012, .008), (.005, .004)], ['wC*', 'wC*', 'wD*'], .01, hint=(0, 0, 1))
    T([(.040, -.022, -.050), (.052, -.075, -.010), (.052, -.120, -.012)], [(.032, .046), (.030, .040), (.020, .024)], ['body', 'lA*', 'lB*'], .03); T([(.052, -.105, .000), (.052, -.150, -.028), (.052, -.190, -.050)], [(.024, .028), (.017, .019), (.0085, .009)], ['lB*', 'lB*', 'lB*'], .015); T([(.052, -.190, -.050), (.052, -.262, -.036)], [.0078, .0080], ['lC*', 'lC*'], .006)
    for i, (a, l) in enumerate(TOES):
        d = A(np.sin(a), 0, np.cos(a)); p0 = A(.052, -.265, -.036); ln = q['toe'] * l; T([p0, p0 + d * ln * .55 + A(0, .003, 0), p0 + d * ln - A(0, .004, 0)], [.0082, .0068, .0058], ['lD*', 't%d*' % i, 't%d*' % i], .004)
    L = s.mesh([7600, 2200, 700]); lods = []; C = {n: hexc(v) for n, v in q['col'].items()}
    for li, (P, g) in enumerate(L):
        N = s.normal(P, .006 * k); W = smooth(g, s.weights(P, .45), [4, 2, 1][li]); ao = s.ao(P, N) * .5 + .5; p = P / k; x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]; full = lambda c: np.tile(c, (len(P), 1)); c, mat = q['paint'](p, N, C, full, noise)
        leg = (y < -.128) & (x < .1) & (z < .1); c[leg] = C['leg'] * (.85 + .2 * noise(P, 90 / k, 3)[leg][:, None]); mat[leg] = 1; m = Mesh(); m.add(P, N, W, np.clip(c, 0, 1), ao, mat, f=g); hd = one(s, 'head')
        bl = B0['len']; bz = .306; pts = [K(0, .058, bz + .0), K(0, .0570, bz + bl * .45), K(0, .050, bz + bl * .82), K(0, .036, bz + bl * .98), K(0, .022, bz + bl * .97)]; m.horn(pts, [B0['r'] * k, B0['r'] * .88 * k, B0['r'] * .60 * k, B0['r'] * .32 * k, .0008 * k], hd, (C['cere'], C['tip']), seg=[10, 6, 4][li]); m.horn([K(0, .044, bz - .01), K(0, .041, bz + bl * .4), K(0, .038, bz + bl * .74)], [B0['r'] * .62 * k, B0['r'] * .5 * k, .001 * k], one(s, 'jaw'), (C['cere'], C['tip']), seg=[8, 5, 3][li])
        for sd in (1, -1):
            if li < 2: iris = lambda a: hexc('#030303') if a < q['pupil'] else C['iris'] if a < (1.0 if name == 'falcon' else 1.25) else (C['cere'] if name == 'falcon' else hexc('#14100a')); m.blob(K(.0318 * sd, .068, .296), .0098 * k, hd, None, 3, 10, 7, ax=(.80 * sd, .05, .60), colf=iris)
            for i, (a, l) in enumerate(TOES):
                if li > 1: break
                M = A(sd, 1, 1); d = A(np.sin(a), 0, np.cos(a)) * M; e = (A(.052, -.269, -.036) * M + d * q['toe'] * l); r = q['claw']; m.horn([(e - d * .004) * k, (e + d * r * .6 + A(0, .003, 0)) * k, (e + d * r * .95 - A(0, r * .45, 0)) * k, (e + d * r * .80 - A(0, r * .9, 0)) * k], [.0058 * k, .0044 * k, .0026 * k, .0005 * k], one(s, 't%d%s' % (i, 'L' if sd > 0 else 'R')), (hexc('#2a2622'), hexc('#0c0b0a')), seg=[6, 4][li])
            feathers(m, s, q, C, K, k, sd, li)
        fan(m, s, q, C, K, k, li); lods.append(m)
    export(name, s.bones, lods, {'fold': q['foldang'], 'span': 2 * q['arm'][2] * k})
def vane(m, s, root, ang, L, w, bn, cols, spin, lift, li, sharp=.35, bars=0., y=0., camber=.10, dn=1):
    """One feather in the XZ plane: root point, heading ang (0 = back, + = outward/+X), length, half width."""
    rows = [7, 4, 2][li]; d = A(np.sin(ang), 0, -np.cos(ang)); sd = A(np.cos(ang), 0, np.sin(ang)); P = []; N = []; uv = []; C = []
    for i in range(rows + 1):
        t = i / rows; wd = w * (.35 + .65 * ss(0, .25, t)) * np.sqrt(max(0., 1 - max(0., (t - (1 - sharp)) / sharp) ** 2) * .985 + .015); cen = root + d * L * t + A(0, y + lift * t - camber * L * t * t * .35, 0)
        for u, dy in ((-1, -camber * w * .9), (0, 0), (1, -camber * w * .9)): P.append(cen + sd * wd * u + A(0, dy * (.4 + .6 * t), 0)); N.append(nrm(A(0, 1, 0) + sd * u * camber * 1.3)); uv.append(((u + 1) / 2, t)); C.append(mix(cols[0], cols[1], ss(.55, .85, t)))
    f = []
    for i in range(rows):
        for j in (0, 1): a = i * 3 + j; f += [(a, a + 1, a + 4), (a, a + 4, a + 3)]
    f = orient(np.array(P), np.array(N), np.array(f)); m.add(P, N, one(s, bn) if isinstance(bn, str) else bn, np.array(C), .95, 5, np.array(uv), f, np.r_[root, spin])
def feathers(m, s, q, C, K, k, sd, li):
    S = 'L' if sd > 0 else 'R'; E, Wr, Tp = q['arm']; M = A(sd, 1, 1); el, wr, tp, sh = [A(*K(*p)) for p in ((E, .040, .062), (Wr, .040, .110), (Tp, .040, .085), (.062, .040, .085))]; fo = q['foldang']; nP, nS = q['n']; up = .004 * k
    def put(root, ang, L, w, bn, cols, folded, lift, y, **o): r = root * M; vane(m, s, r, ang * sd, L * k, w * k, bn + S, cols, (folded - ang) * sd, lift * k, li, y=y, **o)
    # the hand carries the primaries. fanned: outermost points out, innermost back. folded: all lie along the hand bone
    hand = np.arctan2(tp[0] - wr[0], -(tp[2] - wr[2])); fore = np.arctan2(wr[0] - el[0], -(wr[2] - el[2])); hum = np.arctan2(el[0] - sh[0], -(el[2] - sh[2]))
    for i in range(nP):
        t = i / (nP - 1); a = mix(q['pa'][0], q['pa'][1], t ** 1.15); L = np.interp(t, *q['pl']); r = wr + (tp - wr) * (t ** .9); put(r, a, L, q['pw'] * (1 - .25 * t), 'wC', (C['prim'], C['primtip']), hand + .05 - .10 * (1 - t), .012 * t, -up * .4 * t, sharp=q['sharp'], bars=q['bars'])
    for i in range(nS):
        t = (i + .5) / nS; r = el + (wr - el) * t; a = mix(q['sa'][0], q['sa'][1], t); L = mix(q['sl'][0], q['sl'][1], t); put(r, a, L, q['sw'], 'wB', (C['sec'], C['sectip']), fore - np.pi + .22 - .2 * t, 0, -up * .5, sharp=.22)
    for i in range(q['nt']): t = (i + .5) / q['nt']; r = sh + (el - sh) * (t * .95 + .05); put(r, mix(-.05, .02, t), mix(q['tl'], q['sl'][0], t), q['sw'] * 1.15, 'wA', (C['sec'], C['sectip']), hum - .35 + .1 * t, 0, -up * .5, sharp=.25)
    if li > 1: return
    # coverts: shorter rows laid over the quills, above and below
    for row, (ln, y, n, ck) in enumerate(((.56, .0045, 1., 'cov'), (.34, .0085, 1.15, 'cov2'), (.60, -.0065, 1., 'under'))):
        cc = (C[ck], C[ck + 'tip'] if ck + 'tip' in C else C[ck] * .85)
        nn = int(nS * n); 
        for i in range(nn): t = (i + .5) / nn; put(el + (wr - el) * t, mix(q['sa'][0], q['sa'][1], t), mix(q['sl'][0], q['sl'][1], t) * ln, q['sw'] * 1.05, 'wB', cc, fore - np.pi + .22 - .2 * t, 0, y * k, sharp=.4)
        nn = int(nP * .8 * n)
        for i in range(nn): t = (i + .3) / nn; put(wr + (tp - wr) * t * .85, mix(q['pa'][0], q['pa'][1], t * .9), np.interp(t, *q['pl']) * ln * .62, q['pw'] * 1.05, 'wC', cc, hand + .05, 0, y * k, sharp=.4)
        for i in range(q['nt'] + 1): t = (i + .5) / (q['nt'] + 1); put(sh + (el - sh) * t, mix(-.05, .02, t), mix(q['tl'], q['sl'][0], t) * ln, q['sw'] * 1.25, 'wA', cc, hum - .35, 0, y * k, sharp=.4)
def fan(m, s, q, C, K, k, li):
    n = q['tail'][0]
    for i in range(n):
        u = i / (n - 1) * 2 - 1; vane(m, s, A(*K(u * .020, .010, -.225)), u * .10, q['tail'][1] * k * (1 - .10 * u * u), q['tail'][2] * k, 'tail', (C['tail'], C['tailtip']), u * q['tail'][3], 0, li, sharp=q['tail'][4], y=(-.004 * abs(u)) * k)
        if li < 2 and i % 2 == 0: vane(m, s, A(*K(u * .024, .016, -.205)), u * .10, q['tail'][1] * k * .42, q['tail'][2] * 1.2 * k, 'tail', (C['back'], C['back']), u * q['tail'][3] * .8, 0, li, sharp=.5, y=.003 * k)
def paint_eagle(p, N, C, full, noise):
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]; n = noise(p, 26, 4); c = mix(full(C['back']), full(C['belly']), ss(.3, -.5, N[:, 1])); c = c * (.8 + .4 * np.clip(.5 + n, 0, 1))[:, None]; h = ss(.150, .178, z + n * .016) * (x < .09); c = mix(c, full(C['head']), h); c = mix(c, full(C['tail']), ss(-.205, -.235, z) * (x < .06)); wing = x > .11; c[wing] = C['cov2'] * (.85 + .3 * np.clip(.5 + n[wing], 0, 1))[:, None]; mat = np.full(len(p), 6.); return c, mat
def paint_falcon(p, N, C, full, noise):
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]; n = noise(p, 26, 4); under = ss(.15, -.25, N[:, 1] + n * .1); c = mix(full(C['back']), full(C['belly']), under); bars = ss(.1, .5, np.sin(z * 210 + n * 1.5)) * under * ss(.13, .04, z); c = mix(c, full(C['bar']), bars * .8); hood = ss(.20, .222, z) * ss(.030, .046, y + (x - .02) * .1); st = np.exp(-(((z - .272) / .013) ** 2)) * (y < .055) * (y > .018) * (x > .018); chk = ss(.19, .21, z) * (1 - np.clip(hood + st, 0, 1)); c = mix(c, full(C['belly']), chk); c = mix(c, full(C['hood']), np.clip(hood + st, 0, 1)); wing = x > .11; c[wing] = C['cov2'] * (.85 + .3 * np.clip(.5 + n[wing], 0, 1))[:, None]; mat = np.full(len(p), 6.); return c, mat
EAGLE = dict(k=1.0, fat=1.0, arm=(.250, .470, .610), n=(10, 13), nt=5, pa=(.10, 1.22), pl=([0, .35, .7, 1], [.36, .44, .50, .46]), pw=.040, sa=(-.02, .08), sl=(.30, .335), sw=.034, tl=.27, sharp=.30, bars=0, foldang=1, tail=(12, .27, .032, .55, .18), toe=.052, claw=.034, beak=dict(len=.054, r=.0148), pupil=.55, paint=paint_eagle,
    col=dict(back='#5c4a3c', belly='#4f4035', head='#f4f1ea', tail='#f3f0e8', tailtip='#fbf9f4', prim='#40362e', primtip='#28211c', sec='#524439', sectip='#3c322a', cov='#5f4f41', covtip='#7f6b58', cov2='#665546', cov2tip='#8c7763', under='#4c4036', undertip='#6a5a4c', leg='#e0a318', cere='#f2b41c', tip='#e8a512', iris='#e9cf6a'))
FALCON = dict(k=.56, fat=1.06, arm=(.220, .420, .620), n=(10, 11), nt=4, pa=(.05, 1.05), pl=([0, .35, .7, 1], [.27, .38, .50, .50]), pw=.036, sa=(-.02, .05), sl=(.23, .25), sw=.031, tl=.22, sharp=.5, bars=1, foldang=1, tail=(12, .26, .024, .34, .2), toe=.050, claw=.020, beak=dict(len=.040, r=.0135), pupil=.95, paint=paint_falcon,
    col=dict(back='#747c84', belly='#eee6d8', bar='#2c2e32', hood='#2c3036', tail='#8b9298', tailtip='#3e4348', prim='#5b626a', primtip='#363a40', sec='#6c747c', sectip='#545a62', cov='#7b838a', covtip='#9ba1a6', cov2='#828a91', cov2tip='#a8adb2', under='#d8d0c2', undertip='#6a6e72', leg='#eeb41e', cere='#f0c02a', tip='#22282e', iris='#2a1a10'))
ALL = dict(boar=boar, dragon=dragon, eagle=lambda: raptor('eagle', EAGLE), falcon=lambda: raptor('falcon', FALCON))
if __name__ == '__main__':
    for n in sys.argv[1:] or ALL: print(n); ALL[n]()
