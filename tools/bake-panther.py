#!/usr/bin/env python3
"""Bakes the panther: SDF sculpt in the skeleton's rest pose -> isotropic mesh -> skin weights -> UV atlas -> colours from the
user's graphic -> assets/panther.bin + assets/panther-color.webp.   Usage: python3 tools/bake-panther.py [sculpt|mesh|skin|uv|color|export|all]
Works on the x>=0 (left) half and mirrors, so the cat is exactly symmetric. Caches stages in /tmp/pbake."""
import sys, os, re, json, ctypes, subprocess, time
import numpy as np
from scipy.interpolate import PchipInterpolator, RBFInterpolator
import scipy.sparse as sp, scipy.sparse.linalg as spl
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE); C = os.environ.get('PBAKE', '/tmp/pbake'); os.makedirs(C, exist_ok=True)
SO = C + '/bake.so'; CPP = HERE + '/bake-panther.cpp'
if not os.path.exists(SO) or os.path.getmtime(SO) < os.path.getmtime(CPP): subprocess.check_call(['g++', '-O3', '-march=native', '-fopenmp', '-shared', '-fPIC', '-o', SO, CPP])
lib = ctypes.CDLL(SO); lib.sdf_prim.restype = None
f32 = lambda a: np.ascontiguousarray(a, np.float32); i32 = lambda a: np.ascontiguousarray(a, np.int32); pt = lambda a: a.ctypes.data_as(ctypes.c_void_p); cf = ctypes.c_float
def nrm(v): v = np.asarray(v, float); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-20)

# ---------------------------------------------------------------- skeleton (same table as src/panther/skeleton.js, read through node)
def bones():
    p = C + '/bones.json'; js = ROOT + '/src/panther/skeleton.js'
    if not os.path.exists(p) or os.path.getmtime(p) < os.path.getmtime(js):
        src = open(js).read().replace("import * as THREE from 'three';", 'const THREE = {};') + '\nconsole.log(JSON.stringify({BONES,TIPS}))'   # the lists need no three, so no node_modules either
        out = subprocess.check_output(['node', '--input-type=module', '-e', src], cwd=ROOT); open(p, 'wb').write(out)
    return json.load(open(p))
_b = bones(); BONES = _b['BONES']; NAMES = [b[0] for b in BONES]; IDX = {n: i for i, n in enumerate(NAMES)}; PARENT = [IDX[b[1]] if b[1] else -1 for b in BONES]; POS = np.array([b[2:5] for b in BONES], float); B = {n: POS[i] for n, i in IDX.items()}

# ---------------------------------------------------------------- field sculpting
def axis(lo, hi, segs):
    """Non-uniform axis: segs = [(a, b, step)] fine zones, elsewhere base step; smooth transitions."""
    base = segs[0]; x = [lo]
    while x[-1] < hi:
        s = base
        for a, b, st in segs[1:]:
            d = max(a - x[-1], x[-1] - b, 0); s = min(s, st + d * .12)
        x.append(x[-1] + s)
    return f32(np.array(x))
TAGS = ['torso', 'neck', 'head', 'jaw', 'earL', 'tail', 'foreU', 'foreA', 'foreP', 'hindU', 'hindS', 'hindP'] + ['f%d' % i for i in range(1, 5)] + ['h%d' % i for i in range(1, 5)] + ['dew', 'pec']
TID = {n: i for i, n in enumerate(TAGS)}
class Sculpt:
    def __init__(s, q=1.0):
        s.X = axis(0, .215, [.0036 * q, (0, .165, .0018 * q), (.030, .120, .0014 * q)]); s.X[0] = 0
        s.Y = axis(-.012, .902, [.0042 * q, (-.012, .066, .0019 * q), (.590, .89, .0019 * q), (.650, .682, .0013 * q), (.700, .885, .0014 * q)])
        s.Z = axis(-1.40, 1.01, [.0050 * q, (.66, 1.0, .0016 * q), (.670, .740, .0013 * q), (.830, .975, .0013 * q), (.335, .45, .0021 * q), (-.515, -.40, .0021 * q)])
        s.sh = (len(s.X), len(s.Y), len(s.Z)); s.F = np.full(s.sh, .1, np.float32); s.D = np.full(s.sh, 1e3, np.float32); s.T = np.zeros(s.sh, np.uint8); s.tag = 0; s.tb = 0; s.q = q
    def _go(s, ty, q, lo, hi, op, k, tag, mir=True):
        m = .03 + k; bb = f32(np.concatenate([np.asarray(lo) - m, np.asarray(hi) + m])); q = f32(q); t = TID[tag] if tag else -1
        lib.sdf_prim(*s.sh, pt(s.X), pt(s.Y), pt(s.Z), pt(s.F), pt(s.D), pt(s.T), ty, pt(q), op, cf(k), t, cf(s.tb), pt(bb))
    def _frame(s, ax, hint): v = nrm(ax); u = np.asarray(hint, float) - v * np.dot(hint, v); u = nrm(u); return np.array([u, v, np.cross(u, v)])
    def ell(s, c, r, k=.02, tag=None, ax=(0, 1, 0), hint=(1, 0, 0), op=0, mir=None):
        """Ellipsoid, r = (along hint/x, along ax, along third)."""
        c = np.asarray(c, float); R = s._frame(ax, hint); e = np.sqrt(((R * np.asarray(r)[:, None]) ** 2).sum(0)); s._go(0, np.concatenate([c, R.ravel(), r]), c - e, c + e, op, k, tag)
        if (c[0] > 0 and c[0] - e[0] < k + .012) if mir is None else mir: F = np.array([-1, 1, 1.]); s._go(0, np.concatenate([c * F, (R * F).ravel(), r]), c * F - e, c * F + e, op, k, None)
    def tube(s, a, b, ru, rw, k=.02, tag=None, hint=(1, 0, 0), cap=1., op=0, mir=None):
        """Muscle: radii profiles across (ru, along hint) and rw (third axis) from a to b."""
        a = np.asarray(a, float); b = np.asarray(b, float); R = s._frame(b - a, hint); n = max(np.size(ru), np.size(rw), 2)
        prof = lambda r: np.interp(np.linspace(0, 1, n), np.linspace(0, 1, np.size(r)), np.atleast_1d(r)) if np.size(r) > 1 else np.full(n, float(np.ravel(r)[0]))
        ru = prof(ru); rw = prof(rw); pr = np.stack([ru, rw], 1).ravel(); e = max(ru.max(), rw.max()) * 1.05; lo = np.minimum(a, b) - e; hi = np.maximum(a, b) + e; L = np.linalg.norm(b - a)
        s._go(1, np.concatenate([a, R.ravel(), [L, n, cap], pr]), lo, hi, op, k, tag)
        if (lo[0] < k + .012) if mir is None else mir: F = np.array([-1, 1, 1.]); s._go(1, np.concatenate([a * F, (R * F).ravel(), [L, n, cap], pr]), np.minimum(a * F, b * F) - e, np.maximum(a * F, b * F) + e, op, k, None)
    def poly(s, P, r, k=.02, tag=None, op=0, n=48):
        P = np.asarray(P, float); t = np.linspace(0, 1, len(P)); u = np.linspace(0, 1, n); Q = PchipInterpolator(t, P)(u); rr = PchipInterpolator(np.linspace(0, 1, len(r)), r)(u)
        s._go(3, np.concatenate([[n], np.concatenate([Q, rr[:, None]], 1).ravel()]), Q.min(0) - rr.max(), Q.max(0) + rr.max(), op, k, tag)
    def loft(s, tab, k=.02, tag=None, n=40, op=0):
        """Trunk: rows (z, ytop, ybot, halfwidth, ycentre 0..1 from bottom, power)."""
        tab = np.array(tab, float); z = np.linspace(tab[0, 0], tab[-1, 0], n); v = PchipInterpolator(tab[:, 0], tab[:, 1:])(z); v[:, 3] = v[:, 1] + (v[:, 0] - v[:, 1]) * v[:, 3]
        s._go(2, np.concatenate([[n, z[0], z[-1]], v.ravel()]), [-.01, v[:, 1].min(), z[0] - .05], [v[:, 2].max(), v[:, 0].max(), z[-1] + .05], op, k, tag)
    def box(s, lo, hi):
        i = np.searchsorted(s.X, [lo[0], hi[0]]); j = np.searchsorted(s.Y, [lo[1], hi[1]]); l = np.searchsorted(s.Z, [lo[2], hi[2]]); sl = (slice(*i), slice(*j), slice(*l)); return sl, np.meshgrid(s.X[sl[0]], s.Y[sl[1]], s.Z[sl[2]], indexing='ij')
def smin(a, b, k): h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k * .25
def smax(a, b, k): return -smin(-a, -b, k)

EYE = B['eyeL']; EYE_R = .0172; GAZE = nrm([.32, .00, 1.0])
def mouth_line(z): return np.interp(z, [.80, .832, .85, .870, .89, .912, .930, .945, .958, 1.0], [.6620, .6595, .6560, .6500, .6475, .6500, .6560, .6620, .6655, .6665])
def lipdip(x): return .0085 * (1 - np.exp(-np.maximum(x - .006, 0) * 50))   # the upper lip hangs lower at the sides than in the middle
NW = 1.05   # width of the nose leather
def sculpt(q=1.0):
    s = Sculpt(q); t0 = time.time()
    # ---- trunk and neck: z, ytop, ybot, halfwidth, centre, power
    s.loft([(-.575, .690, .615, .044, .5, 2), (-.52, .730, .560, .082, .5, 2), (-.44, .764, .515, .108, .5, 2.1), (-.34, .780, .500, .110, .52, 2.15), (-.22, .772, .506, .099, .54, 2.15), (-.12, .762, .486, .103, .53, 2.2),
            (.00, .757, .426, .141, .49, 2.2), (.12, .761, .388, .157, .46, 2.2), (.24, .780, .364, .154, .44, 2.2), (.34, .792, .368, .135, .46, 2.1), (.42, .792, .414, .112, .48, 2.05), (.49, .789, .484, .093, .5, 2), (.56, .786, .554, .081, .51, 2), (.63, .788, .610, .071, .52, 2), (.70, .796, .626, .074, .5, 2)], k=0, tag='torso')
    s.tube((.040, .738, -.34), (.042, .735, .24), [.026, .034, .033, .034, .030], [.030, .037, .036, .036, .032], .016, 'torso', hint=(1, 0, 0))   # longissimus: two ridges beside the spine
    N = 'neck'; s.tube((.030, .755, .38), (.036, .744, .68), [0.0328, 0.0382, 0.0364, 0.0309], [0.0309, 0.0382, 0.0382, 0.0328], .04, N)       # trapezius / splenius
    s.tube((.075, .55, .43), (.066, .690, .70), [0.0273, 0.0328, 0.0309, 0.0237], [0.0382, 0.0455, 0.0437, 0.0364], .04, N)                      # brachiocephalic strap
    s.tube((.025, .565, .50), (.028, .630, .70), [0.0273, 0.0291, 0.0273], [0.0255, 0.0273, 0.0255], .035, N)                                 # throat
    s.ell((0, .700, .69), (.076, .088, .06), .035, N)
    # ---- tail
    T = [(0, .700, -.44), (0, .690, -.50)] + [tuple(B['tail%d' % i]) for i in range(1, 12)][1:] + [(0, .428, -1.355)]
    s.poly(T, [.055, .046, .037, .0335, .0312, .0298, .0290, .0284, .0278, .0272, .0266, .0256, .0222], .05, 'tail', n=60)
    # ---- fore limb
    U, A, P = 'foreU', 'foreA', 'foreP'
    s.tube((.058, .762, .285), (.112, .580, .405), [.020, .032, .040, .042], [.050, .066, .062, .050], .065, U)                  # supraspinatus + scapula
    s.tube((.082, .735, .215), (.130, .565, .355), [.016, .028, .032, .024], [.044, .062, .056, .036], .055, U)                  # infraspinatus / deltoid
    s.tube((.088, .685, .200), (.126, .432, .262), [.020, .040, .043, .034, .022], [.036, .068, .074, .054, .028], .035, U)      # triceps long head
    s.tube((.130, .605, .340), (.139, .450, .285), [.014, .030, .028, .016], [.024, .042, .040, .022], .020, U)                  # triceps lateral head
    s.tube((.110, .595, .405), (.119, .420, .308), [.042, .044, .040, .036], [.048, .052, .046, .040], .035, U)                  # biceps + brachialis
    s.tube((.040, .640, .465), (.100, .500, .375), [.036, .042, .034], [.040, .048, .040], .045, 'pec')                               # pectoral / brachiocephalic insert
    s.tube((.030, .470, .390), (.095, .455, .315), [.032, .036, .030], [.042, .046, .034], .045, 'pec')                               # deep pectoral
    s.ell((.125, .438, .242), (.018, .028, .019), .020, U)                                                                          # olecranon
    s.tube((.125, .445, .302), (.114, .160, .325), [0.0404, 0.0517, 0.0508, 0.0461, 0.0428, 0.0414], [0.0461, 0.0555, 0.0526, 0.0461, 0.0414, 0.0395], .028, A)   # extensors
    s.tube((.108, .430, .260), (.108, .180, .300), [0.0244, 0.0329, 0.0282, 0.0197, 0.0150], [0.0254, 0.0320, 0.0263, 0.0179, 0.0132], .018, A)        # flexors
    s.ell((.111, .146, .318), (.0425, .056, .0395), .040, A); s.ell((.113, .136, .284), (.013, .017, .012), .020, A)              # carpus, carpal pad
    s.tube((.111, .160, .318), (.110, .052, .352), [0.0405, 0.0423, 0.0474, 0.0530], [0.0372, 0.0363, 0.0349, 0.0316], .030, P)                  # metacarpus, widening into the paw
    def paw(cx, zc, D, pre, w, big):
        """Four plump toes with a round knuckle, a claw sheath and a pad each, the big pad behind them. w = half width of a toe."""
        tg = P if pre == 'f' else 'hindP'
        s.tube((cx, .060, zc - .036), (cx, .0400, zc + .016), [.041 * big, .0475 * big], [.028, .0255], .016, tg)
        for i, d in enumerate(D):
            t = '%s%d' % (pre, i + 1); a = B['%s%daL' % (pre, i + 1)]; b = B['%s%dbL' % (pre, i + 1)]; c = B['%s%dcL' % (pre, i + 1)]; k = .0035
            s.poly([(a[0], .0400, a[2] - .018), (a[0] * .4 + b[0] * .6, .0440, b[2] - .010), (b[0], .0415, b[2] + .003), (b[0] * .3 + c[0] * .7, .0335, c[2] - .006)], [w * .95, w * 1.05, w * 1.10, w * 1.10], .008 if i in (0, 3) else .006, t)
            s.ell((c[0], .0045 + w * 1.28, c[2] - .0010), (w * 1.08, w * 1.30, w * 1.22), .008, t)                                                                 # round tip of the toe
            s.ell((c[0], .0330, c[2] + .0130), (.0092, .0088, .0095), .008, t)                                                              # sheath the claw grows from
            s.ell((c[0], .0108, c[2] - .005), (w * .84, .0108, .0175), .003, t)                                                              # toe pad
        s.ell((cx, .0290, zc + .004), (.042 * big, .0190, .0300), .010, tg)                                                                # the palm between toes and pad
        s.ell((cx, .0135, zc - .002), (.028 * big, .0138, .0195), .006, tg); s.ell((cx + .019 * big, .0128, zc - .012), (.0155, .0130, .0150), .006, tg); s.ell((cx - .019 * big, .0128, zc - .012), (.0155, .0130, .0150), .006, tg)
    paw(.110, .366, (-.0465, -.0165, .0165, .0465), 'f', .0188, 1.34)
    s.ell((.0805, .104, .341), (.0105, .0175, .0135), .007, 'dew', ax=(0, 1, -.35))
    # ---- hind limb
    U, A, P = 'hindU', 'hindS', 'hindP'
    s.tube((.045, .730, -.335), (.102, .600, -.435), [.036, .052, .054], [.066, .098, .092], .050, U)                              # gluteals
    s.tube((.082, .660, -.465), (.133, .405, -.372), [.042, .065, .068, .056, .034], [.060, .102, .110, .090, .050], .044, U)    # biceps femoris
    s.tube((.092, .655, -.345), (.129, .435, -.304), [.038, .055, .057, .049, .034], [.052, .078, .078, .062, .038], .042, U)    # quadriceps
    s.tube((.070, .640, -.200), (.122, .470, -.288), [.004, .016, .022, .018], [.030, .042, .036, .026], .060, U)                  # flank fold
    s.tube((.050, .650, -.525), (.106, .385, -.415), [.030, .040, .036, .022], [.030, .044, .042, .024], .032, U)                  # semitendinosus
    s.tube((.045, .570, -.430), (.100, .420, -.345), [.036, .040, .032], [.066, .062, .044], .040, U)                               # adductors
    s.ell((.127, .424, -.290), (.032, .040, .031), .028, U)                                                                          # patella
    s.tube((.121, .415, -.350), (.110, .262, -.546), [0.0338, 0.0479, 0.0442, 0.0301, 0.0188], [0.0423, 0.0602, 0.0526, 0.0320, 0.0188], .026, A)  # gastrocnemius -> tendon
    s.tube((.123, .408, -.306), (.108, .235, -.536), [0.0376, 0.0432, 0.0395, 0.0338, 0.0315], [0.0376, 0.0442, 0.0395, 0.0338, 0.0315], .026, A)  # tibialis
    s.ell((.108, .232, -.545), (.0335, .038, .036), .024, A); s.ell((.108, .258, -.570), (.0160, .023, .0155), .020, A)           # hock, heel point
    s.tube((.108, .230, -.550), (.106, .050, -.494), [0.0326, 0.0330, 0.0358, 0.0418, 0.0484], [0.0344, 0.0316, 0.0312, 0.0302, 0.0284], .024, P)     # metatarsus
    paw(.106, -.480, (-.0405, -.0143, .0143, .0405), 'h', .0163, 1.16)
    soften(s); define(s); head(s); print('sculpt %.1fs' % (time.time() - t0), s.sh); return s

def soften(s):
    """Relax capsule edges into flesh: blur the field over trunk and upper limbs, fading out towards paws and head."""
    from scipy.ndimage import gaussian_filter
    F = s.F; m = np.concatenate([F[3:0:-1], F], 0); G = gaussian_filter(m, 2.0 * .0050 / (np.median(np.diff(s.Z)) + 1e-9), mode='nearest', truncate=3)[3:] if False else gaussian_filter(m, (4.0 / s.q, 2.2 / s.q, 1.8 / s.q), mode='nearest', truncate=3)[3:]
    y = s.Y[None, :, None]; z = s.Z[None, None, :]; ss = lambda a, b, v: np.clip((v - a) / (b - a), 0, 1); w = ss(.17, .36, y) * (1 - ss(.60, .70, z)) * .85; s.F = f32(F + (G - F) * w)
def onskin(s, y, z):
    """x of the outermost skin of the left side at (y, z)."""
    t = np.linspace(.002, .212, 420); out = []
    for yy, zz in zip(y, z): v = sample(s, np.stack([t, 0 * t + yy, 0 * t + zz], 1), grad=False)[0]; k = np.nonzero(v < 0)[0]; out.append(t[k[-1]] if len(k) else .03)
    return np.array(out)
def define(s):
    """Muscles that show through a short coat: bellies swell, seams between them sink. Points are (z, y) on the side view; every curve is laid on the skin before anything is changed."""
    n = 14; e = np.sin(np.linspace(0, np.pi, n)) ** .7; J = []
    def lay(p): p = np.array(p, float); t = np.linspace(0, 1, len(p)); Q = PchipInterpolator(t, p)(np.linspace(0, 1, n)); return Q[:, 0], Q[:, 1], gaussian_filter1d(onskin(s, Q[:, 1], Q[:, 0]), 1.2, mode='nearest')
    from scipy.ndimage import gaussian_filter1d
    for p, r, up in (([(.235, .720), (.285, .640), (.335, .570)], .034, .0065), ([(.318, .735), (.365, .665), (.410, .600)], .028, .0055), ([(.190, .660), (.212, .570), (.250, .475)], .036, .0085), ([(.302, .600), (.306, .530), (.286, .462)], .026, .0075),   # deltoid, front of the shoulder, triceps long and lateral head
        ([(.312, .428), (.326, .360), (.326, .255)], .025, .0060), ([(.262, .415), (.274, .345), (.290, .250)], .020, .0050),                                                                                   # forearm, front and back
        ([(-.350, .715), (-.415, .670), (-.455, .610)], .038, .0060), ([(-.430, .625), (-.402, .530), (-.362, .440)], .042, .0085), ([(-.312, .630), (-.300, .540), (-.290, .455)], .036, .0075), ([(-.500, .600), (-.487, .500), (-.440, .410)], .028, .0060), ([(-.372, .402), (-.428, .345), (-.490, .288)], .028, .0060),   # rump, thigh back, thigh front, hamstring, calf
        ([(.165, .610), (.060, .550), (-.070, .535)], .050, .0045), ([(.610, .705), (.515, .645), (.432, .570)], .028, .0055), ([(.640, .640), (.545, .585), (.462, .530)], .022, .0045)):                              # broad back muscle, neck straps
        J.append((lay(p), r, up, 0))
    for p, r, dn in (([(.262, .745), (.318, .665), (.372, .585)], .011, .0060), ([(.262, .600), (.272, .530), (.274, .455)], .010, .0065), ([(.338, .580), (.336, .520), (.318, .455)], .009, .0055), ([(.160, .665), (.170, .560), (.212, .465)], .014, .0080),   # seams of the shoulder
        ([(.292, .420), (.302, .340), (.306, .220)], .008, .0050), ([(.345, .400), (.348, .320), (.342, .215)], .008, .0030),
        ([(-.352, .650), (-.350, .550), (-.330, .455)], .016, .0035), ([(-.468, .610), (-.452, .510), (-.408, .420)], .010, .0060), ([(-.225, .640), (-.262, .555), (-.296, .490)], .015, .0075), ([(-.495, .345), (-.535, .285), (-.556, .245)], .008, .0050), ([(-.395, .705), (-.385, .640), (-.390, .585)], .012, .0035),   # seams of the thigh, fold of the flank, hollow before the heel tendon
        ([(.640, .672), (.530, .612), (.448, .548)], .009, .0045), ([(.625, .738), (.525, .690), (.440, .640)], .011, .0040), ([(.120, .640), (.020, .590), (-.100, .585)], .016, .0030)):
        J.append((lay(p), r, dn, 1))
    from scipy.spatial import cKDTree
    from scipy.ndimage import gaussian_filter
    E = np.zeros(s.sh, np.float32)
    for (z, y, x), r, h, op in ((q[0], q[1] * (1.45 if q[3] else 1), q[2], q[3]) for q in J):   # near its surface the field is a distance: adding to it moves the skin by that much, so bellies and seams stay as soft as r is wide
        t = np.linspace(0, 1, n); u = np.linspace(0, 1, 240); Q = np.stack([np.interp(u, t, x), np.interp(u, t, y), np.interp(u, t, z)], 1); w = np.interp(u, t, e); R = 2.6 * r
        sl, (gx, gy, gz) = s.box(Q.min(0) - R, Q.max(0) + R); d, j = cKDTree(Q).query(np.stack([gx, gy, gz], -1).reshape(-1, 3), distance_upper_bound=R); ok = np.isfinite(d); v = np.zeros(len(d), np.float32); v[ok] = w[j[ok]] * np.exp(-(d[ok] / r) ** 2) * h * (.75 if op else -1.50); E[sl] += v.reshape(gx.shape)
    s.F = f32(s.F + gaussian_filter(E, 2.2 / s.q))
def melt(s, F, mm, lo=.70, hi=.80):
    """Blur a field by mm along the head, fading in from the neck, so separate masses read as one skull under skin."""
    from scipy.ndimage import gaussian_filter
    n = 14; m = np.concatenate([F[n:0:-1], F], 0); st = [np.median(np.diff(a[(a > l) & (a < h)])) for a, l, h in ((s.X, 0, .12), (s.Y, .62, .84), (s.Z, .70, .95))]; G = gaussian_filter(m, [mm * 1e-3 / v for v in st], mode='nearest', truncate=3)[n:]
    y = s.Y[None, :, None]; z = s.Z[None, None, :]; w = np.clip((z - lo + .06) / (hi - lo), 0, 1) * np.clip((y - .52) / .06, 0, 1); return f32(F + (G - F) * w)
_a = nrm([.40, 1, -.08]); _f = np.array([.50, .0, 1.]); _f = nrm(_f - _a * np.dot(_f, _a)); EAR = (_a, _f, np.cross(_a, _f), np.array([.0660, .7930, .7100]))   # the left ear's axis, facing, side and root
def head(s):
    """Broad skull, heavy brow over deep-set eyes, full cheeks, square deep muzzle, strong jaw, upright pointed ears. The eyes, the lip line, the oral cavity and the jaw pivot are where the skeleton, teeth and tongue expect them."""
    H, J = 'head', 'jaw'; ml = lambda z: float(mouth_line(z))
    # main masses: skull + upper jaw, then the lower jaw; the mouth slot separates them later. z, top, bottom, halfwidth, centre, power
    s.loft([(.630, .782, .655, .058, .5, 2), (.680, .810, .630, .081, .5, 2), (.725, .8340, .624, .0950, .58, 2.1), (.765, .8390, .634, .0995, .58, 2.15), (.800, .8360, .646, .0950, .57, 2.2), (.828, .8270, ml(.828) - .004, .0820, .56, 2.25), (.850, .8130, ml(.85) - .004, .0660, .52, 2.3), (.872, .7880, ml(.872) - .004, .0540, .46, 2.4), (.895, .7640, ml(.895) - .004, .0455, .40, 2.3), (.918, .7520, ml(.918) - .004, .0430, .36, 2.5), (.940, .7440, ml(.94) - .003, .0370, .36, 2.3)], .030, H, n=40)
    s.tube((.088, .732, .735), (.058, .730, .858), [.022, .028, .025, .014], [.036, .040, .032, .018], .026, H)                    # cheekbone: the widest part of her face, under and behind the eye
    s.ell((.075, .691, .757), (.033, .053, .053), .028, H)                                                                           # masseter / full round cheek
    s.ell((.056, .656, .712), (.035, .042, .044), .035, H); s.ell((.034, .644, .690), (.042, .045, .050), .035, H)                 # cheek ruff, jowl to throat
    s.ell((.030, .802, .755), (.036, .027, .060), .045, H); s.ell((.052, .684, .820), (.030, .044, .056), .040, H)                # two soft halves of the crown; cheek behind the lip corner
    s.ell((.0305, .6790, .9010), (.0285, .0345, .0370), .009, H); s.tube((.0600, .7160, .8760), (.0610, .6700, .8560), [.0010, .0032, .0022], [.0030, .0060, .0050], .034, None, op=1)                                                                     # whisker pad, long and puffy
    s.ell((.0165, .6810, .9280), (.0195, .0235, .0225), .010, H)                                                                     # front of the lip
    s.poly([(0, .8060, .836), (0, .7850, .868), (0, .7620, .900), (0, .7385, .947)], [.0060, .0150, .0150, .0110], .020, H)                               # nasal bridge, one long gentle slope from the brow to the nose
    s.tube((.0285, .738, .884), (.0245, .717, .934), [.0135, .0145], [.014, .013], .014, H)                                         # side of the nose
    s.poly([(.012, .7820, .8840), (.030, .7870, .8760), (.052, .7890, .8580), (.078, .7850, .8120)], [.0055, .0095, .0110, .0055], .044, H)       # brow ridge, hangs over the eye
    s.tube((.036, .7450, .880), (.070, .7510, .836), [.0050, .0075, .0065], [.0060, .0085, .0070], .014, H, hint=(0, 1, 0))                        # lower rim of the orbit
    # hollows: the inner corner of the eye running down beside the bridge, the furrow between the brows, the fold behind the whisker pad
    s.tube((.0330, .7660, .8880), (.0340, .7390, .9060), [.0030, .0040, .0020], [.0050, .0060, .0030], .026, None, op=1);
    s.F = melt(s, s.F, 4.0)                                                                                                            # skin over all of it
    # nose leather: a wide wedge with a flat top edge and flared wings
    s.ell((0, .7170, .9500), (.0235 * NW, .0150, .0175), .009, H); s.tube((-.0165 * NW, .7180, .9545), (.0165 * NW, .7180, .9545), [.0088, .0105, .0088], [.0088, .0112, .0088], .005, H, hint=(0, 1, 0), mir=False)
    s.ell((.0190 * NW, .7165, .9530), (.0110, .0108, .0125), .004, H); s.ell((0, .7065, .9600), (.0095 * NW, .0110, .0090), .005, H)
    # the upper head ends at the lip line (front of the lip corner); the jaw is added below it as its own mass
    sl, (x, y, z) = s.box((-1, .57, .78), (.13, .70, 1.0)); s.F[sl] = smax(s.F[sl], -np.maximum(y - (mouth_line(z) - lipdip(x)), .8340 - z), .004)
    up_ = s.F; s.F = np.full(s.sh, .1, np.float32)
    s.loft([(.700, .690, .608, .056, .5, 2), (.755, .690, .598, .058, .6, 2.2), (.800, ml(.80) + .001, .6005, .0530, .66, 2.2), (.840, ml(.84) + .001, .6050, .0490, .68, 2.2), (.875, ml(.875) + .001, .6085, .0400, .68, 2.2), (.900, ml(.90) + .001, .6115, .0345, .66, 2.2), (.918, ml(.918) - .002, .6160, .0290, .64, 2.2), (.932, ml(.932) - .003, .6250, .0215, .62, 2.1)], .001, J, n=30)
    s.ell((0, .6395, .9120), (.0205, .0210, .0205), .020, J); s.ell((.0080, .6480, .9260), (.0120, .0120, .0130), .012, J)        # small firm chin, set back under the lip
    s.tube((.052, .634, .765), (.038, .632, .850), [.010, .011, .004], [.018, .017, .006], .024, J)                                 # edge of the jawbone
    s.F = smin(up_, melt(s, s.F, 3.8), .016)
    # ears: a thin cupped leaf that narrows to a point, edges rolled forward, set into the corner of the skull
    ax, fwd, side, c0 = EAR
    sl, (x, y, z) = s.box((.0, .690, .590), (.170, .900, .840)); d = np.stack([x, y, z], -1) - c0; u = d @ side; v = d @ ax; w = d @ fwd; t = v / HT; tc = np.clip(t, 0, 1)
    wd = W0 * np.where(t > 0, 1 - tc ** 3.0, np.maximum(1 + 2.4 * t, .05)) * (.60 + .40 * np.sin(np.pi / 2 * np.clip((t + .12) / .46, 0, 1))) - np.maximum(v - HT, 0); r = np.clip(np.abs(u) / np.maximum(wd, .004), 0, 1.6)
    cup = .0040 + .56 * wd; sheet_ = cup * r ** 2 - .010 * tc ** 2 + .0030; th = (.0078 - .0040 * tc) * np.clip(1 + v / .026, .3, 1)                                          # depth of the leaf, leaning back a touch at the tip
    gm = lambda f: np.sqrt(sum(np.gradient(f, a, axis=k) ** 2 for k, a in enumerate((s.X[sl[0]], s.Y[sl[1]], s.Z[sl[2]])))); h_ = w - sheet_; edge = np.abs(u) - wd; edge = edge / np.clip(gm(edge), 1, 4)
    shell = smax(np.abs(h_) / np.clip(gm(h_), 1, 4) - th * .85, edge, .0040); far = (np.sqrt((u / (W0 * 1.10)) ** 2 + ((v - .030) / np.where(v > .030, .0800, .0560)) ** 2 + ((w - .012) / .0330) ** 2) - 1) * .0330; shell = smax(shell, far, .015)   # nothing of the leaf reaches out over the skull
    F = s.F[sl]; near = shell < s.D[sl]; F[:] = smin(F, shell, .034); s.D[sl] = np.where(near, shell, s.D[sl]); s.T[sl] = np.where(near, TID['earL'], s.T[sl])
    ew = np.sqrt((u / .0200) ** 2 + ((v - .012) / .0240) ** 2 + ((w - .0150) / .0150) ** 2); bowl = np.maximum((ew - 1) * .0150, -(w - sheet_ - th * .8)); F[:] = smax(F, -bowl, .012)              # ear canal hollow into the skull
    s.tube(c0 + side * .0240 + ax * .010 + fwd * .010, c0 + side * .0200 + ax * .026 + fwd * .0085, [.0030, .0040, .0018], [.0030, .0040, .0018], .006, 'earL'); s.tube(c0 - side * .0235 + ax * .000 + fwd * .010, c0 - side * .0205 + ax * .024 + fwd * .0085, [.0028, .0038, .0018], [.0028, .0038, .0018], .006, 'earL')   # rolled rims low on both edges
    # eye: skin envelope, ball cavity, almond opening
    s.ell(EYE, (.0212, .0208, .0212), .010, H); s.F0 = s.F.copy(); sl, (x, y, z) = s.box(EYE - .035, EYE + .035); d = np.stack([x, y, z], -1) - EYE; g = GAZE; r = nrm(np.cross([0, 1, 0], g)); up = np.cross(g, r); u = d @ r; v = d @ up; w = d @ g; F = s.F[sl]
    ball = np.sqrt((d ** 2).sum(-1)) - (EYE_R + .0004); v2 = v - .10 * u                                                          # a heavy, nearly straight upper lid, a round lower one, the inner corner drawn down beside the nose
    al = np.hypot(u, v2 + .0345) - .0400; al2 = np.hypot(u, v2 - .0095) - .0198; al3 = np.hypot((u + .0165) / 1.6, v2 + .0030) - .0024; alm = np.maximum(smin(smax(al, al2, .002), al3, .003), -w); F[:] = smax(smax(F, -ball, .0012), -alm, .0024)
    s.poly([(.0075 * NW, .7105, .9675), (.0125 * NW, .7110, .9655), (.0170 * NW, .7150, .9630), (.0235 * NW, .7190, .9560)], [.0030, .0046, .0040, .0020], .0042, None, op=1)
    s.poly([(0, .7035, .9685), (.0090 * NW, .7045, .9685), (.0190 * NW, .7090, .9640), (.0285 * NW, .7200, .9510), (.0290 * NW, .7300, .9430)], [.0016, .0014, .0015, .0016, .0010], .005, None, op=1)   # lower edge of the leather, a T that narrows to the philtrum
    s.tube((0, .706, .9675), (0, .668, .9590), [.0008, .0011], [.0030, .0035], .007, None, op=1)
    # mouth: thin slot along the lip line that opens into an oral cavity
    sl, (x, y, z) = s.box((-1, .60, .74), (.09, .73, 1.0)); F = s.F[sl]; ym = mouth_line(z) - lipdip(x) 
    slot = np.maximum(np.abs(y - ym) - .0016, .8340 - z)                                                                                # open to the outside from the lip corner forward
    wid = np.interp(z, [.76, .82, .87, .915, .935], [.022, .034, .0300, .0225, .0120]); top = np.interp(z, [.76, .82, .89, .935], [.688, .694, .684, .672]); bot = np.interp(z, [.76, .82, .89, .93], [.662, .650, .6440, .6520]); cy = (top + bot) / 2; hy = (top - bot) / 2
    rho = np.sqrt((x / wid) ** 2 + ((y - cy) / hy) ** 2); cav = np.maximum((rho - 1) * np.minimum(wid, hy), np.maximum(.768 - z, z - .932)); F[:] = smax(F, -smin(slot, cav, .003), .0025)
    near = (z > .80) & (y < ym) & (s.D[sl] < .05) & (s.T[sl] == TID['head']); s.T[sl] = np.where(near & (z > .834), TID['jaw'], s.T[sl]); up_ = (y > ym) & (s.T[sl] == TID['jaw']); s.T[sl] = np.where(up_, TID['head'], s.T[sl])

# ---------------------------------------------------------------- meshing
def field_args(s): return (*s.sh, pt(s.X), pt(s.Y), pt(s.Z), pt(s.F))
def sample(s, P, h=.0015, grad=True): P = f32(P); v = np.zeros(len(P), np.float32); g = np.zeros((len(P), 3), np.float32); lib.sample(*field_args(s), pt(P), len(P), cf(h), pt(v), pt(g) if grad else None); return v, g
def tagsat(s, P): i = [np.clip(np.searchsorted(a, P[:, k]), 0, len(a) - 1) for k, a in enumerate((s.X, s.Y, s.Z))]; return s.T[i[0], i[1], i[2]]
def keep_big(P, I):
    n = len(P); g = sp.coo_matrix((np.ones(len(I) * 3), (I.ravel(), np.roll(I, 1, 1).ravel())), (n, n)); _, l = sp.csgraph.connected_components(g, False); big = np.bincount(l[I[:, 0]]).argmax(); return I[l[I[:, 0]] == big]
def compact(P, I, *a): u, inv = np.unique(I, return_inverse=True); return (P[u], inv.reshape(-1, 3).astype(np.int32), *[x[u] for x in a])
def cubes(s):
    from skimage.measure import marching_cubes
    v, I, _, _ = marching_cubes(s.F, 0.0); P = np.stack([np.interp(v[:, k], np.arange(len(a)), a) for k, a in enumerate((s.X, s.Y, s.Z))], 1); P[v[:, 0] < 1e-6, 0] = 0
    I = I[:, ::-1].copy(); P, I = compact(P, keep_big(P, I)); vol = np.einsum('ij,ij->i', P[I[:, 0]], np.cross(P[I[:, 1]], P[I[:, 2]])).sum(); return f32(P), i32(I if vol > 0 else I[:, ::-1])
def normals(P, I): n = np.zeros_like(P, dtype=float); f = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); [np.add.at(n, I[:, k], f) for k in range(3)]; return nrm(n)

def sizing(s, eps=.00042, lo=.0036, hi=.0165):
    """Target edge length per voxel from surface curvature (chord error eps), limited by region."""
    from scipy.ndimage import gaussian_filter, minimum_filter
    G = gaussian_filter(np.concatenate([s.F[2:0:-1], s.F], 0), 1.0)[2:]; H = sum(np.gradient(np.gradient(G, a, axis=k), a, axis=k) for k, a in enumerate((s.X, s.Y, s.Z)))
    H = np.abs(H); H[0] = H[1]; L = np.clip(np.sqrt(8 * eps / (gaussian_filter(H, 1.5) + 1e-3)), lo, hi); y = s.Y[None, :, None]; z = s.Z[None, None, :]; x = s.X[:, None, None]
    ss = lambda a, b, v: np.clip((v - a) / (b - a), 0, 1); face = ss(.62, .72, z) * ss(.56, .62, y); L = L * (1 - .62 * face); d = np.sqrt((x - EYE[0]) ** 2 + (y - EYE[1]) ** 2 + (z - EYE[2]) ** 2); L = np.where(d < .034, np.minimum(L, .0028 + np.maximum(d - .022, 0) * .2), L)
    m = (z > .82) & (np.abs(y - mouth_line(z)) < .012); L = np.where(m, np.minimum(L, .0040), L); ear = (z > .64) & (z < .78) & (y > .80) & (x > .055); L = np.where(ear, np.minimum(L, .0028), L); L = np.maximum(np.where(y < .07, np.maximum(L, .0041), L), np.where(face > .5, .0018, .0024)); return f32(gaussian_filter(minimum_filter(L, 3), 2.0, mode='nearest'))
def remesh(s, Sz, P, I, iters=8, scale=1.0, project=1):
    P = f32(P); I = i32(I); n = lib.remesh(*field_args(s), pt(Sz), pt(P), len(P), pt(I), len(I), iters, cf(scale), project); nv = lib.mesh_nv(); P2 = np.zeros((nv, 3), np.float32); I2 = np.zeros((n, 3), np.int32); b = np.zeros(nv, np.uint8); lib.mesh_get(pt(P2), pt(I2), pt(b)); return compact(P2, I2)
def fieldnormals(s, P, I, h=.0022): _, g = sample(s, P, h); g[P[:, 0] <= 1e-7, 0] = 0; a = nrm(g); b = normals(P, I); b[P[:, 0] <= 1e-7, 0] = 0; b = nrm(b); w = np.clip((np.einsum('ij,ij->i', a, b) - .3) / .5, 0, 1)[:, None]; return nrm(a * w + b * (1 - w))
def quality(P, I): a, b, c = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]; A = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2; e = ((b - a) ** 2).sum(1) + ((c - b) ** 2).sum(1) + ((a - c) ** 2).sum(1); return 4 * 3 ** .5 * A / e
def stage_mesh():
    s = sculpt(1.0); np.savez(C + '/field.npz', X=s.X, Y=s.Y, Z=s.Z, F=s.F, T=s.T, F0=s.F0); P, I = cubes(s); Sz = sizing(s); out = {}; print('mc', len(I))
    for l, (sc, src) in enumerate(((LODS[0], None), (LODS[1], 0), (LODS[2], 1), (FINE, None))):
        p, i = (P, I) if src is None else (out['P%d' % src], out['I%d' % src]); p, i = remesh(s, Sz, p, i, 10 if src is None else 8, sc); N = fieldnormals(s, p, i, .0022 * sc); q = quality(p, i); print('lod', l, 'half tris', len(i), 'quality min %.2f mean %.2f' % (q.min(), q.mean())); out.update({'P%d' % l: p, 'I%d' % l: i, 'N%d' % l: N})
    np.savez(C + '/mesh.npz', **out)
HT, W0 = .0800, .0415   # height and half width of the ear
LODS = (1.0, 1.75, 3.2); FINE = .62   # the close-up body of High and Ultra has a file of its own, assets/panther-fine.bin, so phones never load it
def loadfield(): z = np.load(C + '/field.npz'); s = Sculpt.__new__(Sculpt); s.X, s.Y, s.Z, s.F, s.T = (z[k] for k in 'XYZFT'); s.F0 = z['F0']; s.sh = s.F.shape; return s

# ---------------------------------------------------------------- skin weights (bone heat with anatomical masks)
def segments():
    """bone -> list of (a, b) segments used for distance."""
    S = {}; b = B; seq = ['hips', 'spine1', 'spine2', 'spine3', 'spine4', 'chest', 'neck1', 'neck2', 'neck3', 'head']
    for x, y in zip(seq, seq[1:]): S[x] = [(b[x], b[y])]
    S['hips'].append((b['hips'], b['tail1'])); S['head'] = [(b['head'], (0, .74, .80)), ((0, .74, .80), (0, .70, .93))]; S['jaw'] = [((0, .640, .76), (0, .640, .93)), ((.045, .645, .76), (.02, .645, .92))]
    for i in range(1, 12): S['tail%d' % i] = [(b['tail%d' % i], b['tail%d' % (i + 1)] if i < 11 else (0, .428, -1.37))]
    c = lambda x, y: S.__setitem__(x + 'L', [(b[x + 'L'], b[y + 'L'])])
    for x, y in [('scapula', 'humerus'), ('humerus', 'radius'), ('radius', 'carpus'), ('carpus', 'handToe'), ('femur', 'tibia'), ('tibia', 'tarsus'), ('tarsus', 'footToe'), ('dewa', 'dewb')]: c(x, y)
    S['dewaL'] = [(b['dewaL'], b['dewbL'] + [0, -.01, .01])]; S['scapulaL'] = [((.06, .76, .25), b['humerusL']), ((.07, .735, .29), (.11, .62, .33))]
    S['handToeL'] = [(b['handToeL'], (.11, .036, .362))]; S['footToeL'] = [(b['footToeL'], (.106, .036, -.482))]
    for q in 'fh':
        for i in range(1, 5):
            n = '%s%d' % (q, i); c(n + 'a', n + 'b'); S[n + 'bL'] = [(b[n + 'bL'], b[n + 'cL'] + [0, -.004, .004])]; S[n + 'cL'] = [(b[n + 'cL'], b[n + 'cL'] + [0, -.012, .014])]
    m = (b['earL'] + b['earTipL']) / 2; S['earL'] = [(b['earL'], m)]; S['earTipL'] = [(b['earTipL'] - [0, .004, 0], b['earTipL'] + [.006, .02, 0])]; return S
def segdist(P, a, b): a = np.asarray(a, float); b = np.asarray(b, float); d = b - a; t = np.clip(((P - a) @ d) / max(d @ d, 1e-12), 0, 1); return np.linalg.norm(P - a - t[:, None] * d, axis=1)
SP = ['hips', 'spine1', 'spine2', 'spine3', 'spine4', 'chest']; NK = ['neck1', 'neck2', 'neck3']
ALLOW = {'torso': (SP + ['neck1'], .080), 'neck': (['chest'] + NK + ['head'], .045), 'head': (['head'], .016), 'jaw': (['jaw'], .012), 'earL': (['earL', 'earTipL'], .010), 'tail': (['hips'] + ['tail%d' % i for i in range(1, 12)], .035),
         'foreU': ({'scapulaL': 1, 'humerusL': 1, 'radiusL': 1, 'chest': 1.25, 'spine4': 1.35}, .050), 'foreA': ({'humerusL': 1.1, 'radiusL': 1, 'carpusL': 1}, .036), 'foreP': (['carpusL', 'handToeL'] + ['f%daL' % i for i in range(1, 5)], .016),
         'hindU': ({'hips': 1.05, 'femurL': 1, 'tibiaL': 1}, .056), 'hindS': ({'femurL': 1.1, 'tibiaL': 1, 'tarsusL': 1}, .036), 'hindP': (['tarsusL', 'footToeL'] + ['h%daL' % i for i in range(1, 5)], .016), 'dew': (['dewaL', 'carpusL'], .008), 'pec': ({'chest': .6, 'spine4': .8, 'neck1': .9, 'humerusL': 1}, .030)}
for q in 'fh':
    for i in range(1, 5): ALLOW['%s%d' % (q, i)] = (['%s%d%sL' % (q, i, k) for k in 'ab'], .0065)  # the c bone carries only the claw, so the animator can sheathe it
def laplacian(P, I):
    """Cotan stiffness (positive semidefinite) and lumped areas."""
    n = len(P); W = sp.csr_matrix((n, n)); A = np.zeros(n)
    for k in range(3):
        i, j, o = I[:, k], I[:, (k + 1) % 3], I[:, (k + 2) % 3]; u = P[i] - P[o]; v = P[j] - P[o]; cr = np.linalg.norm(np.cross(u, v), axis=1); c = np.clip((u * v).sum(1) / np.maximum(cr, 1e-12), .02, 6) * .5; W = W + sp.csr_matrix((np.concatenate([c, c]), (np.concatenate([i, j]), np.concatenate([j, i]))), (n, n)); np.add.at(A, i, cr / 6)
    return sp.diags(np.asarray(W.sum(1)).ravel()) - W, A
def RN(n): return n[:-1] + 'R' if n.endswith('L') else n
def skin(s, P, I):
    """P, I = full symmetric mesh. returns dense weights (n, bones)."""
    AP = np.abs(P) * [1, 0, 0] + P * [0, 1, 1]; side = P[:, 0] >= 0; tg = tagsat(s, f32(AP)); Sg = segments(); n = len(P); G = np.zeros((n, len(BONES))); H = np.zeros(n)
    ym = mouth_line(P[:, 2]) - lipdip(AP[:, 0]); m = (P[:, 2] > .76) & (tg == TID['jaw']) & (P[:, 1] > ym + .0008); tg[m] = TID['head']; m = (P[:, 2] > .834) & (tg == TID['head']) & (P[:, 1] < ym - .0008); tg[m] = TID['jaw']
    for t, (al, ls) in ALLOW.items():
        v = np.nonzero(tg == TID[t])[0]
        if not len(v): continue
        al = al if isinstance(al, dict) else {a: 1 for a in al}; D = np.stack([min_(segdist(AP[v], *q) for q in Sg[a]) * w for a, w in al.items()], 1); D = np.maximum(D, 1e-4); d0 = D.min(1, keepdims=True); e = np.maximum(1 - (D - d0) / (.35 * d0 + .002), 0) ** 2; e /= e.sum(1, keepdims=True)
        for k, a in enumerate(al): G[v, np.where(side[v], IDX[a], IDX[RN(a)])] += e[:, k]
        H[v] = 1 / np.clip(d0[:, 0] * .8, ls * .5, ls) ** 2
    K, A = laplacian(P, I); M = sp.diags(H * A); W = spl.splu((K + M).tocsc()).solve(M @ G); W = np.maximum(W, 0); W /= W.sum(1, keepdims=True)
    # the brisket and belly between the forelegs stay on the ribcage: fade arm bones by distance from the arm itself
    ss_ = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1)); dr = segdist(AP, B['radiusL'], B['carpusL']); dh = segdist(AP, B['humerusL'], B['radiusL']); keepR = ss_(.098, .058, dr); keepH = np.maximum(ss_(.135, .075, dh), 0) * ss_(.010, .062, AP[:, 0]); rel = np.zeros(n)
    for sd, q in ((1, 'L'), (-1, 'R')):
        for nme, kp in (('radius', keepR), ('humerus', keepH)): own = np.where(sd * P[:, 0] >= -1e-9, kp, 0); j = IDX[nme + q]; rel += W[:, j] * (1 - own); W[:, j] *= own
    f_ = ss_(.12, .24, P[:, 2]); W[:, IDX['chest']] += rel * f_; W[:, IDX['spine4']] += rel * (1 - f_)
    # sparsify to 4 influences smoothly: alternate a soft top-4 with graph smoothing so no vertex pops between bone sets
    e = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]); L_ = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1); Adj = sp.csr_matrix((1 / np.maximum(L_, 1e-4), (e[:, 0], e[:, 1])), (n, n)); Adj = Adj + Adj.T; Adj = sp.diags(1 / np.asarray(Adj.sum(1)).ravel()) @ Adj
    body = np.isin(tg, [TID[k] for k in ('torso', 'neck', 'foreU', 'foreA', 'hindU', 'hindS', 'pec', 'tail')])[:, None]; W = W ** 1.15; W /= W.sum(1, keepdims=True)
    for it in range(40):
        o = np.sort(W, 1)[:, -5][:, None]; Q = np.maximum(W - o * min(1, .25 + it / 25), 0); Q /= Q.sum(1, keepdims=True); W = np.where(body, .35 * Q + .65 * (Adj @ Q), Q) if it < 39 else Q
    # facial helpers ride on the head weight
    for nme, c, r, amt in (('brow', B['browL'] + [.002, .002, 0], .030, .85), ('lip', B['lipL'] + [-.004, -.004, 0], .034, .85)):
        d = np.linalg.norm((AP - c) / [1.15, .8 if nme == 'brow' else .8, 1.1], axis=1); w = np.clip(1 - d / r, 0, 1); w = amt * w * w * (3 - 2 * w); w[(P[:, 1] < ym) & (P[:, 2] > .8)] = 0
        dl = np.linalg.norm(AP - EYE, axis=1)
        for sd, q in ((1, 'L'), (-1, 'R')): u = w * np.clip(.5 + sd * P[:, 0] / .012, 0, 1) * W[:, IDX['head']]; W[:, IDX[nme + q]] += u; W[:, IDX['head']] -= u
    return W
def min_(it): it = list(it); return it[0] if len(it) == 1 else np.minimum.reduce(it)
def top4(W):
    if W.shape[1] < 5: raise ValueError
    o = np.argsort(-W, 1)[:, :5]; ix = o[:, :4]; w = np.take_along_axis(W, ix, 1); w = np.maximum(w - np.maximum(np.take_along_axis(W, o[:, 4:], 1), .006), 0); w /= w.sum(1, keepdims=True); q = np.floor(w * 255 + 1e-6); r = 255 - q.sum(1); q[:, 0] += r; ix[q == 0] = 0; return ix.astype(np.uint8), q.astype(np.uint8)
def euler(x=0, y=0, z=0): cx, sx, cy, sy, cz, sz = *_cs(x), *_cs(y), *_cs(z); return np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
def _cs(a): return np.cos(a), np.sin(a)
def pose_mats(pose):
    """pose = {bone: (x, y, z) radians or dict(r=, t=)}; names without L/R suffix apply to both sides (y, z mirrored)."""
    q = {}
    for k, v in pose.items():
        for n, m in (((k, 1),) if k in IDX else ((k + 'L', 1), (k + 'R', -1))): q[n] = np.array([v[0], v[1] * m, v[2] * m]) + q.get(n, 0)
    R = np.zeros((len(BONES), 3, 3)); T = np.zeros((len(BONES), 3))
    for i, (n, *_r) in enumerate(BONES):
        r = euler(*q[n]) if n in q else np.eye(3); pa = PARENT[i]
        if pa < 0: R[i] = r; T[i] = POS[i]
        else: R[i] = R[pa] @ r; T[i] = T[pa] + R[pa] @ (POS[i] - POS[pa])
    return R, T
def deform(P, N, W, pose):
    R, T = pose_mats(pose); ix, w = top4(W); w = w / 255.; Q = np.zeros_like(P, dtype=float); M = np.zeros_like(Q)
    for k in range(4): j = ix[:, k]; Q += w[:, k:k + 1] * (np.einsum('nij,nj->ni', R[j], P - POS[j]) + T[j]); M += w[:, k:k + 1] * np.einsum('nij,nj->ni', R[j], N)
    return Q, nrm(M)
def stage_skin():
    s = loadfield(); z = np.load(C + '/mesh.npz'); P, I, N, src, sd = mirror(z['P0'], z['I0'], z['N0']); W = skin(s, P, I); np.savez(C + '/skin.npz', P=P, I=I, N=N, W=f32(W), src=src, sd=sd)
D2 = np.pi / 180
POSES = {
 'gallop_ext': {'scapulaL': (-20, 0, 0), 'humerusL': (-45, 0, 0), 'radiusL': (-5, 0, 0), 'carpusL': (15, 0, 0), 'scapulaR': (-15, 0, 0), 'humerusR': (-60, 0, 0), 'radiusR': (-10, 0, 0), 'femur': (45, 0, 0), 'tibia': (25, 0, 0), 'tarsus': (-10, 0, 0), 'footToe': (30, 0, 0), 'spine1': (-8, 0, 0), 'spine3': (-8, 0, 0), 'neck1': (-10, 0, 0), 'neck3': (10, 0, 0), 'tail1': (20, 0, 0)},
 'gallop_flex': {'scapula': (18, 0, 0), 'humerus': (45, 0, 0), 'radius': (-70, 0, 0), 'carpus': (60, 0, 0), 'femur': (-60, 0, 0), 'tibia': (40, 0, 0), 'tarsus': (-40, 0, 0), 'spine1': (14, 0, 0), 'spine2': (14, 0, 0), 'spine3': (12, 0, 0), 'spine4': (8, 0, 0), 'neck1': (-25, 0, 0)},
 'crouch': {'scapula': (25, 0, 0), 'humerus': (40, 0, 0), 'radius': (-95, 0, 0), 'carpus': (55, 0, 0), 'handToe': (-20, 0, 0), 'femur': (-50, 0, 0), 'tibia': (75, 0, 0), 'tarsus': (-65, 0, 0), 'footToe': (40, 0, 0), 'neck1': (15, 0, 0), 'neck3': (-15, 0, 0)},
 'turn': {'neck1': (0, 15, 0), 'neck2': (0, 15, 0), 'neck3': (0, 15, 0), 'head': (5, 15, 10), 'spine2': (0, 10, 0), 'spine3': (0, 10, 0), 'spine4': (0, 10, 0), **{'tail%d' % i: (0, 22, 0) for i in range(1, 12)}, 'scapulaL': (0, 0, 12), 'humerusL': (-20, 0, 25)},
 'roar': {'jaw': (45, 0, 0), 'head': (-15, 0, 0), 'lip': (-20, 0, 0), 'ear': (0, -30, 25), 'brow': (12, 0, 0), **{'tail%d' % i: (-28, 0, 0) for i in range(3, 12)}},
}
# ---------------------------------------------------------------- UV atlas: anatomical charts, ARAP flattening, bitmap packing
CHARTS = ['body', 'head', 'tail', 'foreOut', 'foreIn', 'hindOut', 'hindIn', 'soleF', 'soleH', 'earOut', 'earIn', 'mouthU', 'mouthL', 'socket']; CID = {n: i for i, n in enumerate(CHARTS)}
CSCALE = {'head': 1.75, 'mouthU': .8, 'mouthL': .8, 'socket': .6, 'earOut': 1.1, 'earIn': 1.2, 'soleF': 1.0, 'soleH': .9, 'foreIn': .85, 'hindIn': .85, 'foreOut': 1.1, 'hindOut': 1.05}
def segment(s, P, I, N):
    c = P[I].mean(1); n = nrm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])); tg = tagsat(s, f32(c)); x, y, z = c.T; ch = np.zeros(len(I), int); isin = lambda *a: np.isin(tg, [TID[k] for k in a])
    F, s.F = s.F, s.F0; dep, _ = sample(s, c, grad=False); s.F = F
    ch[z > .640] = CID['head']; ch[(z < -.555) & (y > .40) & isin('tail', 'torso', 'hindU')] = CID['tail']
    fore = isin('foreA', 'foreP', 'dew', 'f1', 'f2', 'f3', 'f4'); hind = isin('hindS', 'hindP', 'h1', 'h2', 'h3', 'h4'); fx = np.interp(y, [.05, .15, .42], [.110, .111, .118]); hx = np.interp(y, [.05, .23, .42], [.106, .108, .122])
    low = (z > .05) & (y < .43) & (x > .055) & (fore | isin('foreU')); fo = low & (y < .40); ch[fo] = np.where(x[fo] > fx[fo], CID['foreOut'], CID['foreIn'])
    lowh = (z < -.15) & (y < .43 - .0) & hind | ((z < -.15) & (y < .40) & isin('hindU')); ch[lowh] = np.where(x[lowh] > hx[lowh], CID['hindOut'], CID['hindIn'])
    inner = isin('hindU') & (n[:, 0] < -.15) & (y < .56) & (x < .115); ch[inner] = CID['hindIn']
    sf = (y < .030) & (n[:, 1] < -.35); ch[sf & (z > 0)] = CID['soleF']; ch[sf & (z < 0)] = CID['soleH']
    e = isin('earL') & (y > .772); fwd = nrm([.50, 0, 1.]); ch[e] = np.where(n[e] @ fwd > .12, CID['earIn'], CID['earOut'])
    d_ = c - EAR[3]; u_, v_, w_ = d_ @ EAR[2], d_ @ EAR[0], d_ @ EAR[1]; ch[((u_ / .0245) ** 2 + ((v_ - .007) / .0280) ** 2 + ((w_ - .0165) / .0165) ** 2 < 1) & (n @ EAR[1] > -.95) & (z > .68) & (dep < .02)] = CID['earIn']   # the whole ear canal, front wall included
    m = (dep < -.0030) & (z > .755) & (z < .945) & (y < .70) & (y > .64); ch[m] = np.where(y[m] > mouth_line(z[m]), CID['mouthU'], CID['mouthL']); so = (np.linalg.norm(c - EYE, axis=1) < EYE_R + .0012) & (((c - EYE) * n).sum(1) < .3 * EYE_R) | (np.linalg.norm(c - EYE, axis=1) < .026) & (dep < -.0012) & ((c - EYE) @ GAZE > -.002); ch[so] = CID['socket']
    # clean: majority vote, then absorb islands
    e = np.sort(np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]), 1); f = np.tile(np.arange(len(I)), 3); o = np.lexsort((e[:, 1], e[:, 0])); e, f = e[o], f[o]; q = np.nonzero((e[1:] == e[:-1]).all(1))[0]; a, b = f[q], f[q + 1]; el = np.linalg.norm(P[e[q, 0]] - P[e[q, 1]], axis=1)
    K = len(CHARTS); adj = sp.csr_matrix((np.concatenate([el, el]), (np.concatenate([a, b]), np.concatenate([b, a]))), (len(I),) * 2); hard = np.isin(ch, [CID['mouthU'], CID['mouthL'], CID['socket']])
    for _ in range(12): v = adj @ np.eye(K)[ch] + .0009 * np.eye(K)[ch]; ch = np.where(hard, ch, v.argmax(1))
    for _ in range(6):
        m = ch[a] == ch[b]; g = sp.coo_matrix((np.ones(m.sum()), (a[m], b[m])), (len(I),) * 2); nc, l = sp.csgraph.connected_components(g, False); sz = np.bincount(l); big = np.zeros(nc, bool)
        for k in range(K): u = np.unique(l[ch == k]); big[u[sz[u].argmax()] if len(u) else 0] = True
        bad = ~big[l]
        if not bad.any(): break
        v = adj @ (np.eye(K)[ch] * ~bad[:, None]); w = bad & (v.sum(1) > 0); lv = np.zeros((nc, K)); np.add.at(lv, l[w], v[w]); ch = np.where(bad & (lv[l].sum(1) > 0), lv[l].argmax(1), ch)
    return ch
def flatten(P, I, init, iters=60):
    """ARAP parameterisation (local/global, cotan weights) from an LSCM start."""
    n = len(P); a, b, c = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]; e1 = nrm(b - a); nn = nrm(np.cross(b - a, c - a)); e2 = np.cross(nn, e1); X = np.stack([np.zeros((len(I), 2)), np.stack([((b - a) * e1).sum(1), np.zeros(len(I))], 1), np.stack([((c - a) * e1).sum(1), ((c - a) * e2).sum(1)], 1)], 1)
    A = np.abs(X[:, 1, 0] * X[:, 2, 1]) / 2; d = np.sqrt(2 * A)[:, None]; W = np.stack([X[:, 2] - X[:, 1], X[:, 0] - X[:, 2], X[:, 1] - X[:, 0]], 1) / d[..., None]; r = np.repeat(np.arange(len(I)), 3); cc = I.ravel(); re = sp.csr_matrix((W[..., 0].ravel(), (r, cc)), (len(I), n)); im = sp.csr_matrix((W[..., 1].ravel(), (r, cc)), (len(I), n))
    M = sp.bmat([[re, -im], [im, re]]).tocsc(); p0 = init[:, 0].argmin(); p1 = init[:, 0].argmax(); pin = np.array([p0, p1, p0 + n, p1 + n]); val = np.array([init[p0, 0], init[p1, 0], init[p0, 1], init[p1, 1]]); free = np.setdiff1d(np.arange(2 * n), pin); rhs = -M[:, pin] @ val; Mf = M[:, free]; u = np.zeros(2 * n); u[pin] = val; u[free] = spl.spsolve((Mf.T @ Mf).tocsc() + sp.eye(len(free)) * 1e-12, Mf.T @ rhs); U = np.stack([u[:n], u[n:]], 1)
    cot = np.zeros((len(I), 3))  # cot of the angle opposite edge (k+1,k+2) at corner k
    for k in range(3): v1 = X[:, (k + 1) % 3] - X[:, k]; v2 = X[:, (k + 2) % 3] - X[:, k]; cot[:, k] = np.clip((v1 * v2).sum(1) / np.maximum(np.abs(v1[:, 0] * v2[:, 1] - v1[:, 1] * v2[:, 0]), 1e-12), .05, 8)
    K = sp.csr_matrix((n, n))
    for k in range(3): i, j = I[:, (k + 1) % 3], I[:, (k + 2) % 3]; w = cot[:, k]; K = K + sp.csr_matrix((np.concatenate([w, w, -w, -w]), (np.concatenate([i, j, i, j]), np.concatenate([i, j, j, i]))), (n, n))
    lu = spl.splu((K + sp.csr_matrix(([1.], ([0], [0])), (n, n)) * 1.0).tocsc())
    for it in range(iters):
        T = U[I]; S = np.zeros((len(I), 2, 2))
        for k in range(3): i, j = (k + 1) % 3, (k + 2) % 3; S += cot[:, k][:, None, None] * np.einsum('ni,nj->nij', T[:, i] - T[:, j], X[:, i] - X[:, j])
        q = np.arctan2(S[:, 1, 0] - S[:, 0, 1], S[:, 0, 0] + S[:, 1, 1]); R = np.stack([np.stack([np.cos(q), -np.sin(q)], 1), np.stack([np.sin(q), np.cos(q)], 1)], 1); B_ = np.zeros((n, 2))
        for k in range(3): i, j = (k + 1) % 3, (k + 2) % 3; v = cot[:, k][:, None] * np.einsum('nij,nj->ni', R, X[:, i] - X[:, j]); np.add.at(B_, I[:, i], v); np.add.at(B_, I[:, j], -v)
        U = lu.solve(B_)
    return U
def stage_uv(size=2048, pad=10):
    s = loadfield(); z = np.load(C + '/mesh.npz'); P, I, N = z['P0'].astype(float), z['I0'], z['N0']; ch = segment(s, P, I, N); parts = []
    flow = {'foreOut': (0, -1, 0), 'foreIn': (0, -1, 0), 'hindOut': (0, -1, 0), 'hindIn': (0, -1, 0), 'earOut': (0, 1, 0), 'earIn': (0, 1, 0)}
    for k, name in enumerate(CHARTS):
        f = np.nonzero(ch == k)[0]
        if not len(f): continue
        v, inv = np.unique(I[f], return_inverse=True); J = inv.reshape(-1, 3); p = P[v]; fl = np.array(flow.get(name, (0, 0, -1)), float); n = nrm(np.cross(p[J[:, 1]] - p[J[:, 0]], p[J[:, 2]] - p[J[:, 0]]).sum(0)); ax = np.cross(n, fl); U = flatten(p, J, np.stack([p @ fl, p @ ax], 1))
        # orientation preserving; rotate so the hair flow runs along +u, then scale to metres
        a, b, c = U[J[:, 0]], U[J[:, 1]], U[J[:, 2]]; ar = ((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]) / 2; X = p - p.mean(0); G = (U - U.mean(0)).T @ (X @ fl); th = np.arctan2(G[1], G[0]); R = np.array([[np.cos(th), np.sin(th)], [-np.sin(th), np.cos(th)]]); U = (U - U.mean(0)) @ R.T
        A3 = np.linalg.norm(np.cross(p[J[:, 1]] - p[J[:, 0]], p[J[:, 2]] - p[J[:, 0]]), axis=1) / 2; rr = np.abs(ar) / A3; print('%-8s tris %5d verts %5d  flips %3d  area ratio p5 %.2f p95 %.2f  size %.2f x %.2f' % (name, len(f), len(v), (ar <= 0).sum(), *np.percentile(rr, [5, 95]), *np.ptp(U, 0)))
        U = U * CSCALE.get(name, 1.); parts.append((name, f, v, J, U - U.min(0)))
    # pack: largest first, bitmap collision through FFT, biggest scale that fits
    from scipy.signal import fftconvolve
    cell = 4; G = size // cell
    def pack(sc):
        occ = np.zeros((G, G), bool); pos = {}
        for name, f, v, J, U in sorted(parts, key=lambda q: -np.ptp(q[4], 0).prod()):
            S = U * sc / cell + 3; w, h = np.ceil(S.max(0) + 4).astype(int)
            if w > G or h > G: return None
            _, id, _ = raster(np.c_[S, np.zeros(len(S))], J, int(w), int(h)); from scipy.ndimage import binary_dilation; m = binary_dilation(id >= 0, iterations=int(np.ceil(pad / cell / 2)) + 1); hit = fftconvolve(occ.astype(np.float32), m[::-1, ::-1].astype(np.float32), 'valid') > .5; fr = np.argwhere(~hit)
            if not len(fr): return None
            y, x = fr[(fr[:, 0] * 1.0 + fr[:, 1] * .02).argmin()]; occ[y:y + h, x:x + w] |= m; pos[name] = (x * cell + 3 * cell, y * cell + 3 * cell)
        return pos
    lo, hi, best = 600., 3200., None
    for _ in range(11):
        md = (lo + hi) / 2; r = pack(md)
        if r: lo, best = md, (md, r)
        else: hi = md
    sc, pos = best; print('atlas scale %.0f px/m' % sc); vP, uv, tri, vc = [], [], np.zeros((len(I), 3), int), []; o = 0
    for name, f, v, J, U in parts: vP.append(v); uv.append(U * sc + pos[name]); tri[f] = J + o; o += len(v); vc.append(np.full(len(v), CID[name]))
    np.savez(C + '/uv.npz', src=np.concatenate(vP), uv=np.concatenate(uv) / size, I=tri, ch=ch, vc=np.concatenate(vc), scale=sc)
# ---------------------------------------------------------------- colour from the graphic
GS = 4096 / 1400.  # landmarks are written in a 1400 px copy of the graphic
# (z, y on the sculpt's side silhouette) -> (x, y in the graphic)
MARKS = np.array([
 # topline, nose to tail
 (.966, .722, 1294, 474), (.945, .738, 1284, 460), (.900, .757, 1270, 449), (.862, .779, 1257, 438), (.832, .800, 1240, 414), (.800, .817, 1218, 402), (.755, .823, 1188, 394), (.660, .803, 1131, 385.5), (.550, .799, 1062, 384.5), (.420, .801, 963, 395.5), (.300, .789, 884, 392), (.200, .772, 838, 398), (.100, .760, 790, 411.5), (-.050, .761, 719, 418), (-.200, .775, 620, 411.5), (-.340, .780, 520, 404.5), (-.450, .762, 455, 411.5), (-.560, .712, 385, 432.5),
 # ear
 (.735, .812, 1181, 391), (.708, .850, 1190, 371), (.690, .845, 1172, 373), (.678, .812, 1138, 386),
 # face
 (.857, .738, 1237, 437), (.880, .729, 1253, 447), (.832, .746, 1221, 427), (.800, .602, 1188, 527), (.745, .602, 1160, 522.5), (.680, .606, 1131, 522.5),
 # throat, chest
 (.600, .563, 1083, 529.5), (.520, .510, 1022, 555), (.450, .440, 1012, 600), (.455, .560, 1004, 556),
 # belly
 (.228, .390, 902, 637), (.120, .402, 800, 645.5), (.020, .433, 727, 622), (-.110, .468, 645, 585), (-.205, .487, 580, 566),
 # arm: back edge (inside the white slit), then forearm, paw, front edge
 (.110, .640, 828, 512), (.142, .560, 872, 570), (.168, .480, 899, 624), (.150, .640, 846, 522), (.172, .560, 893, 578), (.196, .480, 921, 634), (.224, .425, 943, 701), (.250, .330, 1000, 742), (.276, .210, 1062, 784), (.283, .137, 1112, 817), (.322, .012, 1150, 838), (.380, .000, 1190, 838), (.425, .002, 1218, 835), (.441, .030, 1231, 822), (.415, .060, 1201, 800), (.385, .080, 1167, 807), (.362, .130, 1140, 795), (.355, .210, 1103.5, 760), (.352, .300, 1063, 709), (.356, .385, 1027, 652), (.402, .455, 1017, 623),
 # hind leg: rump and hamstring down the back, foot, up the shin
 (-.578, .610, 379, 481), (-.560, .540, 345, 556), (-.500, .420, 303, 589), (-.588, .262, 253, 591), (-.578, .200, 200, 639), (-.560, .130, 130, 703), (-.545, .075, 90, 762), (-.520, .012, 95, 811), (-.460, .000, 125, 818), (-.410, .002, 146, 813), (-.397, .030, 150, 798), (-.425, .058, 130, 789), (-.455, .085, 125, 770), (-.488, .140, 150, 738), (-.513, .215, 246, 676), (-.400, .335, 372, 641), (-.300, .385, 448, 612), (-.258, .425, 520, 588), (-.240, .462, 556, 571)], float)
UPPER = np.array([(.966, .700, 1292, 488), (.958, .668, 1283, 492), (.925, .661, 1262, 486), (.890, .661, 1243, 480), (.862, .667, 1226, 484), (.836, .672, 1214, 500), (.885, .7125, 1254, 456), (.925, .713, 1272, 464)], float)   # upper lip, dark muzzle panel
LOWER = np.array([(.836, .669, 1214, 506), (.862, .663, 1222, 526), (.890, .659, 1234, 537), (.925, .661, 1248, 536), (.948, .658, 1251, 532), (.950, .637, 1250, 547), (.920, .620, 1230, 554.5), (.870, .611, 1211, 542)], float)            # lower lip, chin
TAILC = np.array([(385, 432, 380, 481), (287, 479, 314, 504), (210, 534, 208, 573), (115.8, 574, 121.7, 601), (86, 569, 75.3, 591), (76, 543, 51.5, 545), (80, 517, 61.5, 506), (121.7, 498.5, 123.6, 480.5), (178, 491.5, 196, 474), (251, 463, 239.6, 453), (273, 420, 259, 420), (249, 392.5, 251, 407.5), (227, 394, 227.5, 407)], float)  # dorsal x,y, ventral x,y
def graphic():
    """Colours with every transparent pixel, the far-side legs and the drawn eye replaced by their surroundings."""
    from PIL import ImageDraw; from scipy.ndimage import distance_transform_edt, gaussian_filter, binary_erosion
    im = Image.open(ROOT + '/assets/panther-graphic.png').convert('RGBA'); a = np.asarray(im); al = a[..., 3] > 250; al = binary_erosion(al, iterations=3); m = Image.new('1', im.size, 0); d = ImageDraw.Draw(m); S = lambda P: [(x * GS, y * GS) for x, y in P]
    d.polygon(S([(571, 564), (545, 566), (515, 571), (487, 591), (470, 600), (373, 645), (318, 666), (285, 680), (285, 850), (395, 850), (395, 720), (480, 690), (545, 640)]), fill=1); d.polygon(S([(716, 621), (727, 624), (760, 635), (808, 646.5), (835, 660), (835, 845), (716, 845)]), fill=1); d.polygon(S([(462, 411), (452, 414), (400, 430), (340, 455), (283, 482), (200, 540), (150, 566), (152, 578), (208, 552), (290, 493), (345, 469), (405, 441), (455, 421), (463, 415)]), fill=1); d.polygon(S([(600, 515), (572, 521), (545, 532), (518, 552), (503, 569), (474, 579), (478, 588), (560, 582), (584, 572), (592, 548), (604, 526)]), fill=1); d.polygon(S([(600, 405), (640, 409), (720, 414), (760, 412), (800, 404), (860, 386), (890, 385), (938, 389), (942, 404), (885, 408), (840, 415), (780, 429), (720, 436), (660, 431), (596, 423)]), fill=1); d.polygon(S([(1183, 393), (1200, 396), (1235, 411), (1254, 426), (1260, 442), (1256, 446), (1249, 431), (1225, 418), (1195, 405), (1184, 399)]), fill=1); d.polygon(S([(1218, 422), (1238, 428), (1256, 438), (1258, 450), (1246, 449), (1232, 441), (1216, 434)]), fill=1)
    ok = al & ~np.asarray(m); dist, (iy, ix) = distance_transform_edt(~ok, return_indices=True); rgb = (a[..., :3] / 255.) ** 2.2; rgb = rgb[iy, ix]; rgb = np.stack([gaussian_filter(rgb[..., k], 1.4) for k in range(3)], -1); bl = np.stack([gaussian_filter(rgb[..., k], 9) for k in range(3)], -1); w = np.clip(dist / 10, 0, 1)[..., None]; return f32(rgb * (1 - w) + bl * w), ok
def bil(img, x, y): h, w = img.shape[:2]; x = np.clip(x - .5, 0, w - 1.001); y = np.clip(y - .5, 0, h - 1.001); i = x.astype(int); j = y.astype(int); fx = (x - i)[:, None]; fy = (y - j)[:, None]; return (img[j, i] * (1 - fx) + img[j, i + 1] * fx) * (1 - fy) + (img[j + 1, i] * (1 - fx) + img[j + 1, i + 1] * fx) * fy
def tailmap(P):
    """(t along, s dorsal..ventral) on the tail -> graphic px."""
    L = np.array([B['hips']] + [B['tail%d' % i] for i in range(1, 12)] + [(0, .428, -1.355)]); L[0] = (0, .685, -.46); u = np.linspace(0, 1, 600); Q = PchipInterpolator(np.linspace(0, 1, len(L)), L)(u); s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))]
    from scipy.spatial import cKDTree; _, k = cKDTree(Q[:, 1:]).query(P[:, 1:]); T = nrm(np.gradient(Q, axis=0))[k]; up = np.stack([0 * k, T[:, 2] * -1, T[:, 1]], 1) * 1.; d = P - Q[k]; r = np.maximum(np.linalg.norm(d, axis=1), 1e-6); h = np.clip((d * up).sum(1) / r, -1, 1); s0 = np.interp(-.56, -Q[:, 2][::1] * -1, s) if False else s[np.argmin(np.abs(Q[:, 2] + .56))]
    tt = (s[k] - s0) / (s[-1] - s0); D = TAILC; ln = np.r_[0, np.cumsum(np.linalg.norm(np.diff((D[:, :2] + D[:, 2:]) / 2, axis=0), axis=1))]; ln /= ln[-1]; f = PchipInterpolator(ln, D, extrapolate=True); E = f(np.clip(tt, -.12, 1)); w = (.5 + .5 * h * .86)[:, None]; return E[:, 2:] * (1 - w) + E[:, :2] * w
def smoothy(P, I, l=.040):
    """Side projection magnifies small bumps on surfaces that face up, so there the height is read from a smoothed copy (bilaplacian, keeps the overall shape)."""
    K, A = laplacian(P, I); Ai = sp.diags(1 / A); y = P[:, 1]; Y = spl.splu((sp.diags(A) + l ** 4 * (K @ Ai @ K)).tocsc()).solve(A * y); k = np.clip((y - .62) / .08, 0, 1) * np.clip((.955 - P[:, 2]) / .03, 0, 1) * np.clip((P[:, 2] + .66) / .1, 0, 1); return y + (Y - y) * k
def pxmap(P, ys, jaw, tg):
    """rest position (x>=0 half) -> graphic pixel (1400 scale). jaw = skin weight of the jaw bone, so upper and lower face use their own warp."""
    Q = np.stack([P[:, 2], ys + (P[:, 1] - ys) * tg], 1); fit = lambda M: RBFInterpolator(M[:, :2], M[:, 2:], kernel='thin_plate_spline', smoothing=1e-7)(Q); U = fit(np.concatenate([MARKS, UPPER])); L = fit(np.concatenate([MARKS, LOWER])); j = np.clip((jaw - .2) / .6, 0, 1); j = (j * j * (3 - 2 * j))[:, None]; A = U * (1 - j) + L * j
    tw = np.clip((-.525 - P[:, 2]) / .07, 0, 1) * np.clip((P[:, 1] - np.interp(P[:, 2], [-.60, -.52], [.40, .62])) / .06, 0, 1); tw = np.where(P[:, 2] < -.64, 1., tw); tw = tw * tw * (3 - 2 * tw); return A * (1 - tw[:, None]) + tailmap(P) * tw[:, None]
def tailframe(P):
    """(z-ordered arc 0..1 from the tail root, height across the tail -1..1, local radius)"""
    Q = np.array([(0, .690, -.46)] + [B['tail%d' % i] for i in range(1, 12)] + [(0, .428, -1.355)]); u = np.linspace(0, 1, 500); Q = PchipInterpolator(np.linspace(0, 1, len(Q)), Q)(u); from scipy.spatial import cKDTree; k = cKDTree(Q[:, 1:]).query(P[:, 1:])[1]; T = nrm(np.gradient(Q, axis=0))[k]; up = np.stack([0 * T[:, 0], -T[:, 2], T[:, 1]], 1); d = P - Q[k]; return u[k], (d * up).sum(1) / np.maximum(np.linalg.norm(d, axis=1), 1e-6)
def stage_color(size=2048):
    s = loadfield(); z = np.load(C + '/uv.npz'); m = np.load(C + '/mesh.npz'); src, uv, I = z['src'], z['uv'], z['I']; P = m['P0'][src].astype(float); N = m['N0'][src]; img, ok = graphic(); Image.fromarray((img[1000:2520:2, 100:3850:2] ** (1 / 2.2) * 255).astype(np.uint8)).save('/tmp/pl_fill.png'); sk = np.load(C + '/skin.npz'); ys = smoothy(m['P0'].astype(float), m['I0'])[src]; jw = np.load(C + '/skin.npz')['W'][:len(m['P0']), IDX['jaw']][src]; J = m['I0']; nv = len(m['P0']); E_ = np.concatenate([J[:, [0, 1]], J[:, [1, 2]], J[:, [2, 0]]]); Ad = sp.csr_matrix((np.ones(len(E_)), (E_[:, 0], E_[:, 1])), (nv, nv)); Ad = Ad + Ad.T; Ad = sp.diags(1 / np.asarray(Ad.sum(1)).ravel()) @ Ad; eart = (tagsat(s, f32(m['P0'])) == TID['earL']) * 1.
    for _ in range(14): eart = .4 * eart + .6 * (Ad @ eart)   # ears fade into the skull instead of ending on a row of triangles
    eart = eart[src]
    _, id, b = raster(np.c_[uv * size, np.zeros(len(uv))], I, size, size); k = id >= 0; T = I[id[k]]; w = b[k][..., None]; p = (P[T] * w).sum(1); it = lambda v: (v[T] * w[..., 0]).sum(1); q = np.concatenate([pxmap(p[a_:a_ + 200000], it(ys)[a_:a_ + 200000], it(jw)[a_:a_ + 200000], it(eart)[a_:a_ + 200000]) for a_ in range(0, len(p), 200000)])   # warp evaluated per texel, so the graphic's edges stay smooth
    n = nrm((N[T] * w).sum(1)); ch = z['ch'][id[k]]
    c = bil(img, q[:, 0] * GS, q[:, 1] * GS); c = paint(s, c, p, n, ch); c = np.maximum(c, 0) ** .92; c[:, 1] += .070 * c[:, 2]; c[:, 0] += .004 * c[:, 2];  # small lift so deep blues survive the filmic tone map without turning violet
    out = np.zeros((size, size, 3)); out[k] = np.clip(c, 0, 1)
    from scipy.ndimage import distance_transform_edt; _, (iy, ix) = distance_transform_edt(~k, return_indices=True); out = out[iy, ix]; im = Image.fromarray((out ** (1 / 2.2) * 255 + .5).astype(np.uint8)); im.save(C + '/color.png'); im.save(ROOT + '/assets/panther-color.webp', quality=90, method=6); print('webp %d KB' % (os.path.getsize(ROOT + '/assets/panther-color.webp') // 1024))
def noseleather(p):
    """1 inside the bare nose: a T with a rounded top that narrows to the philtrum."""
    hw = np.interp(p[:, 1], [.7025, .7045, .7090, .7150, .7200, .7250, .7285, .7310, .7325], NW * np.array([.0004, .0050, .0125, .0205, .0270, .0290, .0270, .0190, .0004])); t = np.clip((1.05 - np.abs(p[:, 0]) / hw) / .10, 0, 1); q = np.clip((p[:, 2] - .938) / .008, 0, 1); return t * t * (3 - 2 * t) * q * ((p[:, 1] > .7025) & (p[:, 1] < .7325))
def nostril(p): return np.minimum(segdist(p, (.0095 * NW, .7110, .9665), (.0170 * NW, .7150, .9630)), segdist(p, (.0170 * NW, .7150, .9630), (.0222 * NW, .7183, .9575)))
def paint(s, c, p, n, ch):
    """Hand-painted touches in linear RGB: pads, nose leather, lips, eye liner, ears, mouth."""
    tail_stripe = True
    is_ = lambda *a: np.isin(ch, [CID[k] for k in a]); ss = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1)); mix = lambda c, col, w: c * (1 - w[:, None]) + np.asarray(col) * w[:, None]; x, y, z = p.T
    navy = (.005, .007, .014); ink = (.0018, .004, .016)
    # tail: ground colour follows the graphic's tail gradient, the cyan line runs along both sides and fades onto the rump
    u, h = tailframe(p); th = np.arcsin(np.clip(h, -1, 1)); z0 = p[:, 2]; ontail = ss(-.60, -.68, z0); G = np.array([(0, .000, .105, .56), (.12, .000, .085, .50), (.35, .000, .068, .42), (.6, .000, .050, .30), (.8, .000, .062, .38), (1, .000, .080, .46)]); base = np.stack([np.interp(u, G[:, 0], G[:, k]) for k in (1, 2, 3)], 1); base = base * (1 + .35 * h[:, None]); c = c * (1 - ontail[:, None]) + base * ontail[:, None]
    yc = np.interp(z0, [-.72, -.64, -.56, -.48, -.41], [.640, .661, .667, .650, .625]); tb = np.arctan2(y - yc, x); rb = np.hypot(y - yc, x); bl = ss(-.62, -.72, z0); ts = np.interp(z0, [-.62, -.52, -.41], [.62, .74, .95]); dd = np.abs((tb - ts) * rb * (1 - bl) + (th - .62) * np.interp(u, [0, .3, 1], [.040, .031, .021]) * bl); wd = np.interp(z0, [-1.36, -1.30, -1.12, -1.075, -1.05, -.99, -.80, -.60, -.50, -.41], [0, .0030, .0036, 0, 0, .0036, .0052, .0058, .0048, 0]); reg = (is_('tail') | ((z0 < -.40) & (y > .62))); c = mix(c, (.000, .690, 1.0), ss(1., .72, dd / np.maximum(wd, 1e-5)) * reg * (wd > .0004))
    # paw pads
    dp = np.full(len(p), 9.); el = lambda c_, r_: np.linalg.norm((p - c_) / r_, axis=1); f_ = lambda a_, b_: np.minimum(a_, b_)
    for q_, cx_, zc_, bg in (('f', .110, .366, 1.26), ('h', .106, -.480, 1.0)):
        for i_ in range(1, 5): b_ = B['%s%dcL' % (q_, i_)]; dp = f_(dp, el([b_[0], .0085, b_[2] - .006], [.0138, .0135, .0165]))
        dp = f_(dp, el([cx_, .0105, zc_], [.0275 * bg, .0190, .0230])); dp = f_(dp, el([cx_ + .017 * bg, .010, zc_ - .010], [.0165, .0175, .0190])); dp = f_(dp, el([cx_ - .017 * bg, .010, zc_ - .010], [.0165, .0175, .0190]))
    for q_ in 'fh':
        for i_ in range(1, 5): b_ = B['%s%dcL' % (q_, i_)]; c = mix(c, (.006, .008, .014), ss(1.10, .70, el([b_[0], .0320, b_[2] + .0170], [.0080, .0086, .0120])) * .90)   # the sheath each claw grows from
    c = mix(c, navy, ss(1.12, .86, el([.113, .128, .270], [.0125, .0150, .0150])) * .95)   # the pad behind the wrist
    pad = ss(1.05, .95, dp) * ss(.0, .2, -n[:, 1]) if True else ss(.25, .60, -n[:, 1]) * ss(.030, .018, y) * ss(.55, .20, n[:, 2]); c = mix(c, navy, pad * .99)
    # nose leather, philtrum
    w = noseleather(p) * ss(.10, .35, n[:, 2]); c = mix(c, (.008, .009, .013), w * .97); c = mix(c, ink, ss(.0018, .0008, x) * ss(.955, .960, z) * ss(.664, .668, y) * ss(.712, .704, y) * .8)
    # nostril darkness and lip line
    c = mix(c, ink, ss(.0052, .0030, nostril(p)) * .95); tear = np.minimum(segdist(np.c_[x, y, z], (.0315, .7590, .8850), (.0298, .7535, .8920)), 9); c = mix(c, ink, ss(.0046, .0018, tear) * is_('head') * .60); dm = np.abs(y - (mouth_line(z) - lipdip(x))); c = mix(c, navy, ss(.0084, .0050, dm) * ss(.824, .838, z) * is_('head') * .92)
    # eye liner: distance to the ball rim, longer towards the inner corner, plus a bright line above
    r = np.linalg.norm(p - EYE, axis=1); g = GAZE; rr = nrm(np.cross([0, 1, 0], g)); up = np.cross(g, rr); u = (p - EYE) @ rr; v = (p - EYE) @ up; hd = is_('head') * ((p - EYE) @ g > 0); c = mix(c, ink, ss(.0197, .0184, r) * hd * .98); v2 = v - .10 * u; e = np.maximum(np.hypot(u, v2 + .0345) - .0400, np.hypot(u, v2 - .0095) - .0198); c = mix(c, ink, ss(.0058, .0026, e) * hd)
    # light accents of the graphic, laid out in 3D so they stay clean from above: the line along each side of the back, the brow streaks
    ice = (.24, .86, 1.0); back = is_('body', 'head') & (z > -.30) & (z < .45) & (y > .70); wl = np.interp(z, [-.25, -.10, .10, .28, .40], [0, .0040, .0064, .0060, 0]); xl = np.interp(z, [-.25, .0, .15, .30, .40], [.054, .060, .062, .056, .048]); c = mix(c, ice, ss(1., .74, np.abs(x - xl) / np.maximum(wl, 1e-5) * np.clip(n[:, 1], .4, 1) ** .5) * back * (wl > .0004))
    tb_ = np.clip((z - .770) / (.872 - .770), 0, 1); bx = np.interp(tb_, [0, .35, .7, 1], [.0560, .0535, .0405, .0225]); bw = .0052 * np.sin(np.pi * np.clip(tb_, .0, 1) ** .8); c = mix(c, ice, ss(1., .72, np.abs(x - bx) / np.maximum(bw, 1e-5)) * (bw > .0005) * (y > .757) * is_('head'))
    # ears: dark hollow, light rim
    ax_, fw_, sd_, c0_ = EAR; d = p - c0_; tc = np.clip((d @ ax_) / HT, 0, 1); inl = ss(1.02, .74, np.abs(d @ sd_) / np.maximum(W0 * (1 - tc ** 3.0), .003)) * ss(-.012, -.002, d @ ax_) * ss(-.12, .20, n @ fw_) * ss(.098, .090, np.linalg.norm(d, axis=1)) * (np.abs(d @ fw_) < .045) * ss(.000, .008, y - .782 + 0 * x); ea = np.clip((d @ sd_) / np.maximum(W0 * (1 - tc ** 3.0), .003), -1, 1)
    deep = ss(1.0, .35, np.abs(ea)) * ss(.95, .55, tc); hairs = np.clip(np.sin(ea * 21 + 3.1 * np.sin(tc * 7) + 1.7 * tc), 0, 1) ** 3 * ss(.05, .30, tc + .25 * np.abs(ea)) * ss(.92, .55, tc) * (.35 + .65 * ss(.1, .9, np.abs(ea)))   # her ear is dark at the bottom, bluer to its edges, with paler hairs across it
    hollow = np.array([.010, .040, .120]) * (1 - deep[:, None]) + np.array([.004, .008, .020]) * deep[:, None]; hollow = hollow + np.array([.022, .150, .330]) * hairs[:, None]; c = mix(c, hollow, inl * .97)
    # inside of the mouth
    mo = is_('mouthU', 'mouthL'); gum = np.array([.34, .075, .085]); thr = np.array([.055, .004, .010]); q = ss(.80, .765, z)[:, None]; mc = gum * (1 - q) + thr * q; rug = 1 - .22 * (np.sin(z * 900) > .55) * is_('mouthU') * (x < .016); lipw = ss(.0035, .0010, np.abs(y - mouth_line(z))) * ss(.80, .83, z); mc = mix(mc * rug[:, None], (.02, .012, .03), lipw * .9); c = np.where(mo[:, None], mc, c); c = np.where(is_('socket')[:, None], ink, c)
    return c

# ---------------------------------------------------------------- separate parts: teeth, claws, tongue, lids, whiskers, eyeballs
class Parts:
    def __init__(s): s.P, s.N, s.C, s.W, s.I, s.n = [], [], [], [], [], 0
    def add(s, P, I, col, w):
        """w: list of (bone, weights array or scalar)"""
        P = np.asarray(P, float); n = len(P); W = np.zeros((n, len(BONES)));
        for b_, q in w: W[:, IDX[b_]] += q
        s.P.append(P); s.N.append(normals(P, I)); s.C.append(np.broadcast_to(col, (n, 3))); s.W.append(W); s.I.append(np.asarray(I) + s.n); s.n += n
    def both(s, P, I, col, w): s.add(P, I, col, w); s.add(np.asarray(P) * [-1, 1, 1], np.asarray(I)[:, ::-1], col, [(RN(a) if a.endswith('L') else a, q) for a, q in w])
    def get(s): return [np.concatenate(q) for q in (s.P, s.I, s.N, s.C, s.W)]
def sweep(C_, ru, rw, k=8, hint=(1, 0, 0), close=True):
    """Tube through centres C_ with elliptic radii; collapses to a point where the radius is ~0."""
    C_ = np.asarray(C_, float); n = len(C_); T = nrm(np.gradient(C_, axis=0)); U = np.asarray(hint, float) - T * (T @ np.asarray(hint, float))[:, None]; U = nrm(U); V = np.cross(T, U); a = np.arange(k) * 2 * np.pi / k; P = C_[:, None] + U[:, None] * (np.cos(a)[None, :, None] * np.asarray(ru)[:, None, None]) + V[:, None] * (np.sin(a)[None, :, None] * np.asarray(rw)[:, None, None]); I = [[i * k + j, i * k + (j + 1) % k, (i + 1) * k + j] for i in range(n - 1) for j in range(k)] + [[i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j] for i in range(n - 1) for j in range(k)]; return P.reshape(-1, 3), np.array(I)
def horn(a, b, r, bend, n=7, k=8, flat=1., hint=(1, 0, 0), pw=.75):
    t_ = np.linspace(0, 1, n); a = np.asarray(a, float); b = np.asarray(b, float); C_ = a + (b - a) * t_[:, None] + np.asarray(bend) * (4 * t_ * (1 - t_))[:, None]; q = r * np.maximum(1 - t_ ** 1.6, .02) ** pw; P, I = sweep(C_, q * flat, q, k, hint); return P, I, np.repeat(t_, k)
def parts():
    S = Parts(); iv = np.array([.86, .80, .66]); ivt = np.array([.97, .95, .88]); L = lambda t_: iv + (ivt - iv) * np.clip(t_ * 1.6, 0, 1)[:, None]
    def tooth(a, b, r, bend, bone, **k): P, I, t_ = horn(a, b, r, bend, **k); S.both(P, I, L(t_), [(bone, 1)])
    tooth((.0178, .6820, .9250), (.0162, .6395, .9170), .0084, (.0012, 0, .0058), 'head', n=12, k=14); tooth((.0150, .6400, .9290), (.0160, .6790, .9285), .0070, (.0010, 0, .0050), 'jaw', n=12, k=14)
    for x, z, h in ((.0026, .9400, .0062), (.0074, .9390, .0068), (.0120, .9365, .0085)): tooth((x, .6750, z - .004), (x, .6715 - h, z - .003), .0025, (0, 0, .0008), 'head', n=4, k=6); tooth((x * .86, .6475, z - .006), (x * .88, .6530 + h, z - .006), .0023, (0, 0, .0006), 'jaw', n=4, k=6)
    for x, z, h, r in ((.0235, .9080, .0105, .0048), (.0265, .8890, .0170, .0080), (.0300, .8670, .0160, .0092)): tooth((x, .6720, z), (x - .001, .6670 - h, z - .002), r, (0, 0, 0), 'head', n=5, k=8, flat=.5, pw=1.); tooth((x - .0035, .6450, z - .006), (x - .003, .6520 + h * .85, z - .007), r * .95, (0, 0, 0), 'jaw', n=5, k=8, flat=.5, pw=1.)
    for pts, bone in (([(.0305, .6705, .858), (.0280, .6712, .884), (.0238, .6718, .907), (.0180, .6730, .9255), (.0115, .6732, .9360), (.0001, .6732, .9395)], 'head'), ([(.0270, .6475, .855), (.0240, .6462, .882), (.0203, .6450, .904), (.0162, .6440, .9235), (.0095, .6462, .9315), (.0001, .6470, .9335)], 'jaw')):   # gums: a soft roll along each row of teeth
        t_ = np.linspace(0, 1, 26); G_ = PchipInterpolator(np.linspace(0, 1, len(pts)), np.array(pts))(t_); wob = 1 + .10 * np.sin(t_ * 46); P, I = sweep(G_, .0046 * wob, .0056 * wob, 10, (1, 0, 0)); S.both(P, I, np.array([.46, .115, .13]) * (1 - .35 * (np.repeat(np.sin(t_ * 17) > .75, 10)))[:, None], [(bone, 1)])
    ca, cb = np.array([.006, .007, .011]), np.array([.045, .055, .075])
    for q in 'fh':
        for i in range(1, 5): n_ = '%s%dcL' % (q, i); c = B[n_]; P, I, t_ = horn((c[0], .0345, c[2] + .0080), (c[0], .0140, c[2] + .0365), .0098 if q == 'f' else .0082, (0, .0062, .0045), n=12, k=12, flat=.66, pw=.62); S.both(P, I, ca + (cb - ca) * np.clip(t_ * 1.3 - .2, 0, 1)[:, None], [(n_, 1)])
    c = B['dewbL']; P, I, t_ = horn((.0755, .1010, .3500), (.0750, .0850, .3590), .0040, (0, .0030, .0045), n=7, k=7, flat=.62); S.both(P, I, ca + (cb - ca) * np.clip(t_ * 1.3 - .2, 0, 1)[:, None], [('dewbL', 1)])
    # tongue
    z = np.linspace(.775, .9240, 13); y = np.interp(z, [.775, .82, .86, .90, .924], [.6660, .6655, .6640, .6640, .6655]); C_ = np.stack([0 * z, y, z], 1); w = np.interp(z, [.775, .82, .87, .905, .918, .924], [.016, .0215, .0190, .0140, .0095, .0012]); P, I = sweep(C_, w, np.interp(z, [.775, .90, .918, .924], [.0070, .0058, .0040, .0008]), 14); P[:, 1] -= .0022 * np.exp(-(P[:, 0] / .0035) ** 2) * (P[:, 1] > np.repeat(y, 14)); t1 = np.clip((P[:, 2] - .800) / .045, 0, 1); t2 = np.clip((P[:, 2] - .855) / .035, 0, 1); S.add(P, I, (.62, .13, .17), [('jaw', 1 - t1), ('tongue1', t1 * (1 - t2)), ('tongue2', t1 * t2)])
    # eyelids: sphere shells just outside the ball; rest = open, rotate lidUp +.72 and lidLo -.36 about X to close
    g = GAZE; r_ = nrm(np.cross([0, 1, 0], g)); up = np.cross(g, r_); tilt = .28
    for nme, e0, e1 in (('lidUpL', 24, 122), ('lidLoL', -34, -118)):  # lunes about the bone's X axis, so both rims meet along their whole length
        el = np.radians(np.linspace(e0, e1, 9)); po = np.radians(np.linspace(6, 174, 21)); E, A_ = np.meshgrid(el, po, indexing='ij'); lip = 1 + .012 * np.exp(-((E - el[0]) / .10) ** 2); d = np.stack([np.cos(A_), np.sin(A_) * np.sin(E), np.sin(A_) * np.cos(E)], -1); P = (EYE + d * (EYE_R - .0005) * lip[..., None]).reshape(-1, 3); K_ = 21; I = np.array([[a * K_ + b, (a + 1) * K_ + b, a * K_ + b + 1] for a in range(8) for b in range(K_ - 1)] + [[a * K_ + b + 1, (a + 1) * K_ + b, (a + 1) * K_ + b + 1] for a in range(8) for b in range(K_ - 1)]); q = np.einsum('ij,ij->i', normals(P, I), P - EYE).mean(); I = I if q > 0 else I[:, ::-1]; rim = np.exp(-((E - el[0]) / .16) ** 2).ravel()[:, None]; S.both(P, I, np.array([.0, .10, .34]) * (1 - rim) + np.array([.002, .004, .015]) * rim, [(nme, 1)])
    fld = loadfield()
    def root(ax, u, z_):  # whisker roots sit just under the skin, wherever the sculpt puts it
        t_ = np.linspace(.015, .095, 400) if ax == 'x' else np.linspace(.745, .830, 400); q = np.stack([t_, 0 * t_ + u, 0 * t_ + z_] if ax == 'x' else [0 * t_ + u, t_, 0 * t_ + z_], 1); v = sample(fld, q, grad=False)[0]; q = q[np.nonzero(v < 0)[0][-1]]; q[0 if ax == 'x' else 1] -= .0008; return q
    hard = S.get(); Wk = Parts(); rng = np.random.default_rng(11)
    for row, (y0, nn) in enumerate(((.6985, 3), (.6910, 4), (.6840, 3))):
        for j in range(nn): z0 = .9300 - .0105 * j - .003 * (row % 2); a = root('x', y0 - .001 * j, z0); ln = .105 + .018 * j - .012 * abs(row - 1) + rng.uniform(-.008, .008); d = nrm([1, .10 - .16 * row, -.10 - .22 * j]); t_ = np.linspace(0, 1, 9); C_ = a + d * ln * t_[:, None] + np.array([-.006, -.022 - .006 * row, -.030]) * (t_ ** 2)[:, None]; P, I = sweep(C_, .00050 * (1 - t_ * .85), .00050 * (1 - t_ * .85), 3, (0, 1, 0)); Wk.both(P, I, (.80, .93, 1.), [('head', .45), ('lipL', .55)])
    for j in range(3): a = root('y', .046 + .004 * j, .850 - .006 * j); d = nrm([.75, .75 + .1 * j, .35 - .3 * j]); t_ = np.linspace(0, 1, 7); C_ = a + d * .050 * t_[:, None] + np.array([.004, -.012, -.010]) * (t_ ** 2)[:, None]; P, I = sweep(C_, .0005 * (1 - t_ * .85), .0005 * (1 - t_ * .85), 3, (0, 0, 1)); Wk.both(P, I, (.80, .93, 1.), [('head', .5), ('browL', .5)])
    return hard, Wk.get(), eyes()
def eyes(nr=16, k=28):
    """Eyeball with cornea bulge. 'uv' = position on the iris plane in gaze space (-1..1 at the ball's edge) packed to 0..1."""
    out = []; th = np.radians(np.r_[np.linspace(0, 50, 9), 60, 72, 86, 100, 118]); g = GAZE; r_ = nrm(np.cross([0, 1, 0], g)); up = np.cross(g, r_); P, U = [EYE + g * 1], []; R0 = EYE_R - .0022
    a = np.arange(k) * 2 * np.pi / k; rad = R0 + .0015 * np.clip(1 - (np.degrees(th) / 44) ** 2, 0, 1); V = [(EYE + g * rad[0])[None]]; uv = [np.zeros((1, 2))]
    for i in range(1, len(th)): V.append(EYE + rad[i] * (np.cos(th[i]) * g + np.sin(th[i]) * (np.cos(a)[:, None] * r_ + np.sin(a)[:, None] * up))); uv.append(np.degrees(th[i]) / 118 * np.stack([np.cos(a), np.sin(a)], 1))
    I = [[0, 1 + j, 1 + (j + 1) % k] for j in range(k)] + [[1 + (i - 1) * k + j, 1 + i * k + j, 1 + i * k + (j + 1) % k] for i in range(1, len(th) - 1) for j in range(k)] + [[1 + (i - 1) * k + j, 1 + i * k + (j + 1) % k, 1 + (i - 1) * k + (j + 1) % k] for i in range(1, len(th) - 1) for j in range(k)]; I = np.array(I); P = np.concatenate(V); uv = np.concatenate(uv); N = normals(P, I); s_ = np.sign(((P - EYE) * N).sum(1).mean()); N = N * s_; I = I if s_ > 0 else I[:, ::-1]; W = np.zeros((len(P), len(BONES))); W[:, IDX['eyeL']] = 1; W2 = np.zeros_like(W); W2[:, IDX['eyeR']] = 1; F = np.array([-1, 1, 1]); n = len(P)
    return np.concatenate([P, P * F]), np.concatenate([I, I[:, ::-1] + n]), np.concatenate([N, N * F]), np.concatenate([uv, uv * [-1, 1]]) * .5 + .5, np.concatenate([W, W2])
# ---------------------------------------------------------------- export
def closelips(P, N, W, deg=.95):
    """The mouth slot is carved a few mm wide so the lips stay separate surfaces; swing jaw and tongue shut by that much."""
    R_ = euler(-deg * D2); w = (W[:, IDX['jaw']] + W[:, IDX['tongue1']] + W[:, IDX['tongue2']])[:, None]; J = B['jaw']; return P * (1 - w) + ((P - J) @ R_.T + J) * w, nrm(N * (1 - w) + (N @ R_.T) * w)
def hemisphere(n=96): i = np.arange(n) + .5; r = np.sqrt(i / n); a = i * 2.399963; return f32(np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - r * r)], 1))
def bakeao(s, P, N, maxd=.22): o = np.zeros(len(P), np.float32); d = hemisphere(); P = f32(np.abs(P) * [1, 0, 0] + P * [0, 1, 1]); N = f32(N); lib.ao(*field_args(s), pt(P), pt(N), len(P), pt(d), len(d), cf(maxd), pt(o)); return o
def stage_export():
    from scipy.spatial import cKDTree
    s = loadfield(); m = np.load(C + '/mesh.npz'); z = np.load(C + '/uv.npz'); k = np.load(C + '/skin.npz'); n0 = len(m['P0']); Wh = k['W'][:n0].astype(float); P0, N0, I0 = m['P0'].astype(float), m['N0'], m['I0']; blob = []; head = {'meshes': [], 'bones': NAMES}; off = [0]
    def put(a): a = np.ascontiguousarray(a); b_ = a.tobytes(); b_ += b'\0' * (-len(b_) % 4); o = off[0]; blob.append(b_); off[0] += len(b_); return o
    def mesh(name, P, I, N, W, uv=None, ao=None, col=None):
        lo, hi = P.min(0), P.max(0); q = np.round((P - lo) / (hi - lo) * 65535).astype(np.uint16); l1 = np.abs(N).sum(1, keepdims=True); o = N / l1; u = np.where(o[:, 2:] >= 0, o[:, :2], (1 - np.abs(o[:, 1::-1])) * np.where(o[:, :2] >= 0, 1, -1)); ix, w = top4(W); e = dict(name=name, nv=len(P), ni=int(I.size), lo=[round(float(v), 6) for v in lo], hi=[round(float(v), 6) for v in hi], pos=put(q), nor=put(np.round(u * 32767).astype(np.int16)), si=put(ix), sw=put(w), idx=put(I.astype(np.uint16 if len(P) < 65536 else np.uint32)))
        if len(P) > 65535: e['wide'] = 1
        if uv is not None: e['uv'] = put(np.round(np.clip(uv, 0, 1) * 65535).astype(np.uint16))
        if ao is not None: e['ao'] = put(np.round(np.clip(ao, 0, 1) * 255).astype(np.uint8))
        if col is not None: e['col'] = put(np.round(np.clip(col, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8))
        head['meshes'].append(e); print('%-9s %6d verts %6d tris' % (name, len(P), I.shape[0]))
    def full(P, I, N, W, uv, ao, src):  # half -> both sides, welding positions but keeping uv splits; the midline is shared
        on = P[:, 0] <= 1e-7; mm = np.where(on, np.arange(len(P)), len(P) + np.cumsum(~on) - 1); F = np.array([-1, 1, 1]); mir = [IDX[RN(q)] if q.endswith('L') else IDX[q[:-1] + 'L'] if q.endswith('R') else i for i, q in enumerate(NAMES)]; j = ~on; return np.concatenate([P, P[j] * F]), np.concatenate([I, mm[I][:, ::-1]]), np.concatenate([N, N[j] * F]), np.concatenate([W, W[j][:, mir]]), np.concatenate([uv, uv[j]]), np.concatenate([ao, ao[j]])
    def trim(P, I): c = P[I].mean(1) - EYE; r = np.linalg.norm(c, axis=1); return ~((r < EYE_R + .0014) & (c @ GAZE < -.40 * r))  # drop the unseen back of the eye socket
    def save(file): head['eye'] = dict(r=EYE_R, gaze=[float(v) for v in GAZE]); j = json.dumps(head, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4); open(ROOT + '/assets/' + file, 'wb').write(np.array([0x544E4150, len(j)], np.uint32).tobytes() + j + b''.join(blob)); print('%s %d KB' % (file, os.path.getsize(ROOT + '/assets/' + file) // 1024)); blob.clear(); head['meshes'].clear(); off[0] = 0
    for l in (3, 0, 1, 2):
        if l == 0: src, uv, I = z['src'], z['uv'], z['I']; P, N, W = P0[src], N0[src], Wh[src]
        else:
            Pl, Nl, Il = m['P%d' % l].astype(float), m['N%d' % l], m['I%d' % l]; ch = segment(s, Pl, Il, Nl); key = Il * 64 + ch[:, None]; uq, inv = np.unique(key, return_inverse=True); I = inv.reshape(-1, 3); vi, vc = uq // 64, uq % 64; P, N = Pl[vi], Nl[vi]; uv = np.zeros((len(vi), 2)); d, j = cKDTree(np.c_[P0, N0 * .015]).query(np.c_[P, N * .015], k=4); w = 1 / (d + 1e-4) ** 2; w /= w.sum(1, keepdims=True); W = (Wh[j] * w[..., None]).sum(1)
            for q in range(len(CHARTS)):
                a = np.nonzero(vc == q)[0]; f = z['I'][z['ch'] == q]
                if not len(a): continue
                X = P0[z['src'][f]]; U = z['uv'][f]; e1, e2 = X[:, 1] - X[:, 0], X[:, 2] - X[:, 0]; g11, g12, g22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1); D = g11 * g22 - g12 ** 2 + 1e-18; cn = np.c_[X.mean(1)]; fn_ = nrm(np.cross(e1, e2)); _, nb = cKDTree(np.c_[cn, fn_ * .02]).query(np.c_[P[a], N[a] * .02], k=min(6, len(f))); nb = nb.reshape(len(a), -1); acc = np.zeros((len(a), 2)); ws = np.zeros(len(a))
                for c_ in nb.T: r = P[a] - X[c_, 0]; b1, b2 = (r * e1[c_]).sum(1), (r * e2[c_]).sum(1); s1 = (g22[c_] * b1 - g12[c_] * b2) / D[c_]; s2 = (g11[c_] * b2 - g12[c_] * b1) / D[c_]; w_ = 1 / (np.linalg.norm(P[a] - cn[c_], axis=1) + 1e-4) ** 2; acc += w_[:, None] * (U[c_, 0] + s1[:, None] * (U[c_, 1] - U[c_, 0]) + s2[:, None] * (U[c_, 2] - U[c_, 0])); ws += w_
                uv[a] = acc / ws[:, None]
        I = I[trim(P, I)]; u_, inv = np.unique(I, return_inverse=True); I = inv.reshape(-1, 3); P, N, W, uv = P[u_], N[u_], W[u_], uv[u_]; ao = bakeao(s, P, N); P, N = closelips(P, N, W); P, I, N, W, uv, ao = full(P, I, N, W, uv, ao, None); mesh('lod%d' % l if l < 3 else 'fine', P, I, N, W, uv, ao)
        if l == 3: save('panther-fine.bin')
    hard, wk, ey = parts(); hard[0], hard[2] = closelips(hard[0], hard[2], hard[4]); mesh('parts', hard[0], hard[1], hard[2], hard[4], col=hard[3]); mesh('whiskers', wk[0], wk[1], wk[2], wk[4], col=wk[3]); mesh('eyes', ey[0], ey[1], ey[2], ey[4], uv=ey[3])
    save('panther.bin')

# ---------------------------------------------------------------- preview renderer (numpy + native rasteriser)
def raster(S, I, W, H, cull=0): zb = np.full((H, W), 1e9, np.float32); id = np.full((H, W), -1, np.int32); b = np.zeros((H, W, 3), np.float32); S = f32(S); I = i32(I); lib.raster(pt(S), pt(I), len(I), W, H, pt(zb), pt(id), pt(b), cull); return zb, id, b
def mirror(P, I, N=None):
    """Weld the half mesh with its mirror. returns P, I, N, source index, side."""
    n = len(P); on = P[:, 0] <= 1e-7; m = np.where(on, np.arange(n), n + np.cumsum(~on) - 1); P2 = np.concatenate([P, P[~on] * [-1, 1, 1]]); I2 = np.concatenate([I, m[I][:, ::-1]]); src = np.concatenate([np.arange(n), np.nonzero(~on)[0]]); N2 = None if N is None else np.concatenate([N, N[~on] * [-1, 1, 1]]); return P2, I2, N2, src, np.concatenate([np.ones(n), -np.ones((~on).sum())])
def view(P, I, N, eye_dir, center, span, W, H, col=None, persp=0, up=(0, 1, 0)):
    f = nrm(-np.asarray(eye_dir, float)); r = nrm(np.cross(f, up)); u = np.cross(r, f); d = P - np.asarray(center); sc = W / span; z = d @ f; k = 1 / (1 + persp * z) if persp else 1; S = np.stack([W / 2 + d @ r * sc * k, H / 2 - d @ u * sc * k, z], 1)
    zb, id, b = raster(S, I, W, H); m = id >= 0; T = I[id[m]]; n = nrm((N[T] * b[m][..., None]).sum(1)); n = np.where((n @ f)[:, None] > 0, -n, n); c = np.full((len(n), 3), .62) if col is None else (col[T] * b[m][..., None]).sum(1)
    L1 = nrm(-f + .9 * u - .7 * r); L2 = nrm(-f * .3 + r - .1 * u); hv = nrm(L1 - f); lit = .20 + .75 * np.clip(n @ L1, 0, 1) + .22 * np.clip(n @ L2, 0, 1) + .12 * (n @ u); im = np.full((H, W, 3), .16); im[m] = np.clip(c * lit[:, None] + .20 * np.clip(n @ hv, 0, 1)[:, None] ** 24, 0, 1); return im
def sheet(ims, path): Image.fromarray((np.clip(np.concatenate(ims, 0) if ims[0].ndim == 3 else ims, 0, 1) ** .85 * 255).astype(np.uint8)).save(path)

def wire(P, I, N, *a, **k):  # flat shaded facets, to judge topology
    f = nrm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])); Q = P[I].reshape(-1, 3); return view(Q, np.arange(len(Q)).reshape(-1, 3), np.repeat(f, 3, 0), *a, **k)
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'mesh':
    stage_mesh(); z = np.load(C + '/mesh.npz'); hc = (0, .715, .82); rows = []
    for l in range(3):
        P, I, N, *_ = mirror(z['P%d' % l], z['I%d' % l], z['N%d' % l]); fn = wire; rows.append(np.concatenate([fn(P, I, N, (.8, .3, .7), (0, .42, -.1), 2.1, 640, 420, persp=.2), fn(P, I, N, (.65, .12, 1), hc, .34, 420, 420, persp=.5), view(P, I, N, (.65, .12, 1), hc, .34, 420, 420, persp=.5), fn(P, I, N, (.6, .4, 1), (.11, .05, .37), .2, 420, 420, persp=.5)], 1))
    sheet(rows, '/tmp/pl_mesh.png')
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'look':
    q = float(sys.argv[2]) if len(sys.argv) > 2 else 1.6; s = sculpt(q); P, I = cubes(s); v, g = sample(s, P, .002); N = nrm(g); N[P[:, 0] == 0, 0] = 0; P, I, N, *_ = mirror(P, I, N); print('tris', len(I))
    import math; ph, th = np.meshgrid(np.linspace(0, math.pi, 17), np.linspace(0, 2 * math.pi, 33), indexing='ij'); ev = np.stack([np.sin(ph) * np.cos(th), np.cos(ph), np.sin(ph) * np.sin(th)], -1).reshape(-1, 3); ei = np.array([[a * 33 + b, a * 33 + b + 1, (a + 1) * 33 + b, (a + 1) * 33 + b, a * 33 + b + 1, (a + 1) * 33 + b + 1] for a in range(16) for b in range(32)]).reshape(-1, 3)
    col = np.full((len(P), 3), .62)
    for sx in (1, -1):
        c = EYE * [sx, 1, 1]; g = GAZE * [sx, 1, 1]; I = np.concatenate([I, ei + len(P)]); P = np.concatenate([P, c + ev * (EYE_R - .0002)]); N = np.concatenate([N, ev]); a = ev @ g; col = np.concatenate([col, np.where((a > .93)[:, None], [.02, .02, .02], np.where((a > .62)[:, None], [.9, .7, .15], [.1, .1, .1]))])
    _v = view; view = lambda *a, **k: _v(*a, col=col, **k)
    W = 1100; a = view(P, I, N, (1, 0, 0), (0, .42, -.18), 2.45, W, 420); a2 = view(P, I, N, (.8, .35, .75), (0, .42, .0), 2.0, W // 2, 420, persp=.25); a3 = view(P, I, N, (.75, .5, -1), (0, .42, -.1), 2.0, W // 2, 420, persp=.25)
    a4 = view(P, I, N, (0, .05, 1), (0, .45, 0), 1.2, W // 4, 420, persp=.3); a5 = view(P, I, N, (0, .3, -1), (0, .45, 0), 1.2, W // 4, 420, persp=.3); a6 = view(P, I, N, (.001, 1, 0), (0, .4, -.18), 2.45, W // 2, 420, up=(1, 0, 0))
    sheet([a, np.concatenate([a2, a3], 1), np.concatenate([a4, a5, a6], 1)], '/tmp/pl_body.png')
    hc = (0, .715, .84); h = lambda d, c=hc, sp=.36, p=.6: view(P, I, N, d, c, sp, 520, 480, persp=p)
    sheet([np.concatenate([h((1, 0, 0)), h((.65, .12, 1)), h((0, 0, 1))], 1), np.concatenate([h((.5, .9, .8)), h((.6, -.35, 1)), h((.6, .1, .9), (.110, .06, .37), .24)], 1), np.concatenate([h((.0, .5, 1), (.110, .05, .38), .2), h((1, .1, 0), (.110, .09, .36), .26), h((.8, .3, .8), (.106, .1, -.49), .3)], 1)], '/tmp/pl_head.png')
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'skin':
    stage_skin(); z = np.load(C + '/skin.npz'); P, I, N, W = z['P'], z['I'], z['N'], z['W']; r1, r2 = [], []
    for k, p in POSES.items():
        Q, M = deform(P, N, W, {a: tuple(np.array(b) * D2) for a, b in p.items()}); r1.append(np.concatenate([view(Q, I, M, (1, .1, .2), (0, .42, -.1), 2.4, 900, 440), view(Q, I, M, (.7, .5, .9), (0, .42, -.0), 2.0, 700, 440, persp=.2)], 1))
        if k == 'roar': r2 = [np.concatenate([view(Q, I, M, d, (0, .72, .8), .42, 520, 480, persp=.5) for d in ((1, .05, 0), (.65, .1, 1), (.2, -.1, 1))], 1)]
    rng = np.random.default_rng(3); pal = rng.uniform(.15, 1, (len(BONES), 3)); col = W @ pal; r2.append(np.concatenate([view(P, I, N, (1, .1, .2), (0, .42, -.1), 2.4, 1040, 480, col=col), view(P, I, N, (.6, .3, 1), (.05, .5, .6), .9, 520, 480, col=col, persp=.3)], 1)); sheet(r1, '/tmp/pl_pose.png'); sheet(r2, '/tmp/pl_roar.png')
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'uv':
    stage_uv(); z = np.load(C + '/uv.npz'); m = np.load(C + '/mesh.npz'); W = 1024; S = np.c_[z['uv'] * W, np.zeros(len(z['uv']))]; _, id, b = raster(S, z['I'], W, W); pal = np.random.default_rng(5).uniform(.25, 1, (20, 3)); im = np.full((W, W, 3), .1); k = id >= 0; P = m['P0'][z['src']]; pp = (P[z['I'][id[k]]] * b[k][..., None]).sum(1); chk = (np.floor(pp / .02).sum(1) % 2)[:, None] * .3 + .7; im[k] = pal[z['ch'][id[k]]] * chk; print('fill %.2f' % k.mean())
    Q = m['P0'][m['I0']].reshape(-1, 3); col = np.repeat(pal[z['ch']], 3, 0); N = m['N0'][m['I0']].reshape(-1, 3); T = np.arange(len(Q)).reshape(-1, 3); v = lambda d, c, sp, w, h: view(Q, T, N, d, c, sp, w, h, col=col); sheet([im, np.concatenate([v((1, .1, .1), (0, .42, -.1), 2.4, 1024, 420)], 1), np.concatenate([v((-1, .1, .1), (0, .42, -.1), 2.4, 1024, 420)], 1), np.concatenate([v((.7, .1, 1), (0, .72, .82), .4, 512, 420), v((.6, -.5, 1), (.11, .05, .37), .22, 512, 420)], 1)], '/tmp/pl_uv.png')
def colorview(tex, uvz, P, I, N, *a, W=0, H=0, **k):  # textured preview: P, N per split vertex
    pass
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'color':
    stage_color(); z = np.load(C + '/uv.npz'); m = np.load(C + '/mesh.npz'); P = m['P0'][z['src']].astype(float); N = m['N0'][z['src']]; I = z['I']; tex = (np.asarray(Image.open(C + '/color.png')) / 255.); uv = z['uv']
    P2 = np.concatenate([P, P * [-1, 1, 1]]); N2 = np.concatenate([N, N * [-1, 1, 1]]); I2 = np.concatenate([I, I[:, ::-1] + len(P)]); UV = np.concatenate([uv, uv]); UVc = np.c_[UV, np.zeros(len(UV))]
    def tv(d, c, sp, W, H, **k):  # render uv, then look the texture up per pixel
        f = nrm(-np.asarray(d, float)); up = k.get('up', (0, 1, 0)); r = nrm(np.cross(f, up)); u = np.cross(r, f); dd = P2 - np.asarray(c); sc = W / sp; zz = dd @ f; kk = 1 / (1 + k.get('persp', 0) * zz); S = np.stack([W / 2 + dd @ r * sc * kk, H / 2 - dd @ u * sc * kk, zz], 1); _, id, b = raster(S, I2, W, H); m_ = id >= 0; T = I2[id[m_]]; q = (UV[T] * b[m_][..., None]).sum(1); col = bil(tex, q[:, 0] * 2048, q[:, 1] * 2048); n = nrm((N2[T] * b[m_][..., None]).sum(1)); lit = .72 + .3 * np.clip(n @ nrm(-f + .8 * u - .5 * r), 0, 1) + .08 * (n @ u); im = np.full((H, W, 3), .85); im[m_] = np.clip(col * lit[:, None], 0, 1); return im
    G = Image.open(ROOT + '/assets/panther-graphic.png').crop((100, 1000, 3850, 2520)).resize((1100, 446)); g = np.full((446, 1100, 3), .85); ga = np.asarray(G) / 255.; g = g * (1 - ga[..., 3:]) + ga[..., :3] * ga[..., 3:]
    save = lambda ims, p_: Image.fromarray((np.clip(np.concatenate(ims, 0), 0, 1) * 255).astype(np.uint8)).save(p_)
    save([g, tv((-1, 0, 0), (0, .42, -.19), 2.42, 1100, 430), np.concatenate([tv((.8, .35, .75), (0, .42, 0), 2.0, 550, 400, persp=.25), tv((.35, .5, -1), (0, .45, -.1), 1.7, 550, 400, persp=.3)], 1), np.concatenate([tv((.001, 1, 0), (0, .4, -.18), 2.45, 550, 260, up=(1, 0, 0)), tv((.001, -1, 0), (0, .4, -.18), 2.45, 550, 260, up=(1, 0, 0))], 1)], '/tmp/pl_col.png')
    hc = (0, .72, .82); save([np.concatenate([tv((-1, 0, 0), hc, .40, 520, 460, persp=.5), tv((.65, .12, 1), hc, .38, 520, 460, persp=.5), tv((0, 0, 1), hc, .36, 520, 460, persp=.5)], 1), np.concatenate([tv((.4, 1, .6), hc, .40, 520, 460, persp=.5), tv((.5, .35, 1), (.11, .06, .37), .24, 520, 460, persp=.5), tv((.5, -1, .3), (.11, .03, .37), .24, 520, 460, persp=.5)], 1)], '/tmp/pl_colh.png')
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'export': stage_export()
if __name__ == '__main__' and (len(sys.argv) < 2 or sys.argv[1] == 'all'):
    for k in ('mesh', 'skin', 'uv', 'color', 'export'): print('==', k); subprocess.check_call([sys.executable, os.path.abspath(__file__), k])
