// Native helpers for tools/bake-panther.py: signed distance sculpting, isotropic remeshing on the field, rasteriser, AO rays.
// g++ -O3 -march=native -fopenmp -shared -fPIC -o /tmp/bakepanther.so tools/bake-panther.cpp
#include <vector>
#include <cmath>
#include <cstring>
#include <algorithm>
#include <cstdint>
#include <array>
using namespace std;
struct V { float x, y, z; };
static inline V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V operator*(V a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline float len(V a) { return sqrtf(dot(a, a)); }
static inline V norm(V a) { float l = len(a); return l > 1e-20f ? a * (1 / l) : V{0, 1, 0}; }

// ---------- field ----------
struct Grid { int nx, ny, nz; const float *X, *Y, *Z; };
static inline float cr(const float* s, int st, int n, float t) { // Catmull-Rom over n uniformly spaced stations with stride st
  float f = t * (n - 1); int i = (int)f; if (i > n - 2) i = n - 2; if (i < 0) i = 0; f -= i; float a = s[max(i - 1, 0) * st], b = s[i * st], c = s[(i + 1) * st], d = s[min(i + 2, n - 1) * st];
  return b + .5f * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a))); }
// type 0 ellipsoid: c3, R9 (rows = local axes), r3
// type 1 muscle tube: a3, R9 (row0=u,row1=axis,row2=w), L, n, capEnd, (ru,rw)*n
// type 2 z-loft: n, z0, z1, (ytop,ybot,w,yc,pow)*n uniformly spaced
// type 3 polyline tube: n, (x,y,z,r)*n
static float prim(int type, const float* q, V p) {
  if (type == 0) { V d = p - V{q[0], q[1], q[2]}; float a = (d.x * q[3] + d.y * q[4] + d.z * q[5]) / q[12], b = (d.x * q[6] + d.y * q[7] + d.z * q[8]) / q[13], c = (d.x * q[9] + d.y * q[10] + d.z * q[11]) / q[14];
    float k0 = sqrtf(a * a + b * b + c * c); a /= q[12]; b /= q[13]; c /= q[14]; float k1 = sqrtf(a * a + b * b + c * c); return k1 > 1e-9f ? k0 * (k0 - 1) / k1 : -min(q[12], min(q[13], q[14])); }
  if (type == 1) { V d = p - V{q[0], q[1], q[2]}; float u = d.x * q[3] + d.y * q[4] + d.z * q[5], v = d.x * q[6] + d.y * q[7] + d.z * q[8], w = d.x * q[9] + d.y * q[10] + d.z * q[11]; float L = q[12]; int n = (int)q[13]; float cap = q[14];
    float t = min(max(v / L, 0.f), 1.f); float ru = max(cr(q + 15, 2, n, t), 1e-3f), rw = max(cr(q + 16, 2, n, t), 1e-3f); float e = v - t * L, re = min(ru, rw) * cap;
    float a = u / ru, b = w / rw, c = e / re; float k0 = sqrtf(a * a + b * b + c * c); a /= ru; b /= rw; c /= re; float k1 = sqrtf(a * a + b * b + c * c); return k1 > 1e-9f ? k0 * (k0 - 1) / k1 : -min(ru, rw); }
  if (type == 2) { int n = (int)q[0]; float t = (p.z - q[1]) / (q[2] - q[1]); float tc = min(max(t, 0.f), 1.f); const float* s = q + 3; float yt = cr(s, 5, n, tc), yb = cr(s + 1, 5, n, tc), w = cr(s + 2, 5, n, tc), yc = cr(s + 3, 5, n, tc), pw = cr(s + 4, 5, n, tc);
    float hy = p.y > yc ? yt - yc : yc - yb; float sc = min(w, .5f * (yt - yb)) * .8f, e = (t - tc) * (q[2] - q[1]) / sc; float a = fabsf(p.x) / w, b = fabsf(p.y - yc) / hy; float k0 = powf(powf(a, pw) + powf(b, pw), 1 / pw); 
    // gradient length of the superellipse gauge
    float k = max(k0, 1e-4f); float ga = powf(a / k, pw - 1) / w, gb = powf(b / k, pw - 1) / hy; if (e != 0) { float k2 = sqrtf(k0 * k0 + e * e); float g0 = 1.f / max(sqrtf(ga * ga + gb * gb), 1.f / max(w, hy)), m = min(fabsf(e), 1.f); return (k2 - 1) * (g0 + (sc - g0) * m); } return (k0 - 1) / max(sqrtf(ga * ga + gb * gb), 1.f / max(w, hy)); }
  if (type == 3) { int n = (int)q[0]; const float* s = q + 1; float best = 1e9; for (int i = 0; i + 1 < n; i++, s += 4) { V a{s[0], s[1], s[2]}, b{s[4], s[5], s[6]}, ab = b - a; float t = min(max(dot(p - a, ab) / max(dot(ab, ab), 1e-12f), 0.f), 1.f); float d = len(p - a - ab * t) - (s[3] + (s[7] - s[3]) * t); best = min(best, d); } return best; }
  return 1e9;
}
extern "C" void sdf_prim(int nx, int ny, int nz, const float* X, const float* Y, const float* Z, float* F, float* D, uint8_t* T, int type, const float* q, int op, float k, int tag, float tagBias, const float* bb) {
  int i0 = lower_bound(X, X + nx, bb[0]) - X, i1 = upper_bound(X, X + nx, bb[3]) - X, j0 = lower_bound(Y, Y + ny, bb[1]) - Y, j1 = upper_bound(Y, Y + ny, bb[4]) - Y, k0 = lower_bound(Z, Z + nz, bb[2]) - Z, k1 = upper_bound(Z, Z + nz, bb[5]) - Z;
#pragma omp parallel for num_threads(3) schedule(dynamic, 2)
  for (int i = i0; i < i1; i++) for (int j = j0; j < j1; j++) { size_t o = ((size_t)i * ny + j) * nz; for (int l = k0; l < k1; l++) {
    float d = prim(type, q, {X[i], Y[j], Z[l]}); float& f = F[o + l];
    if (op == 0) { float h = k > 0 ? max(k - fabsf(f - d), 0.f) / k : 0; f = min(f, d) - h * h * k * .25f; if (tag >= 0 && d + tagBias < D[o + l]) { D[o + l] = d + tagBias; T[o + l] = tag; } }
    else if (op == 1) { float b = -d; float h = k > 0 ? max(k - fabsf(f - b), 0.f) / k : 0; f = max(f, b) + h * h * k * .25f; }
  } }
}
struct Field { Grid g; const float* F;
  static inline int loc(const float* A, int n, float v, float& f) { int i = upper_bound(A, A + n, v) - A - 1; if (i < 0) { i = 0; f = 0; return 0; } if (i > n - 2) { f = 1; return n - 2; } f = (v - A[i]) / (A[i + 1] - A[i]); return i; }
  float at(V p) const { p.x = fabsf(p.x); float a, b, c; int i = loc(g.X, g.nx, p.x, a), j = loc(g.Y, g.ny, p.y, b), k = loc(g.Z, g.nz, p.z, c); size_t s = g.nz, S = (size_t)g.ny * g.nz, o = i * S + j * s + k;
    auto L = [&](size_t q) { return F[q] + (F[q + 1] - F[q]) * c; }; float v0 = L(o) + (L(o + s) - L(o)) * b, v1 = L(o + S) + (L(o + S + s) - L(o + S)) * b; return v0 + (v1 - v0) * a; }
  V grad(V p, float h) const { return V{at({p.x + h, p.y, p.z}) - at({p.x - h, p.y, p.z}), at({p.x, p.y + h, p.z}) - at({p.x, p.y - h, p.z}), at({p.x, p.y, p.z + h}) - at({p.x, p.y, p.z - h})} * (.5f / h); }
};
extern "C" void sample(int nx, int ny, int nz, const float* X, const float* Y, const float* Z, const float* F, const float* P, int n, float h, float* val, float* gr) {
  Field f{{nx, ny, nz, X, Y, Z}, F}; for (int i = 0; i < n; i++) { V p{P[i * 3], P[i * 3 + 1], P[i * 3 + 2]}; val[i] = f.at(p); if (gr) { V g = f.grad(p, h); gr[i * 3] = g.x; gr[i * 3 + 1] = g.y; gr[i * 3 + 2] = g.z; } } }
// cosine-weighted AO by marching the field. dirs: nd local hemisphere directions (z up)
extern "C" void ao(int nx, int ny, int nz, const float* X, const float* Y, const float* Z, const float* F, const float* P, const float* N, int n, const float* dirs, int nd, float maxd, float* out) {
  Field f{{nx, ny, nz, X, Y, Z}, F};
#pragma omp parallel for num_threads(3) schedule(dynamic, 256)
  for (int i = 0; i < n; i++) { V p{P[i * 3], P[i * 3 + 1], P[i * 3 + 2]}, m = norm({N[i * 3], N[i * 3 + 1], N[i * 3 + 2]}); V t = norm(cross(fabsf(m.y) < .9f ? V{0, 1, 0} : V{1, 0, 0}, m)), b = cross(m, t); float s = 0;
    for (int k = 0; k < nd; k++) { V d = t * dirs[k * 3] + b * dirs[k * 3 + 1] + m * dirs[k * 3 + 2]; float x = .004f, o = 0; while (x < maxd) { float v = f.at(p + m * .002f + d * x); if (v < 0) { o = 1 - x / maxd; break; } x += max(v * .8f, .003f); } s += 1 - o; } out[i] = s / nd; }
}
// ---------- isotropic remesh ----------
struct Mesh { vector<V> p; vector<char> bnd, dead; vector<array<int, 3>> t; vector<vector<int>> vt;
  bool has(int f, int v) const { return t[f][0] == v || t[f][1] == v || t[f][2] == v; }
  int shared(int a, int b, int* o) const { int n = 0; for (int f : vt[a]) if (has(f, b)) { if (n < 4) o[n] = f; n++; } return n; }
  int opp(int f, int a, int b) const { for (int k = 0; k < 3; k++) if (t[f][k] != a && t[f][k] != b) return t[f][k]; return -1; }
  V fn(int f) const { return cross(p[t[f][1]] - p[t[f][0]], p[t[f][2]] - p[t[f][0]]); }
  void nb(int v, vector<int>& o) const { o.clear(); for (int f : vt[v]) for (int k = 0; k < 3; k++) if (t[f][k] != v && find(o.begin(), o.end(), t[f][k]) == o.end()) o.push_back(t[f][k]); }
  void rem(int v, int f) { auto& q = vt[v]; q.erase(find(q.begin(), q.end(), f)); }
};
static Mesh M;
static vector<pair<int, int>> edges() { vector<pair<int, int>> e; e.reserve(M.t.size() * 2); for (size_t f = 0; f < M.t.size(); f++) if (M.t[f][0] >= 0) for (int k = 0; k < 3; k++) { int a = M.t[f][k], b = M.t[f][(k + 1) % 3]; if (a < b) e.push_back({a, b}); else { int o[4]; if (M.shared(a, b, o) == 1) e.push_back({b, a}); } } return e; }
extern "C" int remesh(int nx, int ny, int nz, const float* X, const float* Y, const float* Z, const float* F, const float* S, const float* P, int nv, const int* I, int nt, int iters, float scale, int project) {
  Field f{{nx, ny, nz, X, Y, Z}, F}, sz{{nx, ny, nz, X, Y, Z}, S}; M = Mesh(); M.p.resize(nv); M.bnd.assign(nv, 0); M.dead.assign(nv, 0); M.vt.resize(nv); for (int i = 0; i < nv; i++) { M.p[i] = {P[i * 3], P[i * 3 + 1], P[i * 3 + 2]}; }
  M.t.resize(nt); for (int i = 0; i < nt; i++) { M.t[i] = {I[i * 3], I[i * 3 + 1], I[i * 3 + 2]}; for (int k = 0; k < 3; k++) M.vt[M.t[i][k]].push_back(i); }
  { auto E = edges(); int o[4]; for (auto& e : E) if (M.shared(e.first, e.second, o) == 1) M.bnd[e.first] = M.bnd[e.second] = 1; }
  auto SZ = [&](V a) { return max(sz.at(a) * scale, 1e-4f); }; vector<int> na, nbv;
  auto collapse = [&](int a, int b, float hi) -> bool { // merge a into b
    int o[4]; int n = M.shared(a, b, o); if (n < 1 || n > 2) return false; if (M.bnd[a] && !M.bnd[b]) return false; if (M.bnd[a] && M.bnd[b] && n != 1) return false;
    M.nb(a, na); M.nb(b, nbv); int com = 0; for (int x : na) if (find(nbv.begin(), nbv.end(), x) != nbv.end()) com++; if (com != n) return false; if ((int)(na.size() + nbv.size()) - 2 - n > 11) return false;
    V np = (M.bnd[a] == M.bnd[b]) ? (M.p[a] + M.p[b]) * .5f : M.p[b]; if (M.bnd[b]) np.x = 0;
    for (int x : na) if (x != b && len(M.p[x] - np) > hi) return false; for (int x : nbv) if (x != a && len(M.p[x] - np) > hi) return false;
    for (int w = 0; w < 2; w++) { int v = w ? b : a, u = w ? a : b; for (int q : M.vt[v]) if (!M.has(q, u)) { V n0 = norm(M.fn(q)); V c[3]; for (int k = 0; k < 3; k++) c[k] = M.t[q][k] == v ? np : M.p[M.t[q][k]]; V n1 = cross(c[1] - c[0], c[2] - c[0]); if (dot(n0, norm(n1)) < .5f || len(n1) < 1e-12f) return false; } }
    for (int j = 0; j < n; j++) { int q = o[j]; for (int k = 0; k < 3; k++) M.rem(M.t[q][k], q); M.t[q] = {-1, -1, -1}; }
    for (int q : M.vt[a]) { for (int k = 0; k < 3; k++) if (M.t[q][k] == a) M.t[q][k] = b; M.vt[b].push_back(q); } M.vt[a].clear(); M.dead[a] = 1; M.p[b] = np; return true; };
  for (int it = 0; it < iters; it++) {
    for (auto& e : edges()) { int a = e.first, b = e.second; if (M.dead[a] || M.dead[b]) continue; V m = (M.p[a] + M.p[b]) * .5f; if (len(M.p[a] - M.p[b]) < 1.33f * SZ(m)) continue; int o[4]; int n = M.shared(a, b, o); if (n < 1 || n > 2) continue; int id = M.p.size(); M.p.push_back(m); M.dead.push_back(0); M.bnd.push_back(n == 1); M.vt.push_back({});
      for (int j = 0; j < n; j++) { int q = o[j]; int c = M.opp(q, a, b); array<int, 3> t2 = M.t[q]; for (int k = 0; k < 3; k++) { if (M.t[q][k] == b) M.t[q][k] = id; if (t2[k] == a) t2[k] = id; } int q2 = M.t.size(); M.t.push_back(t2); M.rem(b, q); M.vt[b].push_back(q2); M.vt[c].push_back(q2); M.vt[id].push_back(q); M.vt[id].push_back(q2); } }
    for (int rep = 0; rep < (it < 3 ? 4 : 1); rep++) for (auto& e : edges()) { int a = e.first, b = e.second; if (M.dead[a] || M.dead[b]) continue; float L = SZ((M.p[a] + M.p[b]) * .5f); if (len(M.p[a] - M.p[b]) > .8f * L) continue; if (!collapse(a, b, 1.33f * L)) collapse(b, a, 1.33f * L); }
    for (auto& e : edges()) { int a = e.first, b = e.second; if (M.dead[a] || M.dead[b]) continue; int o[4]; if (M.shared(a, b, o) != 2) continue; int c = M.opp(o[0], a, b), d = M.opp(o[1], a, b); if (c == d) continue; int tmp[4]; if (M.shared(c, d, tmp) > 0) continue;
      auto dev = [&](int v, int dl) { return abs((int)M.vt[v].size() + dl - (M.bnd[v] ? 3 : 6)); }; int d0 = dev(a, 0) + dev(b, 0) + dev(c, 0) + dev(d, 0), d1 = dev(a, -1) + dev(b, -1) + dev(c, 1) + dev(d, 1); if (d1 >= d0) continue; V n0 = norm(M.fn(o[0])), n1 = norm(M.fn(o[1])); if (dot(n0, n1) < .7f) continue;
      // orient: o[0] contains a->b or b->a
      int f0 = o[0], f1 = o[1]; bool ab = false; for (int k = 0; k < 3; k++) if (M.t[f0][k] == a && M.t[f0][(k + 1) % 3] == b) ab = true; int A = ab ? a : b, B = ab ? b : a; // f0 = (A,B,c), f1 = (B,A,d) -> (c,d,B),(d,c,A)
      V m0 = cross(M.p[d] - M.p[c], M.p[B] - M.p[c]), m1 = cross(M.p[c] - M.p[d], M.p[A] - M.p[d]); V avg = norm(n0 + n1); if (dot(norm(m0), avg) < .6f || dot(norm(m1), avg) < .6f || len(m0) < 1e-10f || len(m1) < 1e-10f) continue;
      M.t[f0] = {c, d, B}; M.t[f1] = {d, c, A}; M.rem(A, f0); M.rem(B, f1); M.vt[c].push_back(f1); M.vt[d].push_back(f0); }
    int nv2 = M.p.size(); vector<V> np = M.p; vector<int> nn; for (int v = 0; v < nv2; v++) { if (M.dead[v] || M.vt[v].empty()) continue; V c{0, 0, 0}, N{0, 0, 0}; float W = 0; if (M.bnd[v]) { M.nb(v, nn); for (int x : nn) { int o[4]; if (M.bnd[x] && M.shared(v, x, o) == 1) { c = c + M.p[x]; W += 1; } } for (int q : M.vt[v]) N = N + M.fn(q); }
        else for (int q : M.vt[v]) { V fnv = M.fn(q); N = N + fnv; V g = (M.p[M.t[q][0]] + M.p[M.t[q][1]] + M.p[M.t[q][2]]) * (1 / 3.f); float l = SZ(g); float w = len(fnv) / (l * l); c = c + g * w; W += w; }
        if (W <= 0) continue; c = c * (1 / W); N = norm(N); if (M.bnd[v]) { N.x = 0; N = norm(N); } V d = c - M.p[v]; d = d - N * dot(d, N); V q = M.p[v] + d * .6f; if (M.bnd[v]) q.x = 0;
        if (project) for (int s = 0; s < 2; s++) { float val = f.at(q); V g = f.grad(q, .0008f); if (M.bnd[v]) g.x = 0; float gg = dot(g, g); if (gg < .05f) break; V st = g * (val / gg); float ls = len(st), mx = .4f * SZ(q); if (ls > mx) st = st * (mx / ls); q = q - st; } if (M.bnd[v]) q.x = 0; else if (q.x < 0) q.x = 0; np[v] = q; }
    M.p = np;
  }
  int c = 0; for (auto& t : M.t) if (t[0] >= 0) c++; return c;
}
extern "C" int mesh_nv() { return M.p.size(); }
extern "C" void mesh_get(float* P, int* I, uint8_t* B) { for (size_t i = 0; i < M.p.size(); i++) { P[i * 3] = M.p[i].x; P[i * 3 + 1] = M.p[i].y; P[i * 3 + 2] = M.p[i].z; B[i] = M.bnd[i]; } int c = 0; for (auto& t : M.t) if (t[0] >= 0) { I[c * 3] = t[0]; I[c * 3 + 1] = t[1]; I[c * 3 + 2] = t[2]; c++; } }
// ---------- rasteriser: screen verts (x,y,depth), writes tri id + barycentrics. smaller depth wins ----------
extern "C" void raster(const float* P, const int* I, int nt, int W, int H, float* zb, int* id, float* bary, int cull) {
  for (int t = 0; t < nt; t++) { const float *a = P + I[t * 3] * 3, *b = P + I[t * 3 + 1] * 3, *c = P + I[t * 3 + 2] * 3; double A = (double)(b[0] - a[0]) * (c[1] - a[1]) - (double)(b[1] - a[1]) * (c[0] - a[0]); if (fabs(A) < 1e-12) continue; if (cull && A * cull < 0) continue;
    int x0 = max(0, (int)floorf(min(a[0], min(b[0], c[0])) - .5f)), x1 = min(W - 1, (int)ceilf(max(a[0], max(b[0], c[0])))), y0 = max(0, (int)floorf(min(a[1], min(b[1], c[1])) - .5f)), y1 = min(H - 1, (int)ceilf(max(a[1], max(b[1], c[1]))));
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { double px = x + .5, py = y + .5; double w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / A, w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / A, w2 = 1 - w0 - w1; if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue; float z = w0 * a[2] + w1 * b[2] + w2 * c[2]; int o = y * W + x; if (z < zb[o]) { zb[o] = z; id[o] = t; bary[o * 3] = w0; bary[o * 3 + 1] = w1; bary[o * 3 + 2] = w2; } } }
}
