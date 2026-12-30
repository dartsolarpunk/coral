# The species, included by bake-trees.py. Compass: x = east, z = south, az = atan2(z, x). Sizes in metres.
PI = np.pi
def ground_patch(x0, z0, half=10., n=81):
    """Terrain around a spot relative to its centre, straight from src/world/layout.js."""
    f = f'{TMP}/ground_{x0}_{z0}.json'
    if not os.path.exists(f):
        js = f"import('{ROOT}/src/world/layout.js').then(L=>{{const h0=L.height({x0},{z0}),o=[],n={n};for(let j=0;j<n;j++)for(let i=0;i<n;i++)o.push(L.height({x0}-{half}+i*{2*half/(n-1)},{z0}-{half}+j*{2*half/(n-1)})-h0);require('fs').writeFileSync('{f}',JSON.stringify(o))}})"
        subprocess.check_call(['node', '-e', js])
    h = np.array(json.load(open(f)), np.float32); return (n, -half, -half, 2 * half / (n - 1), h)
def ground_at(g, x, z): n, x0, z0, st, h = g; u, v = clamp((x - x0) / st, 0, n - 1.001), clamp((z - z0) / st, 0, n - 1.001); i, j = int(u), int(v); a, b = u - i, v - j; q = h.reshape(n, n); return (q[j, i] * (1 - a) + q[j, i + 1] * a) * (1 - b) + (q[j + 1, i] * (1 - a) + q[j + 1, i + 1] * a) * b

def root(T, az, r0, length, y0, trunk=0, wob=.35, forks=2, gy=None, arch=0., order=1, start=None, r1=.03, at=None, dive=.35, lift=.30):
    """A root leaves the trunk at height y0, slides down to the ground, wanders outward, rides over what lies there and dives. Forks on the way."""
    rng = T.rng; q = T.limbs[trunk]; gy = gy or (lambda x, z: 0.); step = .16; n = max(6, int(length / step)); a = az; 
    if start is None: i = int(np.argmin(np.abs(q.p[:, 1] - y0))); p = q.p[i].copy(); at = q.u[i]; R = q.r[i]
    else: p = np.array(start, float); R = 0.
    x, z = p[0], p[2]; y = p[1]; P = [p.copy()]; rr = [r0]; ph = rng.uniform(0, 6.28)
    for k in range(1, n + 1):
        t = k / n; a += rng.normal() * wob * .28; a += (az - a) * .06; x += np.cos(a) * step; z += np.sin(a) * step; r = r0 * (1 - t) ** .8 + r1 * t; out = k * step
        g = gy(x, z) + r * lift + arch * np.sin(PI * clamp((out - R * .8) / 2.2)) + .05 * np.sin(out * 2.1 + ph) * (1 - t); g -= dive * sstep(.72, 1, t)
        if start is None: fall = y0 * np.exp(-((max(0, out - R * .45)) / (R * .95)) ** 1.5); yy = g + max(0, fall - .02)
        else: yy = y + (g - y) * clamp(k / 4)
        y = yy; P.append(A3(x, y, z)); rr.append(r)
    me = T.add(Limb(P, rr, trunk, at, order, 'root', flute=.10, ridge=.016, spacing=.09, k=2.1 if start is None else 1.5, flare=.18)); L = T.limbs[me]
    for f in range(forks):
        u = L.L * rng.uniform(.38 + .22 * f, .55 + .22 * f); r = L.rad(u)
        if r < .045: continue
        sd = 1 if (f + int(az * 7)) % 2 else -1; d = L.dir(u); root(T, np.arctan2(d[2], d[0]) + sd * rng.uniform(.5, .85), r * .74, (L.L - u) * rng.uniform(.8, 1.15), 0, me, wob, forks - 1, gy, 0, order + 1, L.pos(u), r1, u, dive, lift)
    return me
def cloud(rng, L, n, t0, rad, flat=.6): u = rng.uniform(t0, 1.0, n) * L.L; v = norm(rng.normal(size=(n, 3))) * (rng.uniform(0, 1, (n, 1)) ** .45) * rad; v[:, 1] *= flat; return L.pos(u) + v
def standing(T, l, a, b, wide=1.15, high=2.0, low=.35):
    """No leaves or twigs where the cat walks along limb l between arc a and b."""
    L = T.limbs[l]; Q = L.pos(np.linspace(a, b, 14)); T.clear.append(lambda p: bool(((np.hypot(Q[:, 0] - p[0], Q[:, 2] - p[2]) < wide) & (p[1] > Q[:, 1] - low) & (p[1] < Q[:, 1] + high)).any()))

def vine_limb(T, x, y, z, y0, r0=.17, seed=0):
    """A real limb that leaves the trunk at height y0 and passes through x,y,z: a swinging vine hangs from there (src/game/vines.js). Own dice, so the rest of the tree stays as it was."""
    dice, T.rng = T.rng, np.random.default_rng(700 + seed); q = T.limbs[0]; b = q.p[int(np.argmin(np.abs(q.p[:, 1] - y0)))]; dx, dy, dz = x - b[0], y - b[1], z - b[2]; D = np.hypot(dx, dz); w = T.rng.normal(size=2) * .035 * D
    l = T.limb(0, y0, np.arctan2(dz, dx), [(D * .22, dy * .10, 0), (D * .5, dy * .45 - .012 * D, w[0]), (D * .8, dy * .86, w[1]), (D, dy, 0), (D + .75, dy + .42, w[0] * .6), (D + 1.35, dy + .95, w[1])], r0, .034, k=2.0, flare=.45, flute=.14, ridge=.022, spacing=.10, step=.16, gnarl=.045, freq=.3)
    q = T.limbs[l]; n = []
    for u, sd in ((.5, 1), (.7, -1)):
        u *= q.L; b, dd = q.pos(u), q.dir(u); a = np.arctan2(dd[2], dd[0]) + sd * T.rng.uniform(.75, 1.05); g = A3(np.cos(a), 0, np.sin(a)); ln = T.rng.uniform(1.3, 1.9); n.append(T.curve([b, b + g * ln * .5 + A3(0, ln * .28, 0), b + g * ln + A3(0, ln * .62, 0)], q.rad(u) * .6, .024, l, u, 2, step=.16, gnarl=.05, k=1.8, flute=.09, ridge=.014, spacing=.1))
    T.vined = getattr(T, 'vined', []) + [(l, n)]; T.rng = dice; T.clear.append(lambda p: p[1] < y + .12 and np.hypot(p[0] - x, p[2] - z) < 2.6 and p[1] > y - 7.5); return l
def vine_leaves(T, rad=1.2, step=.2):
    """Twigs of the vine limbs, grown after everything else."""
    for l, n in getattr(T, 'vined', []):
        dice, T.rng = T.rng, np.random.default_rng(800 + l); A = np.vstack([cloud(T.rng, T.limbs[l], 90, .5, rad, .6)] + [cloud(T.rng, T.limbs[k], 40, .4, rad * .8, .6) for k in n]) + A3(0, .3, 0); A = A[[not T.bare(q) for q in A]]; T.colonise(A, [(l, .5)] + [(k, .35) for k in n], step=step, dk=.45, up=.12, clear=T.bare); T.rng = dice

def elder():
    T = Tree('elder', 21., 11, voxel=.024, lods=(32000, 9000, 2600, 700), layer=1, tip=.0095, moss=1.); rng = T.rng; T.ground = ground_patch(0, 26); half = ground_at
    ctrl = crom([(0, -.9, 0), (0, 0, 0), (-.08, 1.4, .02), (.10, 3.1, .12), (.26, 4.9, .04), (.12, 6.8, -.16), (-.16, 8.6, -.10), (-.05, 10.4, .14), (.38, 12.4, .26), (.56, 14.6, .12), (.42, 16.6, -.05), (.55, 18.6, .1), (.6, 19.8, .15)], .2)
    ry = lambda y: np.interp(y, [-.9, 0, .5, 1.1, 2., 3.2, 4.6, 5.8, 7., 8.4, 9.8, 11.4, 13, 14.8, 16.6, 18.6, 19.8], [1.75, 1.62, 1.46, 1.30, 1.15, 1.08, 1.13, 1.16, 1.06, .90, .68, .53, .45, .38, .22, .10, .04])
    T.add(Limb(ctrl, ry(ctrl[:, 1]), flute=.21, ridge=.05, spacing=.20, twist=.20))
    R = [(.55, 3.35, .78, .62, .70), (-1.35, 3.75, .56, .40, .46), (2.15, 3.15, .42, .34, .46), (-3.45, 1.15, .66, .46, .60), (2.65, -2.75, .7, .5, .6), (-2.3, -3.1, .6, .42, .52), (-.35, 4.55, .34, .26, .30), (4.1, 1.7, .4, .28, .36)] # x, z, rx, ry, rz of the mossy rocks the roots ride over
    G = lambda x, z: ground_at(T.ground, x, z); T.rockspec = [(x, G(x, z) + b * .25, z, a, b, c) for x, z, a, b, c in R]
    def top(x, z):
        g = G(x, z)
        for rx, ry_, rz, a, b, c in T.rockspec: q = ((x - rx) / a) ** 2 + ((z - rz) / c) ** 2; g = max(g, ry_ + b * np.sqrt(max(0, 1 - q)) * .92) if q < 1 else g
        return g
    for az, r0, ln, y0, arch, fk in [(1.38, .54, 7.0, 1.8, .10, 3), (1.93, .46, 6.4, 1.5, .0, 2), (2.55, .60, 8.0, 1.95, .24, 3), (3.25, .42, 6.0, 1.45, .0, 2), (3.85, .50, 7.0, 1.7, .1, 2), (4.55, .44, 6.4, 1.5, .0, 2), (5.15, .48, 6.8, 1.65, .12, 2), (5.8, .42, 5.8, 1.45, 0., 2), (.12, .58, 7.2, 1.9, .20, 3), (.78, .46, 6.4, 1.55, .0, 3)]: root(T, az, r0, ln, y0, 0, .42, fk, top, arch, lift=.46)
    M = [T.limb(0, 4.9, .14, [(1.2, .38, 0), (2.6, .82, .15), (4.4, .92, -.1), (6.2, 1.42, -.5), (8.2, 1.55, .1), (10.2, 2.3, .6), (11.7, 2.9, .3)], .50, .075, gnarl=.13, freq=.32),
         T.limb(0, 5.7, PI - .18, [(1.3, .55, 0), (2.8, 1.15, .2), (4.5, 1.75, -.2), (6.3, 2.75, -.6), (8.3, 3.1, 0), (10.0, 3.9, .5), (11.4, 4.6, .2)], .54, .075, gnarl=.14, freq=.32),
         T.limb(0, 6.6, -PI / 2 - .25, [(1.2, .45, 0), (2.8, .95, -.3), (4.8, 1.35, .2), (6.9, 2.2, .5), (9.0, 2.7, 0), (10.6, 3.4, -.3)], .43, .07, gnarl=.14, freq=.32),
         T.limb(0, 7.4, PI / 2 + .62, [(1.2, .42, 0), (2.7, .85, .3), (4.6, 1.35, 0), (6.6, 2.2, -.4), (8.6, 2.8, 0), (10.1, 3.6, .3)], .41, .065, gnarl=.14, freq=.32),
         T.limb(0, 8.0, -.78, [(1.0, .75, 0), (2.3, 1.9, .2), (4.0, 2.8, 0), (6, 3.8, -.4), (8, 5.0, 0), (9.4, 6.0, .3)], .42, .06, gnarl=.14, freq=.32),
         T.limb(0, 8.9, .98, [(1.1, .42, 0), (2.5, .82, -.2), (4.2, 1.35, 0), (6.0, 2.4, .4), (7.9, 3.4, 0), (9.0, 4.3, 0)], .36, .06, gnarl=.14, freq=.32),
         T.limb(0, 8.3, -2.5, [(.7, 1.0, 0), (1.6, 2.6, .2), (2.8, 4.1, 0), (4.5, 5.5, -.4), (6.2, 6.8, 0), (7.4, 8.1, .2)], .48, .06, gnarl=.14, freq=.32),
         T.limb(0, 10.3, 2.55, [(.8, .8, 0), (2., 2., .2), (3.6, 3.1, 0), (5.2, 4.4, -.3), (6.5, 5.8, 0)], .33, .05, gnarl=.14, freq=.32)]
    N = [T.limb(0, y, a, [(1.0, .26, 0), (2.3, .5, .1), (3.6, 1.1, 0), (4.7, 1.9, -.1)], .25, .045) for y, a in ((14.5, 1.2), (14.9, 3.3), (14.7, 5.35))]
    for l in M: T.limbs[l].o.update(flute=.16, ridge=.034, twist=float(rng.uniform(-.25, .25)), k=2.0, flare=.45)
    # secondary forks on the great limbs, thick enough to read as limbs
    F = []
    for l, u, az, rise, ln, r in [(0, 5.3, -.75, 1.6, 4.6, .19), (0, 7.4, .85, .5, 4.4, .16), (1, 4.6, .75, 2.5, 4.6, .24), (1, 7.0, -.8, .8, 4.2, .16), (2, 4.6, .8, 1.5, 4.5, .18), (2, 6.6, -.85, .9, 3.8, .14), (3, 4.4, -.8, 1.6, 4.4, .17), (3, 6.4, .85, 1.0, 3.8, .14), (4, 3.6, .85, 1.5, 4.0, .17), (4, 6.0, -.8, 1.2, 3.4, .13), (5, 4.0, -.8, 1.4, 3.8, .15), (6, 3.2, .8, 1.8, 4.0, .19), (6, 5.4, -.85, 1.6, 3.6, .15), (7, 3.2, .8, 1.3, 3.2, .13)]:
        q = T.limbs[M[l]]; b, d = q.pos(u), q.dir(u); a = np.arctan2(d[2], d[0]) + az; e, w = A3(np.cos(a), 0, np.sin(a)), A3(-np.sin(a), 0, np.cos(a)); j = rng.normal(size=3) * .25
        F.append(T.curve([b, b + e * ln * .3 + A3(0, rise * .35, 0) + w * j[0], b + e * ln * .65 + A3(0, rise * .6, 0) - w * j[0], b + e * ln + A3(0, rise, 0) + w * j[1]], r, .04, M[l], u, 2, gnarl=.08, k=1.8, flute=.1, ridge=.018))
    for l, a, b in ((M[0], .9, 5.2), (M[1], .9, 4.4), (M[2], .9, 4.4), (M[3], .9, 4.4), (M[5], .9, 4.0), (N[0], .3, 3.0), (N[1], .3, 3.0), (N[2], .3, 3.0)): standing(T, l, a, b)
    T.clear.append(lambda p: p[1] > 15.2 and p[1] < 18.6 and (abs(np.arctan2(p[0] - .5, p[2])) < .55 or abs(np.arctan2(p[0] - .5, p[2]) + 2.76) < .42)) # windows to the beach and to the Lookout
    T.clear.append(lambda p: np.hypot(p[0], p[2]) < 3.0 and p[1] < 12)
    T.clear.append(lambda p: p[1] < 3.9)
    A = [cloud(rng, T.limbs[l], 270, .40, 2.6, .6) for l in M] + [cloud(rng, T.limbs[l], 110, .45, 2.0, .6) for l in F] + [cloud(rng, T.limbs[l], 120, .55, 2.2, .6) for l in N] + [cloud(rng, T.limbs[0], 240, .84, 3.2, .6) + A3(0, .5, 0)]; A = np.vstack(A); A = A[[not T.bare(p) for p in A]]
    T.colonise(A, [(l, .45) for l in M] + [(l, .35) for l in F] + [(l, .6) for l in N] + [(0, .9)], dk=.5, up=.08, droop=.2, clear=T.bare)
    T.foliate(every=.27, rmax=.05, size=1.0)
    for l, u, h in ((0, 2.75, 1), (1, 2.9, 1), (2, 2.7, 1), (3, 2.7, 1), (5, 2.6, 1)): pass
    # burls and an old hollow
    for y, a, r, f, k, op in ((2.3, 2.3, .34, .80, .35, 0), (3.6, .5, .30, .85, .30, 0), (4.0, 1.75, .28, .9, .3, 0), (1.5, 3.7, .36, .8, .4, 0), (6.2, 1.25, .30, .85, .3, 0), (4.55, 1.45, .17, 1.05, .12, 1), (3.3, -1.0, .3, .85, .3, 0)): c = A3(*[np.interp(y, ctrl[:, 1], ctrl[:, i]) for i in range(3)]); q = c + A3(np.cos(a), 0, np.sin(a)) * ry(y) * f; T.blobs.append([*q, r, r * (1.2 if op == 0 else 1.75), r, k, op])
    # what grows on it
    T.ivy = [(1.62, 0., 5.6), (1.15, .2, 3.6), (2.45, 0., 4.8), (.2, 0., 4.2), (3.6, 0., 3.4), (4.7, .2, 3.8), (-.6, 0., 3.0)]
    T.perch = [(M[5], .95), (M[0], .95), (M[1], .95), (M[2], .95), (M[3], .95), (N[0], .9), (N[1], .9), (N[2], .9)]; T.topH = 14.75 / 21; T.axis = [0]; T.lantern = (M[0], 3.55)
    T.o['focus'] = lambda P: 1 + 2.2 * sstep(6.5, 2., P[:, 1]) * sstep(6., 2.5, np.hypot(P[:, 0], P[:, 2])) + .8 * sstep(10, 5, P[:, 1]); return T

def broad(name, seed, H, r, fork, lean, limbs, leader, crown, twist=.12, **o):
    """fork = height of the main fork; limbs = [(y, az, slope0, length, r0, lift)], leader = lean of the axis above the fork; first `perches` limbs carry the cat."""
    T = Tree(name, H, seed, **{**dict(layer=0), **o}); rng = T.rng; w = rng.uniform(0, 6.28); d = A3(np.cos(w), 0, np.sin(w)); e = A3(-d[2], 0, d[0])
    pts = [(0, -.5, 0), (0, 0, 0)] + [tuple(d * lean * 1.35 * f(y / H) + e * lean * 1.35 * g(y / H) + A3(0, y, 0)) for y in np.linspace(.12, .93, 7) * H for f, g in [(lambda t: np.sin(t * 5.2) * .8 * min(1, t * 5), lambda t: (np.cos(t * 6.1) - 1) * .55)]]; tilt, ta = o.get('tilt', 0.), o.get('tiltaz', 0.); pts = [(x + np.cos(ta) * tilt * H * (1.5 * max(0, yy / H) - .75 * max(0, yy / H) ** 2), yy, z + np.sin(ta) * tilt * H * (1.5 * max(0, yy / H) - .75 * max(0, yy / H) ** 2)) for x, yy, z in pts]; p = crom(pts, .16); y = p[:, 1] / H; fk = fork / H; dead = o.get('dead', 0)
    kx = [-.05, 0, .03, .08, min(.2, fk * .6), fk - .02, fk + .1, max(.62, fk + .14), max(.75, fk + .2), .93]; rad = r * np.interp(y, kx, [1.55, 1.42, 1.22, 1.06, 1.0, .92, .72, .55, .34, .30 if dead else .06]); T.add(Limb(p, rad, flute=.19, ridge=.03, spacing=.11, twist=twist)); nr = int(rng.integers(5, 7)); a0 = rng.uniform(0, 6.28)
    for i in range(nr): root(T, a0 + i * 6.283 / nr + rng.uniform(-.25, .25), r * rng.uniform(.40, .52), r * rng.uniform(4.2, 6.2), r * rng.uniform(1.3, 1.8), 0, .3, 1, None, 0., r1=.03, dive=.28)
    M = []
    for (yy, az, sl, ln, r0, lift) in limbs:
        n = 5; c = []; u = 0.; v = 0.; el = sl
        for k in range(n): el = sl + lift * ((k + .2) / n) ** 1.3; u += np.cos(el) * ln / n; v += np.sin(el) * ln / n; c.append((u, v, rng.normal() * o.get('wob', .05) * ln * (k > 0)))
        M.append(T.limb(0, yy, az, c, r0, r0 * .42 if dead else .035, k=2.0, flare=.45, flute=.15, ridge=.022, spacing=.10, step=.16, gnarl=2 * o.get('wob', .05), freq=.3, twist=float(rng.uniform(-.3, .3))))
    F = []
    for i, l in enumerate(M):
        q = T.limbs[l]
        for f in range(2 if q.L > 2.6 else 1): u = q.L * (.46 + .22 * f); b, dd = q.pos(u), q.dir(u); a = np.arctan2(dd[2], dd[0]) + (.8 if (i + f) % 2 else -.8) * rng.uniform(.8, 1.2); g = A3(np.cos(a), 0, np.sin(a)); ln = q.L * rng.uniform(.34, .46); F.append(T.curve([b, b + g * ln * .5 + A3(0, ln * rng.uniform(.12, .3), 0), b + g * ln + A3(0, ln * rng.uniform(.25, .55), 0)], q.rad(u) * .66, .024, l, u, 2, step=.16, gnarl=.05, k=1.8, flute=.09, ridge=.012, spacing=.1))
    for i, (vx, vy, vz, y0) in enumerate(o.get('vines', ())): vine_limb(T, vx, vy, vz, y0, .19 * clamp(r / .42, .9, 1.4), seed * 3 + i)
    np_ = o.get('perches', 3); 
    for l in M[:np_]: standing(T, l, r * 1.2, r + 2.3, 1.05, 1.75, .3)
    T.clear += [lambda p, c=fort_clear(fort_trees()[o['fort']]): c(p, .6)] if 'fort' in o else []; T.clear.append(lambda p: p[1] < H * .30); ax = lambda h, i: np.interp(h, p[:, 1], p[:, i]); T.clear.append(lambda q: np.hypot(q[0] - ax(q[1], 0), q[2] - ax(q[1], 2)) < H * o.get('open', .11) and q[1] < H * .72)
    s = H / 11; na, cr = crown; na = int(na * 1.75); A = [cloud(rng, T.limbs[l], na, .48, cr * s, .68) for l in M] + [cloud(rng, T.limbs[l], na // 3, .5, cr * .72 * s, .7) for l in F] + [cloud(rng, T.limbs[0], na, .86, cr * 1.15 * s, .7)]; A = np.vstack(A); A = A[[not T.bare(q) for q in A]]
    T.colonise(A[::3] if dead else A, [(l, .42) for l in M] + [(l, .35) for l in F] + [(0, .8)], step=.2, dk=.45 * clamp(s, .75, 1.2), up=.12, clear=T.bare); vine_leaves(T); dead or T.foliate(every=.27, rmax=.036, size=.88 * o.get('spray', 1.))
    for i in range(2): yy = rng.uniform(.16, .8) * fork; a = rng.uniform(0, 6.28); c = A3(*[np.interp(yy, p[:, 1], p[:, k]) for k in range(3)]) + A3(np.cos(a), 0, np.sin(a)) * r * .85; T.blobs.append([*c, r * .34, r * .42, r * .34, r * .35, 0])
    T.perch = [(M[k], T.limbs[0].rad(np.interp(limbs[k][0], p[:, 1], T.limbs[0].u)) * .0 + .95) for k in range(np_)]; T.topH = o.get('top', limbs[0][0] / H + .03); T.axis = [0]; T.o['focus'] = lambda P: 1 + 1.2 * sstep(H * .5, H * .1, P[:, 1]); return T
def broadA(): return broad('broadA', 21, 11, .43, 4.6, .42, [(5.7, .3, .16, 5.0, .235, .75), (5.2, 2.5, .22, 5.0, .235, .8), (4.7, 4.5, .20, 5.2, .24, .7), (6.6, 1.4, .55, 3.9, .17, .5), (7.2, 3.6, .6, 3.6, .16, .4), (7.9, 5.6, .7, 3.0, .13, .3)], 0, (74, 1.75), .16)
def broadB(): return broad('broadB', 34, 11, .47, 3.8, .55, [(5.3, 5.9, .14, 5.8, .25, .6), (4.4, 1.7, .26, 5.6, .26, .55), (4.9, 3.7, .18, 5.6, .25, .6), (6.0, .8, .75, 4.4, .20, -.2), (6.6, 2.8, .8, 4.0, .18, -.2), (7.3, 4.8, .8, 3.4, .15, -.2)], 0, (76, 1.8), -.2, lods=(8000, 2600, 860, 460))
def broadC(): return broad('broadC', 47, 11, .41, 5.0, .75, [(6.0, 1.2, .18, 4.6, .225, .85), (5.4, 3.4, .24, 4.7, .23, .8), (5.7, 5.2, .15, 4.5, .22, .9), (7.0, 2.2, .6, 3.6, .16, .4), (7.6, 4.3, .65, 3.2, .14, .4), (8.2, .2, .8, 2.8, .12, .2)], 0, (72, 1.7), .3)
def broadD(): return broad('broadD', 58, 11, .44, 4.2, .35, [(5.5, 2.2, .20, 5.0, .235, .8), (5.0, 4.4, .16, 5.2, .24, .75), (5.9, .1, .18, 4.9, .23, .85), (6.3, 3.3, .85, 4.6, .21, .1), (7.4, 1.2, .7, 3.5, .15, .3), (7.9, 5.4, .75, 3.1, .13, .3)], 0, (74, 1.75), -.12)
def youngA(): return broad('youngA', 63, 6.6, .155, 2.6, .35, [(2.9, .5, .55, 2.7, .075, .5), (3.4, 2.7, .6, 2.5, .07, .4), (3.8, 4.7, .6, 2.3, .065, .4), (4.5, 1.6, .75, 1.8, .055, .3), (5.0, 3.8, .8, 1.5, .045, .2)], 0, (30, 1.55), .2, perches=0, voxel=.012, lods=(2200, 800, 300, 170), tip=.0075, spray=1.05)
def youngB(): return broad('youngB', 77, 6.0, .17, 2.3, .5, [(2.5, 1.0, .7, 3.0, .10, .2), (2.8, 3.1, .75, 2.9, .095, .2), (3.2, 5.0, .6, 2.6, .085, .4), (4.0, 2.0, .8, 1.8, .06, .1), (4.4, 4.2, .8, 1.6, .05, .1)], 0, (34, 1.7), -.3, perches=0, voxel=.012, lods=(2200, 800, 300, 170), tip=.0075, spray=1.05)

_FORT = """import('%s/src/world/layout.js').then(L=>{const o={};for(const t of L.CLIMB_TREES){if(!t.fort&&t.h<20||t.id==='elder')continue;const y0=L.height(t.x,t.z),M=[.1,.25,.4,.6,.85],a=new Uint8Array(97*129*97);let k=0;for(let j=0;j<129;j++)for(let i=0;i<97;i++)for(let l=0;l<97;l++){const x=t.x-12+i*.25,z=t.z-12+l*.25,y=y0+j*.25;let v=0;for(let m=0;m<5&&!v;m++)if(L.fortClear(x,y,z,M[m]))v=m+1;a[k++]=v}o[t.id]={...t,y0,clear:Buffer.from(a).toString('base64')}}require('fs').writeFileSync('%s',JSON.stringify(o))})"""
def fort_trees():
    """The trees round the loft with a map of the room layout.fortClear keeps free (25 cm cells, value = smallest margin that hits)."""
    f = f'{TMP}/fort.json'
    if not os.path.exists(f) or os.path.getmtime(f) < os.path.getmtime(ROOT + '/src/world/layout.js'): subprocess.check_call(['node', '-e', _FORT % (ROOT, f)])
    return json.load(open(f))
def fort_clear(t):
    import base64; a = np.frombuffer(base64.b64decode(t['clear']), np.uint8).reshape(129, 97, 97); M = [.1, .25, .4, .6, .85]
    def c(p, m=.1): i, j, k = int(round((p[0] + 12) * 4)), int(round(p[1] * 4)), int(round((p[2] + 12) * 4)); v = a[j, i, k] if 0 <= i < 97 and 0 <= j < 129 and 0 <= k < 97 else 0; return bool(v and M[v - 1] <= m + .01)
    return c
VINES = {'giantC': [(2.17, 19.53, 5.20, 18.0)], 'giantD': [(-2.02, 22.56, -4.90, 20.2)]} # local places of the vines in vines.js
def giant(name, tid, seed):
    """One of the four that carry the Castaway Loft: a straight buttressed column up through the boards, a wide crown round and above them."""
    t = fort_trees()[tid]; H, r, deck = t['h'], t['r'], t['deck'] - t['y0']; clear = fort_clear(t); T = Tree(name, H, seed, voxel=.028, lods=(9000, 2600, 760, 240), layer=1, moss=1., tip=.0095); rng = T.rng; T.ground = ground_patch(round(t['x'], 3), round(t['z'], 3)); wa = rng.uniform(0, 6.28)
    y = np.linspace(-.9, H * .955, 60); k = .35 * sstep(deck + 3, H, y); ctrl = crom(np.stack([np.cos(wa) * k * np.sin(y * .5), y, np.sin(wa) * k * np.sin(y * .5)], 1), .2)
    d = (deck + 2) / H; rad = lambda y: r * np.interp(y / H, [-1, 0, d, d + (.955 - d) * .45, d + (.955 - d) * .75, .955], [1, 1, .76, .50, .26, .06]) + r * .34 * np.exp(-np.maximum(0, y) / .55); T.add(Limb(ctrl, rad(ctrl[:, 1]), flute=.055, ridge=.028, spacing=.17, twist=.05))
    G = lambda x, z: ground_at(T.ground, x, z); hatch = np.arctan2(np.cos(t['hatch']), np.sin(t['hatch'])); nr = 7
    for i in range(nr): root(T, hatch + (i + .5) * 6.283 / nr + rng.uniform(-.12, .12), r * rng.uniform(.40, .50), r * rng.uniform(4.2, 6.0), r * rng.uniform(1.4, 2.0), 0, .3, 2, G, 0., r1=.04, dive=.3)
    bad = lambda l: any(clear(T.limbs[l].pos(u), .1 + float(T.limbs[l].rad(u))) for u in np.arange(T.limbs[l].L * .16, T.limbs[l].L, .2))
    M, F, az = [], [], rng.uniform(0, 6.28)
    def grow(y0, sl, ln, r0, lift, tries=16):
        nonlocal az
        for q in range(tries):
            az += 2.39996; c = []; u = v = 0.; L = ln * (.62 if q > 9 else 1.)
            for i in range(5): el = sl + (q % 3) * .12 + lift * ((i + .2) / 5) ** 1.3; u += np.cos(el) * L / 5; v += np.sin(el) * L / 5; c.append((u, v, rng.normal() * .05 * L * (i > 0)))
            l = T.limb(0, y0, az, c, r0, .035, k=1.9, flare=.45, flute=.13, ridge=.024, spacing=.12, step=.2, gnarl=.10, freq=.3, twist=float(rng.uniform(-.25, .25)))
            if not bad(l): M.append(l); return l
            T.limbs.pop()
    for k in range(5): grow(deck - 1.9 - .28 * (k % 3), .0, rng.uniform(6., 7.2), .24, .55, 12)                          # a skirt that leaves under the boards and comes up round their edge
    for k in range(15): f = k / 14; y0 = deck - 1.0 + (H * .9 - deck + 1.) * f ** 1.1; grow(y0, .10 + .6 * f, 7.4 - 4.4 * f ** 1.1, min(float(rad(np.array(y0))) * .5, .33 - .22 * f), .45)
    for i, l in enumerate(list(M)):
        q = T.limbs[l]
        for f in range(2 if q.L > 4 else 1):
            u = q.L * (.42 + .24 * f); b, dd = q.pos(u), q.dir(u); a = np.arctan2(dd[2], dd[0]) + (.8 if (i + f) % 2 else -.8) * rng.uniform(.8, 1.2); g = A3(np.cos(a), 0, np.sin(a)); ln = q.L * rng.uniform(.32, .44)
            n = T.curve([b, b + g * ln * .5 + A3(0, ln * rng.uniform(.12, .3), 0), b + g * ln + A3(0, ln * rng.uniform(.25, .5), 0)], q.rad(u) * .66, .026, l, u, 2, step=.2, gnarl=.06, k=1.8, flute=.09, ridge=.014, spacing=.1)
            if bad(n): T.limbs.pop()
            else: F.append(n)
    for i, (vx, vy, vz, y0) in enumerate(VINES.get(name, ())): vl = vine_limb(T, vx, vy, vz, y0, .21, seed + i); print('  vine limb', name, 'in the loft\'s way' if bad(vl) else 'free')
    T.clear += [lambda p: clear(p, .6), lambda p: p[1] < deck - 3.2, lambda p: np.hypot(p[0], p[2]) < 1.3 and p[1] < H * .9]
    A = [cloud(rng, T.limbs[l], 120, .42, 1.9, .62) for l in M] + [cloud(rng, T.limbs[l], 60, .4, 1.5, .62) for l in F] + [cloud(rng, T.limbs[0], 110, .88, 2.2, .7)]; A = np.vstack(A); A = A[[not T.bare(q) for q in A]]
    T.colonise(A, [(l, .42) for l in M] + [(l, .35) for l in F] + [(0, .88)], step=.24, dk=.52, up=.12, clear=T.bare); vine_leaves(T, 1.4, .24); T.foliate(every=.31, rmax=.036, size=1.22)
    T.ivy = [(hatch + 2.2, 0., 5.), (hatch - 1.9, .1, 3.8), (hatch + 3.4, 0., 6.)]; T.topH = (deck - .35) / H; T.axis = [0]; T.o['focus'] = lambda P: 1 + 1.5 * sstep(4., 1., P[:, 1]) + .5 * (P[:, 1] < deck); return T
def giantA(): return giant('giantA', 'giant21', 101)
def giantB(): return giant('giantB', 'giant22', 102)
def giantC(): return giant('giantC', 'giant23', 103)
def giantD(): return giant('giantD', 'giant24', 104)
def broadE(): return broad('broadE', 71, 23, .86, 9.4, .5, [(11.6, 2.6, .12, 7.4, .42, .75), (10.2, .5, .18, 7.8, .44, .7), (12.4, 4.4, .16, 7.0, .39, .8), (14.0, 5.8, .5, 6.2, .30, .5), (14.8, 1.6, .5, 6.0, .28, .5), (16.4, 3.4, .6, 5.0, .22, .4), (17.6, 5.2, .65, 4.2, .18, .3)], 0, (60, 1.05), .1, voxel=.026, lods=(9000, 2600, 760, 240), top=.53, fort='broad25', spray=1.42, vines=[(-2.30, 19.71, 4.50, 18.3)])

# old, wide and low, built like the Elder's children
def oak(): return broad('oak', 131, 9.6, .60, 2.6, .5, [(3.3, .5, .10, 6.4, .34, .75), (2.7, 2.7, .16, 6.2, .36, .7), (3.6, 4.6, .14, 6.3, .33, .8), (4.3, 1.6, .5, 5.2, .26, .4), (4.9, 3.6, .55, 4.8, .23, .4), (5.8, 5.7, .65, 3.9, .18, .3)], 0, (104, 1.95),   .3, open=.14, wob=.028, lods=(9000, 2800, 940, 560))
# a pale mast that carries its crown in flat tiers above the rest
def mast(): return broad('mast', 142, 17, .40, 10.4, .35, [(11.3, .3, .12, 4.4, .15, .5), (10.7, 2.4, .10, 4.6, .155, .5), (12.2, 4.4, .12, 4.3, .14, .5), (13.1, 1.3, .12, 3.7, .12, .5), (14.0, 3.4, .16, 3.1, .10, .5), (14.9, 5.3, .3, 2.3, .08, .4)], 0, (112, 1.12), .06, voxel=.018, open=.07, lods=(7000, 2300, 760, 380), top=.69, spray=1.12, vines=[(5.21, 10.52, -2.26, 9.85)])
# the same mast with three long boughs halfway up, for Whisper Grove: she can leap from tree to tree there. One side (azimuth 4.4) stays bare for a swinging vine.
def mastB(): return broad('mastB', 148, 17, .42, 7.2, .35, [(7.4, .0, .12, 6.8, .24, .45), (8.2, 1.7, .14, 6.0, .22, .5), (9.2, 3.1, .12, 5.4, .20, .5), (11.6, .6, .12, 4.4, .14, .5), (12.4, 2.6, .12, 4.0, .13, .5), (13.4, 5.2, .16, 3.3, .11, .5), (14.6, 1.4, .3, 2.5, .08, .4)], 0, (100, 1.1), -.08, voxel=.018, open=.07, lods=(7600, 2500, 820, 400), top=.66, spray=1.12, vines=[(1.415, 11.84, -5.40, 10.9), (-2.655, 13.06, -5.54, 11.9)])
# pushed over by the sea wind, reaching back up
def lean(): return broad('lean', 153, 7.6, .32, 3.3, .40, [(4.2, .5, .20, 4.0, .17, .8), (3.7, 5.7, .16, 4.2, .18, .7), (4.6, 2.1, .4, 3.0, .15, .7), (5.0, 4.2, .5, 2.6, .12, .6), (5.6, .0, .55, 2.6, .11, .4)], 0, (125, 2.0), .35, tilt=.46, tiltaz=0., lods=(6000, 2000, 680, 360))
# two trunks from one foot
def twin(): return broad('twin', 164, 10.4, .37, 5.2, .40, [(5.9, .4, .22, 3.9, .17, .8), (5.3, 5.2, .25, 4.0, .18, .7), (6.7, 1.8, .55, 3.2, .14, .5), (7.5, 4.0, .6, 2.7, .11, .4), (.75, 2.9, 1.02, 8.4, .29, .28), (8.2, .9, .7, 2.2, .09, .3)], 0, (70, 1.7), .2, lods=(7500, 2400, 820, 460))
# a dead one, bare and broken
def snag(): return broad('snag', 175, 8.4, .40, 4.4, .6, [(5.0, .9, .3, 3.0, .17, .5), (4.4, 3.4, .35, 3.3, .18, .3), (6.0, 5.2, .6, 2.2, .13, .3), (6.7, 2.0, .7, 1.6, .10, .2)], 0, (40, 1.7), .4, dead=1, perches=2, lods=(5000, 1700, 600, 340))

def palm(name, H, r, lean, seed, nf, lods=(2200, 800, 260, 100)):
    T = Tree(name, H, seed, voxel=.013, lods=lods, layer=2, moss=.25); rng = T.rng; n = max(8, int(H / .16)); u = np.linspace(-.06, 1, n); w = .12
    p = np.stack([lean * H * (np.maximum(u, 0) * 1.72 - .72 * u * u), u * H, w * np.sin(np.maximum(u, 0) * 3.6) * min(1, H / 6)], 1); y = u * H
    rad = r * (1 - .30 * clamp(u)) + r * .95 * np.exp(-np.maximum(0, y + .05) / .30) + r * .55 * sstep(.35, 0, H - y) ; T.add(Limb(p, rad, flute=.03, ridge=.006, spacing=.06)); L = T.limbs[0]; c = L.p[-1]; T.fronds = []
    for i in range(nf):
        k = (i + .5) / nf; yaw = i * 2.39996 + rng.uniform(-.12, .12); pitch = 1.12 - 1.75 * k ** .85 + rng.uniform(-.06, .06); d = A3(np.cos(yaw) * np.cos(pitch), np.sin(pitch), np.sin(yaw) * np.cos(pitch)); q = c + A3(0, .10 - .40 * k, 0); b = q + d * (r * 1.6) ; j = L.L - .02 - .34 * k
        T.add(Limb([L.pos(j), L.pos(j) + (b - L.pos(j)) * .5 + A3(0, .03, 0), b, b + d * .22], [.055, .05, .040, .026], 0, j, 1, k=1.4, flare=.5, flute=0, ridge=0)); T.clusters.append(dict(kind='palm', p=b + d * .12, d=d, up=norm(A3(0, 1, 0) - d * d[1] + rng.normal(size=3) * .06), s=(rng.uniform(.88, 1.06) * (.82 + .18 * min(1, k * 3)) * clamp(H / 8.5, .55, 1.05)), limb=0, u=L.L, old=k > .86))
    for i in range(7): a = rng.uniform(0, 6.28); T.limbs and root(T, a, r * .32, r * 3.2, r * .7, 0, .4, 0, None, 0., r1=.02, dive=.15)
    T.topH = .95; T.axis = [0]; T.o['noweights'] = True; return T
def palmA(): return palm('palmA', 9., .2, .21, 60, 21)
def palmB(): return palm('palmB', 4.4, .15, .14, 402, 15, (1400, 500, 180, 80))
def log(name, seed, Ln, R):
    T = Tree(name, 1., seed, voxel=.014, lods=(1300, 420, 130), layer=0, moss=1.); rng = T.rng; x = np.linspace(-.5, .5, 26); p = np.stack([x * Ln, R * .72 + .05 * np.sin(x * 5 + seed), .1 * np.sin(x * 4 + seed)], 1); T.add(Limb(p, R * (1 - .28 * (x + .5)), flute=.16, ridge=.022, spacing=.1, twist=.3)); L = T.limbs[0]
    T.curve([L.pos(Ln * .62), L.pos(Ln * .62) + A3(.12, R + .25, .2), L.pos(Ln * .62) + A3(.3, R + .55, .42)], R * .36, R * .2, 0, Ln * .62, 1, step=.08, gnarl=.02, k=1.8, ridge=.012); T.curve([L.pos(Ln * .3), L.pos(Ln * .3) + A3(-.05, .12, -R - .3)], R * .3, R * .22, 0, Ln * .3, 1, step=.08, gnarl=.0, k=1.8, ridge=.012)
    for e, s in ((0, 1), (-1, -1)): T.blobs.append([*(L.p[e] - A3(R * .75 * s, 0, 0)), R * 1.1, R * .72, R * .72, .05, 1])
    T.R, T.Len = R, Ln; T.axis = [0]; T.topH = 0; return T
def logA(): return log('logA', 5, 4.6, .30)
def logB(): return log('logB', 9, 3.8, .26)
SPECIES = [elder, broadA, broadB, broadC, broadD, broadE, oak, mast, mastB, lean, twin, snag, giantA, giantB, giantC, giantD, youngA, youngB, palmA, palmB, logA, logB]

def rocks(T):
    """The mossy rocks at the Elder's foot, one mesh per LOD in the same format (layer 3)."""
    rng = np.random.default_rng(3); rc, rp = [], []
    for x, y, z, a, b, c in T.rockspec:
        N = norm(rng.normal(size=(15, 3))); N[0] = A3(.1, 1, .05); q = [[x, y, z]]
        for n in norm(N): e = 1 / np.sqrt((n[0] / a) ** 2 + (n[1] / b) ** 2 + (n[2] / c) ** 2); e = np.sqrt((n[0] * a) ** 2 + (n[1] * b) ** 2 + (n[2] * c) ** 2) * rng.uniform(.80, .96); q += [list(n), [e, 0, 0]]
        rc.append(len(q)); rp += q
    rc = np.array(rc, np.int32); rp = f32(rp); lib.set_tree(0, fp(np.zeros((0, 23), np.float32)), 0, fp(np.zeros((0, 11), np.float32)), 0, None, len(rc), ip(rc), fp(rp)); g = T.ground; lib.set_ground(int(g[0]), C.c_float(g[1]), C.c_float(g[2]), C.c_float(g[3]), fp(f32(g[4]))); out = []; bb = f32([-6, -2.5, -6, 6, 3, 7])
    for v, tg in ((.028, 2600), (.045, 700), (.07, 220)):
        c = np.zeros(4, np.int32); lib.build(C.c_float(v), fp(bb), ip(c)); P = np.zeros((c[0], 3), np.float32); I = np.zeros((c[1], 3), np.int32); lib.get_mesh(fp(P), ip(I)); n = len(P); nt = lib.simplify(n, fp(P), len(I), ip(I), fp(np.ones(n, np.float32)), tg, C.c_float(1e9)); I = I[:nt]; u, inv = np.unique(I, return_inverse=True); P = np.ascontiguousarray(P[u]); I = inv.reshape(-1, 3); n = len(P); N = np.zeros((n, 3), np.float32); ao = np.zeros(n, np.float32); H = np.zeros((n, 12), np.float32); fv = np.zeros(n, np.float32); nd = 32; k = np.arange(nd) + .5; dirs = f32(np.stack([np.cos(k * 2.4) * np.sqrt(k / nd), np.sin(k * 2.4) * np.sqrt(k / nd), np.sqrt(1 - k / nd)], 1)); lib.attribs(n, fp(P), C.c_float(.03), nd, fp(dirs), fp(N), fp(ao), fp(H), fp(fv)); z = np.zeros(n)
        out.append(dict(pos=P, nor=N, ma=P[:, [0, 2, 1]].astype(float), mb=np.zeros((n, 3)), wb=z, ao=ao, moss=sstep(.35, .9, N[:, 1]), i1=np.full(n, 255), i2=np.full(n, 255), w1=z, w2=z, layer=np.full(n, 3), idx=I.ravel().astype(np.int32), nt=nt)); print('  rocks', nt, 'tris', edges(I), 'open')
    return out

# ============================================================ file
def quat(d, up): # rotates +Z to d and +Y toward up
    z = norm(d); x = norm(np.cross(up, z)); y = np.cross(z, x); m = np.stack([x, y, z], 1); t = np.trace(m)
    if t > 0: s = np.sqrt(t + 1) * 2; q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m))); j, k = (i + 1) % 3, (i + 2) % 3; s = np.sqrt(1 + m[i, i] - m[j, j] - m[k, k]) * 2; q = [0, 0, 0, 0]; q[i] = s / 4; q[j] = (m[j, i] + m[i, j]) / s; q[k] = (m[k, i] + m[i, k]) / s; q[3] = (m[k, j] - m[j, k]) / s
    return np.array(q)
def surface_table(T, na=32, nh=40, top=None):
    """Radius of the drawn trunk around its axis: rows = heights 0..topH, columns = angle atan2(z, x). Limb stubs and roots are cut off at 1.35 x the trunk."""
    L = T.limbs[0]; T.push(0, .02); lib.build(C.c_float(.05), fp(T.bb), ip(np.zeros(4, np.int32))); H = T.H; ys = np.linspace(0, top or T.topH * H, nh); a = np.arange(na) * 2 * PI / na; o = np.zeros((nh, na)); u = np.interp(ys, L.p[:, 1], L.u)
    for i in range(nh):
        c = L.pos(u[i]); t = L.dir(u[i]); r = L.rad(u[i]); D = np.stack([np.cos(a), 0 * a, np.sin(a)], 1); D = norm(D - (D @ t)[:, None] * t); k = np.linspace(.6, 1.5, 70)[:, None, None] * r; Q = (c + D[None] * k).reshape(-1, 3); f = np.zeros(len(Q), np.float32); lib.eval(len(Q), fp(f32(Q)), fp(f), 1); f = f.reshape(70, na); ins = f < 0; first = np.where(ins.all(0), 69, np.argmin(ins, 0)); o[i] = k[first, 0, 0]
    return ys, o
def fillets(T, ys, sk, tol=.024):
    """Smooth unions swell the forks beyond the plain limb cones. Balls that fit inside the drawn wood fill that gap for the collision body."""
    m = T.lods[0]; P, i0 = np.unique(np.round(m['pos'], 4), axis=0, return_index=True); P = m['pos'][i0].astype(float); N = m['nor'][i0].astype(float); c = P.copy(); d = np.full(len(P), 1e9); who = np.zeros(len(P), int)
    for i, l in enumerate(T.limbs):
        if l.r[0] < .027 and i: continue
        e, s_, o = near(l, P); rr = l.rad(np.clip(s_, 0, l.L)); e = np.where(rr < .025, e + .3, e); k = e < d; d[k] = e[k]; who[k] = i
        if i == 0 and sk is not None:
            A = T.limbs[0]; ax = np.stack([np.interp(P[:, 1], A.p[:, 1], A.p[:, j]) for j in range(3)], 1); q = P - ax; an = (np.arctan2(q[:, 2], q[:, 0]) / (2 * PI) * sk.shape[1]) % sk.shape[1]; h = clamp(P[:, 1] / ys[-1], 0, .9999) * (len(ys) - 1); a, b = an.astype(int) % sk.shape[1], h.astype(int); u, v = an - an.astype(int), h - b; a1 = (a + 1) % sk.shape[1]
            R = (sk[b, a] * (1 - u) + sk[b, a1] * u) * (1 - v) + (sk[b + 1, a] * (1 - u) + sk[b + 1, a1] * u) * v; e = np.hypot(q[:, 0], q[:, 2]) - R; ok = (P[:, 1] > 0) & (P[:, 1] < ys[-1]); d = np.where(ok, np.minimum(e, 9), d)
    g = T.ground; gy = np.array([ground_at(g, x, z) for x, z in P[:, [0, 2]]]) if g else 0 * P[:, 0]; near_ = [T.limbs[w] for w in who]; I = np.flatnonzero((d > tol) & (np.array([l.r[0] for l in near_]) > .04) & (d < .6) & (P[:, 1] > gy - .02)); Q, Nq = P[I], N[I]
    if not len(Q): return []
    T.push(0, .02); lib.build(C.c_float(.05), fp(T.bb), ip(np.zeros(4, np.int32))); best = np.zeros(len(Q))
    for R in (.05, .07, .09, .12, .16, .21, .27, .34, .42, .52): c = f32(Q - Nq * R); v = np.zeros(len(Q), np.float32); lib.eval(len(Q), fp(c), fp(v), 0); best = np.where(v <= -R + .018, R, best)
    ok = best > 0; Q, Nq, best, I = Q[ok], Nq[ok], best[ok], I[ok]; Cn = Q - Nq * best[:, None]; left = np.ones(len(Q), bool); out = []; dq = d[I]; D = np.abs(np.linalg.norm(Q[None] - Cn[:, None], axis=2) - best[:, None]) < tol; wgt = np.where(dq > .035, 1., .2); most = {'elder': 120, 'broadE': 60}.get(T.name, 34)
    while left.any() and len(out) < most:
        n = ((D & left[None]) * wgt).sum(1); k = int(n.argmax())
        if n[k] < 1: break
        left &= ~D[k]; w = who[I[k]]; 
        if w == 0: ch = [(float(np.min(near(l, Cn[k][None])[0])), j) for j, l in enumerate(T.limbs) if j and l.r[0] > .05]; w = min(ch)[1] if ch else 0
        l = T.limbs[w]; _, s_, _ = near(l, Cn[k][None]); u = float(s_[0]); out.append([*[round(float(x), 3) for x in Cn[k]], round(float(best[k]), 3), w, round(float(np.interp(u, l.u, l.w1)), 4), round(float(np.interp(u, l.u, l.w2)), 4), l.i1, l.i2])
    print(f'  {T.name}: deepest gaps left', np.round(np.sort(dq[left])[::-1][:8], 3)); print(f'  {T.name}: {len(I)} of {len(P)} surface points were off by more than {tol * 100:.1f} cm, {len(out)} fillet balls leave {int(left.sum())}'); return out
def walk(t): # triangles in an order that keeps neighbours together
    e = {}; seen = np.zeros(len(t), bool); out = []; E = lambda t: ((min(x, y), max(x, y)) for x, y in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0]))); t = t.tolist()
    for k, q in enumerate(t):
        for x in E(q): e.setdefault(x, []).append(k)
    for s in range(len(t)):
        st = [s]
        while st:
            k = st.pop()
            if not seen[k]: seen[k] = True; out.append(k); st += [q for x in E(t[k]) for q in e[x] if not seen[q]]
    return np.array(out)
def planes(a, delta=True):
    """uint16 columns -> difference to the previous row, zigzag, all low bytes, all high bytes: gzip likes that. treegen.js reads it back."""
    out = []
    for c in np.asarray(a).astype(np.int64).reshape(len(a), -1).T:
        d = np.diff(c, prepend=0) if delta else c; d = ((d + 32768) & 65535) - 32768 if delta else d; d = np.where(d >= 0, d * 2, -d * 2 - 1) if delta else d; d = (d & 65535).astype(np.uint16); out += [(d & 255).astype(np.uint8), (d >> 8).astype(np.uint8)]
    return np.concatenate(out)
def pack(names):
    head = dict(trees=[]); blob = bytearray()
    def put(a): 
        while len(blob) % 4: blob.append(0)
        o = len(blob); blob.extend(np.ascontiguousarray(a).tobytes()); return o
    u8 = lambda a, k=255: np.round(clamp(np.asarray(a, float)) * k).astype(np.uint8); mm = lambda a: np.clip(np.round(a * 1000), -32767, 32767).astype(np.int64)
    for nm in names:
        T = pickle.load(open(f'{TMP}/{nm}.pkl', 'rb')); meshes = []
        for m in T['lods'] + T.get('rocks', []):
            t = m['idx'].reshape(-1, 3); t = t[walk(t)]; _, first = np.unique(t.ravel(), return_index=True); order = t.ravel()[np.sort(first)]; new = np.zeros(len(m['pos']), int); new[order] = np.arange(len(order)); t = new[t].ravel(); m = {k: (v[order] if isinstance(v, np.ndarray) and k != 'idx' else v) for k, v in m.items()}
            hw = np.concatenate([[-1], np.maximum.accumulate(t)[:-1]]) + 1; P = m['pos']; lo, hi = P.min(0), P.max(0); n = len(P); q = np.round((P - lo) / (hi - lo) * 32767)
            N = np.nan_to_num(m['nor']); N[np.abs(N).sum(1) < 1e-6] = (0, 1, 0); N = N / np.abs(N).sum(1, keepdims=True); ne = N[:, 2] < 0; xy = N[:, :2].copy(); xy[ne] = (1 - np.abs(N[ne][:, [1, 0]])) * np.where(N[ne][:, :2] >= 0, 1, -1)
            misc = np.stack([u8(m['wb']), u8(m['ao'], 63) * 4, u8(m['moss'], 63) * 4, m['layer'].astype(np.uint8), m['i1'].astype(np.uint8), m['i2'].astype(np.uint8), u8(m['w1'] / 1.5), u8(m['w2'] / 1.5)], 0)
            meshes.append(dict(rock=int(m['layer'][0] == 3), nv=n, ni=len(t), lo=[round(float(x), 4) for x in lo], hi=[round(float(x), 4) for x in hi], pos=put(planes(q)), nor=put(planes(np.round(xy * 1023))), ma=put(planes(mm(m['ma'] / 2))), mb=put(planes(mm(m['mb'] / 2))), misc=put(misc), idx=put(planes((hw - t)[:, None], False))))
        c = T['clu']; cb = np.frombuffer(c.tobytes(), np.uint8).reshape(len(c), -1).T if len(c) else np.zeros(0, np.uint8)
        head['trees'].append({**T['head'], 'mesh': meshes, 'pts': put(planes(np.round(T['pts'] * [1000, 1000, 1000, 5000, 20000, 20000]))), 'npts': len(T['pts']), 'clu': put(cb), 'nclu': len(c), 'skin': put(np.round(T['skin'] * 2000).astype(np.uint16)) if T['skin'] is not None else -1})
    import gzip; js = json.dumps(head, separators=(',', ':')).encode(); js += b' ' * (-(8 + len(js)) % 4); out = ROOT + '/assets/trees.bin'; raw = struct.pack('<II', 0x54524545, len(js)) + js + bytes(blob); z_ = gzip.compress(raw, 9, mtime=0); open(out, 'wb').write(z_); print(out, round(len(raw) / 1e6, 3), 'MB, packed', round(len(z_) / 1e6, 3))
def bake(f):
    t0 = time.time(); T = f(); T.finish(); print(T.name, 'limbs', len(T.limbs), 'springs', len(T.sp), 'clusters', len(T.clusters), f'{time.time() - t0:.0f} s', flush=True); D = {k: v for k, v in pickle.load(open(f'{TMP}/{T.name}.pkl', 'rb')).items() if k in ('lods', 'rocks')} if POST else {}; T.lods = D.get('lods')
    if not POST: T.mesh(); D = dict(lods=T.lods); D.update(rocks=rocks(T)) if hasattr(T, 'rockspec') else None
    ys = sk = None
    if T.topH: ys, sk = surface_table(T, 72, 120) if T.name == 'elder' else surface_table(T, *((56, 72) if T.H > 22 else (40, 44)))
    fl = fillets(T, ys, sk) if T.topH and (T.name[:5] in ('elder', 'broad', 'giant') or T.name in ('oak', 'mast', 'mastB', 'lean', 'twin')) else []; P = []; Ls = []
    for l in T.limbs: # curves for physics: everything thicker than 2.5 cm radius, cut exactly there
        k = int(np.searchsorted(-l.r, -.025)); Ls.append(dict(o=l.order, p=l.parent, k=int(l.kind == 'root'), a=[l.i1, l.i2], n=0, at=len(P)))
        if l.r[0] < .027 or k < 1: continue
        k = min(k, len(l.p)); q = [(*l.p[j], l.r[j], l.w1[j], l.w2[j]) for j in range(k)]
        if k < len(l.p) and l.r[k - 1] > .0255: t = (l.r[k - 1] - .025) / (l.r[k - 1] - l.r[k]); q.append(tuple(np.array([*l.p[k - 1], .025, l.w1[k - 1], l.w2[k - 1]]) * (1 - t) + np.array([*l.p[k], .025, l.w1[k], l.w2[k]]) * t))
        Ls[-1]['n'] = len(q); P += q
    remap = {}; L2 = []
    for i, l in enumerate(Ls):
        if l['n'] > 1: remap[i] = len(L2); L2.append(l)
    for l in L2: l['p'] = remap.get(l['p'], -1)
    kinds = ['broad', 'palm', 'ivy', 'vine']; cl = extras(T) + T.clusters; g = grouping(cl); rec = np.zeros(len(cl), np.dtype([('p', '<i2', 3), ('s', '<i2'), ('q', '<i2', 4), ('w', '<u2', 2), ('i', 'u1', 2), ('k', 'u1'), ('t', 'u1'), ('g', '<u2'), ('z', '<u2')]))
    for j in range(len(cl)):
        c = cl[g[j][0]]; l = T.limbs[c['limb']]; rec[j] = (tuple(np.round(c['p'] * 1000).astype(int)), int(c['s'] * 1000), tuple(np.round(quat(c['d'], c['up']) * 32000).astype(int)), tuple(int(clamp(np.interp(c['u'], l.u, w) / 1.5) * 65535) for w in (l.w1, l.w2)), (l.i1, l.i2), kinds.index(c['kind']), int(bool(c.get('old'))), g[j][1], 0)
    perch = []
    for l, off in T.perch:
        L = T.limbs[l]; tr = L.col; u = tr + off; e = L.pos(min(L.L, u + 2.5)) - L.pos(u); perch.append(dict(l=remap[l], p=[round(float(x), 3) for x in L.pos(u)], r=round(float(L.rad(u)), 3), d=[round(float(x), 3) for x in norm(e * A3(1, 0, 1))], w=round(float(np.interp(u, L.u, L.w1)), 4), y=round(float(L.p[0][1]), 3), u=round(float(u), 3), end=round(float(L.L * .6), 2), slope=round(float(np.degrees(np.arcsin(norm(L.pos(u + 1.6) - L.pos(u))[1]))), 1)))
    A = T.limbs[0]; axis = [[round(float(x), 3) for x in (*A.p[i], A.r[i])] for i in range(0, len(A.p), 2)] + [[round(float(x), 3) for x in (*A.p[-1], A.r[-1])]]; sp = [dict(L=round(float(T.limbs[i].L), 2), r=round(float(T.limbs[i].r[min(3, len(T.limbs[i].r) - 1)]), 3), p=(T.limbs[i].i1 if T.limbs[i].order > 1 else -1), m=[round(float(x), 2) for x in T.limbs[i].pos(T.limbs[i].L * .6)], d=[round(float(x), 2) for x in T.limbs[i].dir(T.limbs[i].L * .5)]) for i in T.sp]
    V = np.array([c['p'] for c in cl]) if cl else A.p; c0 = np.median(V, 0); rad = float(np.percentile(np.linalg.norm(V - c0, axis=1), 92)); al = np.vstack([V, *[l.p for l in T.limbs if l.r[0] > .03]]); mid = (al.min(0) + al.max(0)) / 2
    D['head'] = dict(name=T.name, fill=[[*q[:4], remap[q[4]], *q[5:]] for q in fl if q[4] in remap], H=T.H, topH=round(T.topH, 4), limbs=L2, springs=sp, perch=perch, axis=axis, crown=[*[round(float(x), 2) for x in c0], round(rad, 2)], bound=[*[round(float(x), 2) for x in mid], round(float(np.linalg.norm(al - mid, axis=1).max()), 2)], skinN=[*sk.shape, float(ys[-1])] if sk is not None else None, **({'rocks': [[round(float(v), 3) for v in r] for r in T.rockspec]} if hasattr(T, 'rockspec') else {}), **({'lantern': dict(zip('pw', lantern(T)))} if hasattr(T, 'lantern') else {}), **({'R': T.R, 'L': T.Len} if hasattr(T, 'R') else {})); D['pts'] = np.array(P); D['clu'] = rec; D['skin'] = sk
    pickle.dump(D, open(f'{TMP}/{T.name}.pkl', 'wb')); print(T.name, 'done', f'{time.time() - t0:.0f} s; physics limbs {len(L2)}, points {len(P)}, groups {max([q[1] for q in g], default=-1) + 1}; perches', [(p['p'][1], p['r'], p['slope']) for p in perch], flush=True)
def lantern(T): l, u = T.lantern; L = T.limbs[l]; p = L.pos(u); return [round(float(x), 3) for x in p - A3(0, L.rad(u) * .9, 0)], [L.i1, round(float(np.interp(u, L.u, L.w1)), 4)]
def extras(T):
    """Ivy on the trunk and hanging vines. Points sit on the real bark surface."""
    out = []; rng = np.random.default_rng(17)
    if not hasattr(T, 'ivy'): return out
    T.push(0, .02); lib.build(C.c_float(.05), fp(T.bb), ip(np.zeros(4, np.int32))); L = T.limbs[0]
    def snap(p): 
        q = f32([p]); f = np.zeros(1, np.float32); e = .03; g = A3(0, 0, 0)
        for _ in range(6):
            lib.eval(1, fp(q), fp(f), 0); X = f32([q[0] + d * e for d in np.vstack([np.eye(3), -np.eye(3)])]); h = np.zeros(6, np.float32); lib.eval(6, fp(X), fp(h), 0); g = norm((h[:3] - h[3:]).astype(float)); q = f32([q[0] - g * f[0]])
        return q[0].astype(float), g
    for az, y0, y1 in T.ivy: # a strand climbs with side shoots
        y, a = y0 - .1, az
        while y < y1:
            y += rng.uniform(.13, .22); a += rng.normal() * .07 + .02; k = max(0., 1 - (y - y0) / (y1 - y0)); spread = (.10 + .42 * k ** 1.2)
            for _ in range(1 + (rng.uniform() < .15 + .6 * k) + (rng.uniform() < .35 * k)):
                b = a + rng.normal() * spread; c = L.pos(np.interp(y, L.p[:, 1], L.u)); p, n = snap(c + A3(np.cos(b), rng.normal() * .1, np.sin(b)) * (L.rad(np.interp(y, L.p[:, 1], L.u)) * 1.25 + .1)); up = norm(A3(0, 1, 0) + A3(rng.normal() * .5, 0, rng.normal() * .5)); d = norm(up - n * (up @ n)); out.append(dict(kind='ivy', p=p + n * .012, d=d, up=n, s=rng.uniform(.8, 1.25), limb=0, u=0.))
    big = [i for i, l in enumerate(T.limbs) if l.order in (1, 2) and l.kind == 'wood' and l.r[0] > .13]
    for i in big: # ivy sleeves and hanging strands on the limbs near the trunk
        l = T.limbs[i]
        if l.order == 1 and l.p[0][1] < 9.5:
            for _ in range(16): u = l.col + rng.uniform(0, 1) ** 1.6 * 3.2; p, n = snap(l.pos(u) + norm(rng.normal(size=3) + A3(0, -.2, 0)) * (l.rad(u) + .05)); d = l.dir(u) * rng.choice([-1, 1]) + rng.normal(size=3) * .4; d = norm(d - n * (d @ n)); out.append(dict(kind='ivy', p=p + n * .012, d=d, up=n, s=rng.uniform(.7, 1.1), limb=i, u=u))
        for _ in range(4 if l.order == 1 else 2): u = l.L * rng.uniform(.22, .8); p = l.pos(u) - A3(0, l.rad(u) * .85, 0); a = rng.uniform(0, 6.28); T.bare(p) or T.bare(p - A3(0, 1.6, 0)) or out.append(dict(kind='vine', p=p, d=A3(np.cos(a), 0, np.sin(a)), up=A3(0, 1, 0), s=rng.uniform(.28, .62), limb=i, u=u))
    return out
def grouping(cl, size=6):
    """Neighbouring sprays of one kind form a group: culled together and replaced by one far card cloud. Returns (old index, group) in drawing order."""
    out = []; g = 0
    for kind in ('broad', 'ivy', 'vine', 'palm'):
        I = [i for i, c in enumerate(cl) if c['kind'] == kind]
        if not I: continue
        X = np.array([cl[i]['p'] for i in I]); t = cKDTree(X); left = np.ones(len(I), bool); n = 1 if kind == 'palm' else size * 3 if kind == 'ivy' else size
        for j in np.lexsort((X[:, 0], X[:, 2], np.round(X[:, 1] / 1.5))):
            if not left[j]: continue
            d, k = t.query(X[j], min(len(I), 40)); k = np.atleast_1d(k); d = np.atleast_1d(d); k = [q for q, e in zip(k, d) if left[q] and e < 2.2][:n]; left[k] = False; out += [(I[q], g) for q in k]; g += 1
    return out
POST = False
def main(a):
    global POST; POST = 'post' in a; a = [x for x in a if x != 'post'] or ['all'] # post: keep the meshes, redo limbs, leaves, outline and fillets
    names = [f.__name__ for f in SPECIES]
    if a != ['pack']:
        for f in SPECIES:
            if a == ['all'] or f.__name__ in a: bake(f)
    if all(os.path.exists(f'{TMP}/{n}.pkl') for n in names): pack(names)
