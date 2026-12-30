#!/usr/bin/env python3
"""Grows every tree of the island and bakes it into assets/trees.bin.
  skeleton (hand-placed main limbs + space colonisation, pipe-rule radii, roots that follow the ground)
  -> one signed distance field with radius-aware smooth unions, flutes, ridges, burls and hollows
  -> one watertight mesh (sparse surface nets) -> 4 LODs by edge collapse
  -> per vertex: normal, occlusion, moss, two "straightened limb" coordinates + blend (bark follows the grain through forks), limb-spring ids and weights
usage: python3 tools/bake-trees.py [all | elder broadA ... | pack]     (cache in /tmp/treebake, ~2-4 min for everything)"""
import sys, os, json, struct, subprocess, ctypes as C, pickle, time
import numpy as np
from scipy.spatial import cKDTree
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); TMP = '/tmp/treebake'; os.makedirs(TMP, exist_ok=True)
SO = TMP + '/baketrees.so'; SRC = ROOT + '/tools/bake-trees.cpp'
if not os.path.exists(SO) or os.path.getmtime(SO) < os.path.getmtime(SRC): subprocess.check_call(['g++', '-O3', '-march=native', '-fopenmp', '-shared', '-fPIC', '-o', SO, SRC])
lib = C.CDLL(SO); lib.snap.restype = C.c_float; fp = lambda a: a.ctypes.data_as(C.POINTER(C.c_float)); ip = lambda a: a.ctypes.data_as(C.POINTER(C.c_int)); f32 = lambda a: np.ascontiguousarray(a, np.float32)
norm = lambda v: v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12); clamp = lambda x, a=0., b=1.: np.minimum(b, np.maximum(a, x))
def sstep(a, b, x): t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t)
A3 = lambda *v: np.array(v, float)

# ============================================================ skeleton
class Limb:
    """A curve with radii. order 0 trunk, 1 main limb, 2 branch, 3+ twigs; kind 'wood' | 'root'. s0 = arc position on the parent."""
    def __init__(s, pts, r, parent=-1, at=0., order=0, kind='wood', **o):
        s.p = np.asarray(pts, float); s.r = np.asarray(r, float); s.parent = parent; s.at = at; s.order = order; s.kind = kind; s.o = dict(flute=.10, ridge=.022, spacing=.15, twist=0., k=1.7, flare=.35, stiff=1.); s.o.update(o); s.arc()
    def arc(s): s.u = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(s.p, axis=0), axis=1))]); s.L = s.u[-1]
    def pos(s, u): return np.array([np.interp(u, s.u, s.p[:, i]) for i in range(3)]).T
    def rad(s, u): return np.interp(u, s.u, s.r)
    def dir(s, u): return norm(s.pos(min(u + .1, s.L)) - s.pos(max(u - .1, 0)))
def crom(c, step):
    """Catmull-Rom through control points, evenly resampled."""
    c = np.asarray(c, float); q = np.vstack([2 * c[0] - c[1], c, 2 * c[-1] - c[-2]]); out = []
    for i in range(1, len(q) - 2):
        a, b, d, e = q[i - 1:i + 3]; t = np.linspace(0, 1, 24, endpoint=False)[:, None]; out.append(b + .5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a))))
    p = np.vstack(out + [c[-1:]]); u = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]); n = max(3, int(np.ceil(u[-1] / step)) + 1); v = np.linspace(0, u[-1], n); return np.array([np.interp(v, u, p[:, i]) for i in range(3)]).T
def wander(rng, n, amp, freq=.35):
    """Smooth 3D random walk, zero at the start: the gnarl of old wood."""
    k = max(2, int(n * freq) + 2); g = rng.normal(size=(k, 3)); g[0] = 0; x = np.linspace(0, k - 1, n); i = np.minimum(x.astype(int), k - 2); f = (x - i)[:, None]; f = f * f * (3 - 2 * f); return (g[i] * (1 - f) + g[i + 1] * f) * amp
class Tree:
    def __init__(s, name, H, seed, **o): s.name = name; s.H = H; s.rng = np.random.default_rng(seed); s.limbs = []; s.blobs = []; s.rocks = []; s.clusters = []; s.perch = []; s.clear = []; s.o = dict(voxel=.016, lods=(8000, 2600, 860, 460), layer=0, tip=.0085, pipe=2.3, moss=.8); s.o.update(o); s.ground = None
    def add(s, l): s.limbs.append(l); return len(s.limbs) - 1
    def curve(s, ctrl, r0, r1, parent=-1, at=0., order=0, step=.2, gnarl=.05, freq=.35, rpow=1., **o):
        p = crom(ctrl, step); n = len(p); t = np.linspace(0, 1, n); p = p + wander(s.rng, n, gnarl, freq) * (sstep(.08, .5, t)[:, None]) * (1 if order else np.sin(np.pi * clamp(t * 1.0))[:, None] ** .3); r = r0 + (r1 - r0) * t ** rpow; return s.add(Limb(p, r, parent, at, order, **o))
    def limb(s, parent, y, az, ctrl, r0, r1, order=1, **o):
        """Main limb from the parent's axis at height y. ctrl = [(outward, up, sideways)...] relative to the start, az = compass (x=cos, z=sin)."""
        q = s.limbs[parent]; i = int(np.argmin(np.abs(q.p[:, 1] - y))); b = q.p[i]; d, w = A3(np.cos(az), 0, np.sin(az)), A3(-np.sin(az), 0, np.cos(az)); c = [b] + [b + d * a + A3(0, 1, 0) * u + w * v for a, u, v in ctrl]; return s.curve(c, r0, r1, parent, q.u[i], order, **o)
    # ---- branches by space colonisation
    def colonise(s, att, starts, step=.24, di=2.6, dk=.62, up=.12, inertia=.55, droop=0., maxit=90, clear=None):
        rng = s.rng; P = []; par = []; D = []; src = []
        for l, u0 in starts:
            L = s.limbs[l]; us = np.arange(u0 * L.L, L.L + 1e-6, step); us = us if len(us) else np.array([L.L])
            for u in us: P.append(L.pos(u)); par.append(-1); D.append(L.dir(u)); src.append((l, float(u)))
        n0 = len(P); nch = [0] * n0; alive = np.ones(len(att), bool)
        for it in range(maxit):
            Q = np.array(P); t = cKDTree(Q); d, i = t.query(att[alive]); idx = np.flatnonzero(alive); kill = d < dk; alive[idx[kill]] = False; ok = (d < di) & ~kill; idx, i = idx[ok], i[ok]
            if not len(idx): di *= 1.35; 
            if not len(idx) and it > 60: break
            if not len(idx): continue
            v = norm(att[idx] - Q[i]); acc = {}; 
            for k, w in zip(i, v): acc.setdefault(k, []).append(w)
            grew = 0
            for k, w in acc.items():
                if nch[k] >= 3: continue
                g = norm(np.sum(w, 0)); y = P[k][1] / s.H; dr = norm(g + D[k] * inertia * (0.35 if k < n0 else 1) + A3(0, up - droop * sstep(.65, .35, y), 0) + rng.normal(size=3) * .16); p = P[k] + dr * step
                if t.query(p)[0] < step * .55: nch[k] += 1; continue
                if clear is not None and clear(p): nch[k] = 3; continue
                P.append(p); par.append(k); D.append(dr); nch.append(0); nch[k] += 1; src.append(None); grew += 1
            if not grew: 
                di *= 1.2
                if it > 60: break
        P = np.array(P); n = len(P); kids = [[] for _ in range(n)]
        for i in range(n0, n): kids[par[i]].append(i)
        depth = np.zeros(n); 
        for i in range(n - 1, n0 - 1, -1): depth[par[i]] = max(depth[par[i]], depth[i] + 1)
        rad = np.zeros(n); pw = s.o['pipe']; tip = s.o['tip']
        for i in range(n - 1, -1, -1):
            k = [c for c in kids[i] if depth[c] >= 1 or i >= n0]; rad[i] = max(tip, (sum(rad[c] ** pw for c in k) + (tip * .55) ** pw) ** (1 / pw)) if k else tip
        # cut into limbs along the thickest path
        stack = []
        for i in range(n0):
            for c in kids[i]:
                if depth[c] >= 2: stack.append((c, src[i][0], src[i][1], P[i]))
        while stack:
            c, pl, at, p0 = stack.pop(); ch = [c]
            while kids[ch[-1]]: ch.append(max(kids[ch[-1]], key=lambda q: (rad[q], depth[q])))
            pts = np.vstack([[p0], P[ch]]); 
            for _ in range(2): pts[1:-1] = pts[1:-1] * .5 + (pts[:-2] + pts[2:]) * .25
            r = np.concatenate([[rad[c]], rad[ch]]); q = s.limbs[pl]; r = np.minimum(r, .72 * q.rad(at)); r = np.maximum.accumulate(r[::-1])[::-1]; me = s.add(Limb(pts, r, pl, at, q.order + 1, k=1.6, flute=.08, ridge=.01))
            L = s.limbs[me]
            for j, a in enumerate(ch[:-1]):
                for k in kids[a]:
                    if k != ch[j + 1]: stack.append((k, me, float(L.u[j + 1]), L.p[j + 1]))
    # ---- leaves
    def foliate(s, every=.42, rmax=.03, size=.9, kind='broad', jitter=.12):
        rng = s.rng; O = np.mean([l.p[-1] for l in s.limbs if l.kind == 'wood' and l.order == 1] or [A3(0, s.H * .7, 0)], 0)
        for i, l in enumerate(s.limbs):
            if l.kind != 'wood' or l.order < 1: continue
            u = l.L; first = True
            while u > (.3 if l.order > 1 else l.L * .55):
                r = l.rad(u); 
                if r > rmax * (1 if l.order > 1 else 2): break
                p = l.pos(u); d = l.dir(u); 
                if not first: a = rng.uniform(0, 6.28); sd = norm(np.cross(d, A3(np.cos(a), .4, np.sin(a)))); d = norm(d * rng.uniform(.25, .7) + sd)
                out = norm((p - O) * A3(1, .5, 1)); d = norm(d + out * .35 + A3(0, -.08, 0)); upv = norm(A3(0, 1, 0) + out * .25 + rng.normal(size=3) * .16)
                if not s.bare(p + d * .3): s.clusters.append(dict(kind=kind, p=p, d=d, up=upv, s=size * rng.uniform(.8, 1.18), limb=i, u=u))
                first = False; u -= every * rng.uniform(.75, 1.3)
    def bare(s, p): return any(f(p) for f in s.clear)

    # ---- smooth, taper, flare; sort parents first
    def finish(s):
        for l in s.limbs: # nothing thinner than the mesh can hold
            l.arc()
        order = []; seen = set()
        def visit(i):
            if i in seen: return
            if s.limbs[i].parent >= 0: visit(s.limbs[i].parent)
            seen.add(i); order.append(i)
        for i in range(len(s.limbs)): visit(i)
        m = {a: b for b, a in enumerate(order)}; s.limbs = [s.limbs[i] for i in order]
        for l in s.limbs: l.parent = m.get(l.parent, -1)
        for c in s.clusters: c['limb'] = m[c['limb']]
        s.perch = [(m[a], *b) for a, *b in s.perch]
        for l in s.limbs: # resample, frames, s along the grain, flare into the parent
            n = max(3, int(np.ceil(l.L / clamp(l.r[0] * 1.2, .09, .22))) + 1); u = np.linspace(0, l.L, n); p = np.array([np.interp(u, l.u, l.p[:, i]) for i in range(3)]).T; r = l.rad(u)
            for _ in range(2): p[1:-1] = p[1:-1] * .5 + (p[:-2] + p[2:]) * .25; r[1:-1] = r[1:-1] * .5 + (r[:-2] + r[2:]) * .25
            l.p, l.r = p, r; l.arc()
            if l.parent >= 0: q = s.limbs[l.parent]; pr = q.rad(l.at); l.r = l.r * (1 + l.o['flare'] * np.exp(-np.maximum(0, l.u - pr * .7) / (1.6 * l.r[0]))); l.sg = q.sg + l.at; l.col = pr
            else: l.sg = 0.; l.col = 0.
            t = np.gradient(l.p, axis=0); t = norm(t); a = np.zeros_like(t); a[0] = norm(np.cross(t[0], A3(0, 0, 1) if abs(t[0][2]) < .9 else A3(1, 0, 0)))
            for i in range(1, n): a[i] = norm(a[i - 1] - t[i] * np.dot(a[i - 1], t[i]))
            b = np.cross(t, a); w = l.o['twist'] * l.u; c, d = np.cos(w)[:, None], np.sin(w)[:, None]; l.U, l.W = a * c + b * d, b * c - a * d
        s.springs()
    def springs(s):
        """Spring ids (one per first- and second-order limb) and cantilever weights along every limb: w1, w2 per point, continuous at the forks."""
        s.sp = []; E = 1.7
        def shape(u, c, L): x = (u - c) / max(L - c, .3); return np.where(x > 1, 1 + (x - 1) * E, clamp(x) ** E)
        for i, l in enumerate(s.limbs):
            l.w1 = np.zeros(len(l.u)); l.w2 = l.w1.copy(); l.i1 = l.i2 = 255
            if l.kind == 'root' or l.parent < 0: continue
            q = s.limbs[l.parent]
            if l.order == 1: l.i1 = len(s.sp); l.c = l.col * 1.35; l.w1 = shape(l.u, l.c, l.L); s.sp.append(i); l.a1 = None
            else:
                l.i1 = q.i1; o = s.limbs[s.sp[q.i1]]; at, base, dr = (l.at, q.pos(l.at), q.dir(l.at)) if l.order == 2 else q.a1; l.a1 = (at, base, dr); l.w1 = np.minimum(shape(at + (l.p - base) @ dr, o.c, o.L), 1.4)
                if l.order == 2:
                    if len(s.sp) < 250: l.i2 = len(s.sp); s.sp.append(i)
                    l.c = l.col * 1.35; l.w2 = shape(l.u, l.c, l.L) if l.i2 < 255 else l.w2; l.a2 = None
                else:
                    l.i2 = q.i2
                    if l.i2 < 255: o = s.limbs[s.sp[l.i2]]; at, base, dr = (l.at, q.pos(l.at), q.dir(l.at)) if l.order == 3 else q.a2; l.a2 = (at, base, dr); l.w2 = np.minimum(shape(at + (l.p - base) @ dr, o.c, o.L), 1.4)
    # ---- field, mesh, LODs
    def push(s, rmin, minr):
        keep = [i for i, l in enumerate(s.limbs) if l.r[0] >= rmin or l.order == 0]; m = {a: b for b, a in enumerate(keep)}; seg = []; lim = []; s.keep = keep; rng = np.random.default_rng(5); marg = {}
        for i in keep: l = s.limbs[i]; k = l.o['k'] * l.r[0]; marg[i] = max(marg.get(i, 0), k); marg[l.parent] = max(marg.get(l.parent, 0), k)
        for i in keep:
            l = s.limbs[i]; e = len(l.p)
            if rmin > .02: e = max(2, int(np.searchsorted(-l.r, -rmin * .75)) + 1); e = min(e, len(l.p))
            r = np.maximum(l.r, minr)
            for j in range(e - 1): seg.append([*l.p[j], r[j], *l.p[j + 1], r[j + 1], l.sg + l.u[j], l.sg + l.u[j + 1], *l.U[j], *l.U[j + 1], *l.W[j], *l.W[j + 1], m[i]])
            f = l.p[0] if l.parent < 0 else l.p[0] + l.dir(0.) * l.col; k = l.o['k'] * l.r[0]; det = rmin <= .02
            lim.append([*f, k, l.col + 3.2 * l.r[0] + .05, l.o['flute'], l.o['ridge'] if det else 0, rng.uniform(0, 50), marg[i] * .6 + .03, l.o['spacing'], m.get(l.parent, -1)])
        seg, lim = f32(seg), f32(lim); bl = f32(s.blobs or np.zeros((0, 8))); lib.set_tree(len(seg), fp(seg), len(lim), fp(lim), len(bl), fp(bl), 0, None, None)
        g = s.ground; 
        if g is None: g = (2, -20., -20., 40., np.zeros(4))
        lib.set_ground(int(g[0]), C.c_float(g[1]), C.c_float(g[2]), C.c_float(g[3]), fp(f32(g[4])))
        P = np.vstack([s.limbs[i].p for i in keep]); m = max(s.limbs[i].r.max() for i in keep) + .5; s.bb = f32(np.concatenate([P.min(0) - m, P.max(0) + m]))
    def mesh(s):
        out = []; t0 = time.time(); vx = s.o['voxel']
        plan = [(0, vx, vx * 1.05), (.022, vx * 1.6, .024), (.045, vx * 2.4, .045), (.075, vx * 3.2, .06)][:len(s.o['lods'])]
        for lod, ((rmin, v, minr), target) in enumerate(zip(plan, s.o['lods'])):
            s.push(rmin, minr); c = np.zeros(4, np.int32); lib.build(C.c_float(v), fp(s.bb), ip(c)); P = np.zeros((c[0], 3), np.float32); T = np.zeros((c[1], 3), np.int32); lib.get_mesh(fp(P), ip(T)); P, T, shells = biggest(P, T)
            n = len(P); w = s.weight(P); nt = lib.simplify(n, fp(P), len(T), ip(T), fp(w), target, C.c_float(1e9)); T = T[:nt]; u, inv = np.unique(T, return_inverse=True); P = np.ascontiguousarray(P[u]); T = np.ascontiguousarray(inv.reshape(-1, 3).astype(np.int32)); off = lib.snap(len(P), fp(P), len(T), ip(T), C.c_float(max(v, .015))); e = edges(T)
            out.append(s.attribs(P, T, v, lod)); print(f'  {s.name} lod{lod}: {c[0]} verts raw, {shells} shells, {off * 100:.1f} cm off before snapping, lost {c[2]} -> {nt} tris, {len(out[-1]["pos"])} verts, open edges {e}, {time.time() - t0:.0f} s', flush=True)
        s.lods = out
    def weight(s, P): d, i = cKDTree(np.vstack([s.limbs[k].p for k in s.keep])).query(P, workers=3); r = np.concatenate([s.limbs[k].r for k in s.keep])[i]; w = 1 / np.maximum(r, .03) ** 1.15; y = P[:, 1]; z = s.o.get('focus'); w = w * (z(P) if z else 1); return f32(w)
    def attribs(s, P, T, v, lod):
        n = len(P); nd = 40 if lod < 2 else 20; k = np.arange(nd) + .5; ph = k * 2.39996; ct = np.sqrt(1 - k / nd); st = np.sqrt(k / nd); dirs = f32(np.stack([np.cos(ph) * st, np.sin(ph) * st, ct], 1)); N = np.zeros((n, 3), np.float32); ao = np.zeros(n, np.float32); H = np.zeros((n, 12), np.float32); fv = np.zeros(n, np.float32)
        lib.attribs(n, fp(P), C.c_float(max(v * 1.1, .018)), nd, fp(dirs), fp(N), fp(ao), fp(H), fp(fv)); 
        # a normal that disagrees with its own facets (thin twigs) falls back to the facets
        fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]); vn = np.zeros((n, 3)); [np.add.at(vn, T[:, c], fn) for c in range(3)]; vn = norm(vn); bad = (N * vn).sum(1) < .35; N[bad] = vn[bad]; N = norm(N * .75 + vn * .25)
        keep = np.array(s.keep); id = np.where(H[:, [0, 6]] >= 0, keep[H[:, [0, 6]].astype(int).clip(0)], -1); lim = s.limbs
        # each triangle carries one pair of limbs: nearest at its middle + the relative it grows from / into
        dist = {}; tri = []; cen = P[T].mean(1)
        cand = [sorted({int(x) for v3 in t for x in id[v3] if x >= 0}) for t in T]; need = sorted({l for c in cand for l in c}); LP = {l: near(lim[l], P) for l in need}
        for t, c in zip(T, cand):
            a = min(c, key=lambda l: LP[l][0][t].sum()); b = [l for l in c if l != a and (lim[l].parent == a or lim[a].parent == l or lim[l].parent == lim[a].parent)]; b = min(b, key=lambda l: LP[l][0][t].sum()) if b else a
            if b != a: 
                k = blendk(lim[a], lim[b]); 
                if (LP[b][0][t] - LP[a][0][t]).min() > k: b = a
            tri.append((min(a, b), max(a, b)))
        vm = {}; V = []; I = []
        for t, pr in zip(T, tri):
            for x in t:
                k = (int(x), pr); 
                if k not in vm: vm[k] = len(V); V.append(k)
                I.append(vm[k])
        ix = np.array([k[0] for k in V]); a = np.array([k[1][0] for k in V]); b = np.array([k[1][1] for k in V]); m = len(V); MA, MB = np.zeros((m, 3)), np.zeros((m, 3)); wb = np.zeros(m); mapw = np.zeros(m); w1, w2, i1, i2 = np.zeros(m), np.zeros(m), np.zeros(m, int), np.zeros(m, int); moss = np.zeros(m)
        for j in range(m):
            x, la, lb = ix[j], lim[a[j]], lim[b[j]]; da, sa, oa = (LP[a[j]][q][x] for q in range(3)); MA[j] = [*oa, la.sg + sa]; W = [(la, sa)]
            if a[j] != b[j]: db, sb, ob = (LP[b[j]][q][x] for q in range(3)); MB[j] = [*ob, lb.sg + sb]; k = blendk(la, lb); wb[j] = sstep(-k, k, da - db); W.append((lb, sb)); mapw[j] = headon(N[x], la, sa, lb, sb, wb[j])
            W = [(l, np.interp(u, l.u, l.w1), np.interp(u, l.u, l.w2)) for l, u in W]; t = wb[j]; w1[j] = W[0][1] if len(W) == 1 else W[0][1] * (1 - t) + W[1][1] * t; w2[j] = W[0][2] if len(W) == 1 else W[0][2] * (1 - t) + W[1][2] * t
            i1[j] = next((l.i1 for l, *_ in sorted(W, key=lambda q: -q[1]) if l.i1 < 255), 255); i2[j] = next((l.i2 for l, *_ in sorted(W, key=lambda q: -q[2]) if l.i2 < 255), 255)
        p, nn = P[ix], N[ix]; r = np.array([lim[k].rad(0) for k in a]); y = p[:, 1]; moss = s.o['moss'] * (sstep(.1, .85, nn[:, 1]) * sstep(.05, .16, r) + .8 * sstep(1.6, -.1, y) * .8 + .25 * sstep(.75, .35, ao[ix])) * sstep(s.H * .95, s.H * .3, y)
        return dict(pos=p, nor=nn, ma=MA, mb=MB, wb=mapw, ao=ao[ix], moss=clamp(moss), i1=i1, i2=i2, w1=w1, w2=w2, layer=np.full(m, s.o['layer']), idx=np.array(I, np.int32), nt=len(T), err=float(np.abs(fv).mean()))
def blendk(a, b): c = a if a.parent >= 0 and (b.parent < 0 or a.order > b.order) else b; return max(.02, .55 * c.r[0])
def headon(n, la, sa, lb, sb, w):
    """Where the surface faces along a limb (the trunk right under a fork), that limb's bark would smear or shrink: the other one draws it."""
    pa, pb = (sstep(.45, .80, abs(float(n @ l.dir(clamp(u, 0, l.L))))) for l, u in ((la, sa), (lb, sb))); x, y = (1 - w) * (1 - .97 * pa), w * (1 - .97 * pb); return y / max(x + y, 1e-6)
def near(l, P):
    """distance to the limb's surface, arc position, cross-section offset for all points (vectorised)"""
    a, b = l.p[:-1], l.p[1:]; ab = b - a; L2 = (ab ** 2).sum(1); D = np.full(len(P), 1e9); S = np.zeros(len(P)); O = np.zeros((len(P), 2))
    lo, hi = l.p.min(0) - 1.5, l.p.max(0) + 1.5; I = np.flatnonzero(((P > lo) & (P < hi)).all(1))
    for q in np.array_split(I, len(I) // 4000 + 1):
        if not len(q): continue
        d = P[q][:, None] - a[None]; t = clamp((d * ab).sum(2) / L2); o = d - ab * t[..., None]; e = np.linalg.norm(o, axis=2) - (l.r[:-1] + (l.r[1:] - l.r[:-1]) * t); k = e.argmin(1); z = np.arange(len(q)); D[q] = e[z, k]; tt = t[z, k]; S[q] = l.u[k] + (l.u[k + 1] - l.u[k]) * tt; ov = (d * ab).sum(2)[z, k] / L2[k] - tt; S[q] += np.where((k == 0) | (k == len(a) - 1), ov, 0) * np.sqrt(L2[k]); o = o[z, k]; U = l.U[k] + (l.U[k + 1] - l.U[k]) * tt[:, None]; W = l.W[k] + (l.W[k + 1] - l.W[k]) * tt[:, None]; O[q] = np.stack([(o * U).sum(1), (o * W).sum(1)], 1)
    return D, S, O
def biggest(P, T):
    from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
    n = len(P); k, lab = connected_components(coo_matrix((np.ones(len(T) * 2), (np.r_[T[:, 0], T[:, 1]], np.r_[T[:, 1], T[:, 2]])), shape=(n, n)), directed=False); big = np.bincount(lab[T[:, 0]]).argmax(); keep = lab == big; m = np.cumsum(keep) - 1; T = T[lab[T[:, 0]] == big]; return np.ascontiguousarray(P[keep]), np.ascontiguousarray(m[T].astype(np.int32)), k
def edges(T): e = np.sort(np.vstack([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1); _, c = np.unique(e, axis=0, return_counts=True); return int((c % 2).sum())

# ============================================================ species
exec(open(ROOT + '/tools/bake-trees-species.py').read())
if __name__ == '__main__': main(sys.argv[1:] or ['all'])
