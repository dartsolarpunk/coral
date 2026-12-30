// Native half of tools/bake-trees.py: one signed distance field per tree, meshed on a sparse grid (naive surface nets), then
// simplified by edge collapse and sampled for normals, occlusion and "straightened limb" coordinates.
// g++ -O3 -march=native -fopenmp -shared -fPIC -o /tmp/baketrees.so tools/bake-trees.cpp
#include <array>
#include <vector>
#include <cmath>
#include <cstring>
#include <cstdint>
#include <algorithm>
#include <queue>
#include <unordered_map>
using namespace std;
struct V { float x, y, z; };
static inline V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V operator*(V a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline float len(V a) { return sqrtf(dot(a, a)); }
static inline V norm(V a) { float l = len(a); return l > 1e-20f ? a * (1 / l) : V{0, 1, 0}; }
static inline float clampf(float x, float a, float b) { return min(b, max(a, x)); }
static inline float sstep(float a, float b, float x) { float t = clampf((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

// ---- value noise
static inline float h3(int x, int y, int z) { uint32_t h = x * 374761393u + y * 668265263u + z * 2147483647u * 3u; h = (h ^ (h >> 13)) * 1274126177u; h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; return (h & 0xffffff) / 8388607.5f - 1; }
static float noise(float x, float y, float z) { int i = floorf(x), j = floorf(y), k = floorf(z); float a = x - i, b = y - j, c = z - k; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
  auto L = [](float p, float q, float t) { return p + (q - p) * t; }; return L(L(L(h3(i, j, k), h3(i + 1, j, k), a), L(h3(i, j + 1, k), h3(i + 1, j + 1, k), a), b), L(L(h3(i, j, k + 1), h3(i + 1, j, k + 1), a), L(h3(i, j + 1, k + 1), h3(i + 1, j + 1, k + 1), a), b), c); }

// ---- the tree: limbs made of tapered segments. Limbs are sorted parent first.
struct Seg { V a, b; float ra, rb, sa, sb; V ua, ub, wa, wb; int limb; };                       // u,w = parallel-transported cross-section frame at both ends
struct Limb { V fork; float k0, reach, flute, ridge, seed, margin, spacing; int parent; };     // k0 = blend radius at the fork, fading to a hair over `reach`
struct Blob { V c, r; float k; int op; };                                                      // op 0 = burl, 1 = hollow
static vector<Seg> S; static vector<Limb> Lm; static vector<Blob> Bl; static vector<vector<V>> planes; static int NL;
static float hx0, hz0, hstep; static int hn = 0; static vector<float> hm;                       // ground patch for occlusion
static float ground(float x, float z) { if (!hn) return 0; float u = clampf((x - hx0) / hstep, 0, hn - 1.001f), v = clampf((z - hz0) / hstep, 0, hn - 1.001f); int i = u, j = v; u -= i; v -= j; const float* h = &hm[j * hn + i]; return (h[0] * (1 - u) + h[1] * u) * (1 - v) + (h[hn] * (1 - u) + h[hn + 1] * u) * v; }

struct Hit { float d, s, ox, oy, r; };
static inline void segDist(const Seg& q, V p, Hit& h) { V ab = q.b - q.a; float t = clampf(dot(p - q.a, ab) / max(dot(ab, ab), 1e-12f), 0, 1); V o = p - q.a - ab * t; float r = q.ra + (q.rb - q.ra) * t, d = len(o) - r;
  if (d < h.d) { h.d = d; h.r = r; h.s = q.sa + (q.sb - q.sa) * t; V u = q.ua + (q.ub - q.ua) * t, w = q.wa + (q.wb - q.wa) * t; h.ox = dot(o, u); h.oy = dot(o, w); } }
/** Bark relief that belongs to the wood itself: slow flutes plus ridges that run along the grain. */
static float relief(const Limb& L, const Hit& h) { if (L.flute <= 0 && L.ridge <= 0) return 0; float l = sqrtf(h.ox * h.ox + h.oy * h.oy); if (l < 1e-5f) return 0; float cx = h.ox / l, cy = h.oy / l, o = 0;
  if (L.flute > 0) { float a = noise(cx * 1.7f + L.seed, cy * 1.7f, h.s * .33f), b = noise(cx * 3.1f + 9, cy * 3.1f + L.seed, h.s * .6f + 3); o += L.flute * min(h.r, .9f) * (a * .75f + b * .45f); }
  if (L.ridge > 0) { float f = max(1.2f, h.r / L.spacing), n = noise(cx * f + L.seed * 1.7f, cy * f, h.s * 1.1f / (L.spacing * 6)), m = noise(cx * f * 2.1f, cy * f * 2.1f + L.seed, h.s * 1.9f / (L.spacing * 6)); o += L.ridge * min(1.f, h.r / .22f) * ((1 - fabsf(n) * 2.4f) * .65f + m * .5f); }
  return o; }
static inline float smin(float a, float b, float k) { if (k <= 1e-5f) return min(a, b); float h = max(k - fabsf(a - b), 0.f) / k; return min(a, b) - h * h * k * .25f; }

/** Field at p from candidate segments (grouped by limb, ascending). */
static float field(V p, const int* c, int n, bool detail) { float F = 1e9f; int i = 0; while (i < n) { int l = S[c[i]].limb; Hit h{1e9f, 0, 0, 0, 0}; while (i < n && S[c[i]].limb == l) segDist(S[c[i++]], p, h); const Limb& L = Lm[l]; float d = h.d; if (detail && d < .35f) d -= relief(L, h);
    float k = .012f; if (L.parent >= 0) { float q = len(p - L.fork) / L.reach; k += L.k0 * (1 - sstep(.35f, 1.f, q)); } F = F > 1e8f ? d : smin(F, d, k); }
  for (auto& b : Bl) { V q = p - b.c; float m = min(b.r.x, min(b.r.y, b.r.z)); if (fabsf(q.x) > b.r.x + 1 || fabsf(q.y) > b.r.y + 1 || fabsf(q.z) > b.r.z + 1) continue; float d = (len({q.x / b.r.x, q.y / b.r.y, q.z / b.r.z}) - 1) * m; if (b.op == 0) F = smin(F, d, b.k); else F = -smin(-F, d, b.k); }
  for (auto& pl : planes) { V c0 = pl[0]; float d = -1e9f; for (size_t j = 1; j + 1 < pl.size(); j += 2) { float e = dot(p - c0, pl[j]) - pl[j + 1].x; d = d < -1e8f ? e : -smin(-d, -e, .05f); } if (detail) d += .028f * noise(p.x * 5, p.y * 5, p.z * 5) + .05f * noise(p.x * 1.9f + 7, p.y * 1.9f, p.z * 1.9f); F = min(F, d); }
  return F; }

// ---- sparse bricks
static const int B = 8; static float vx; static V org; static int gx, gy, gz; static vector<int> head; static vector<vector<int>> cand; static vector<vector<float>> val;
static inline int bid(int i, int j, int k) { return (i < 0 || j < 0 || k < 0 || i >= gx || j >= gy || k >= gz) ? -1 : head[(size_t)(i * gy + j) * gz + k]; }
static inline const vector<int>* candAt(V p) { V q = (p - org) * (1 / (vx * B)); int b = bid(floorf(q.x), floorf(q.y), floorf(q.z)); return b < 0 ? nullptr : &cand[b]; }
static float F(V p, bool detail = true) { auto* c = candAt(p); return c ? field(p, c->data(), c->size(), detail) : .3f; }
static V grad(V p, float h, bool detail = true) { return norm(V{F({p.x + h, p.y, p.z}, detail) - F({p.x - h, p.y, p.z}, detail), F({p.x, p.y + h, p.z}, detail) - F({p.x, p.y - h, p.z}, detail), F({p.x, p.y, p.z + h}, detail) - F({p.x, p.y, p.z - h}, detail)}); }

extern "C" {
/** segs: 23 floats each (a3 ra b3 rb sa sb ua3 ub3 wa3 wb3 limb), limbs: 11 floats (fork3 k0 reach flute ridge seed margin spacing parent) */
void set_tree(int ns, const float* s, int nl, const float* l, int nb, const float* b, int nr, const int* rc, const float* rp) {
  S.clear(); Lm.clear(); Bl.clear(); planes.clear(); hn = 0; for (int i = 0; i < ns; i++, s += 23) S.push_back({{s[0], s[1], s[2]}, {s[4], s[5], s[6]}, s[3], s[7], s[8], s[9], {s[10], s[11], s[12]}, {s[13], s[14], s[15]}, {s[16], s[17], s[18]}, {s[19], s[20], s[21]}, (int)s[22]});
  for (int i = 0; i < nl; i++, l += 11) Lm.push_back({{l[0], l[1], l[2]}, l[3], l[4], l[5], l[6], l[7], l[8], l[9], (int)l[10]}); for (int i = 0; i < nb; i++, b += 8) Bl.push_back({{b[0], b[1], b[2]}, {b[3], b[4], b[5]}, b[6], (int)b[7]});
  for (int i = 0; i < nr; i++) { vector<V> p; for (int j = 0; j < rc[i]; j++, rp += 3) p.push_back({rp[0], rp[1], rp[2]}); planes.push_back(p); } }
void set_ground(int n, float x0, float z0, float st, const float* h) { hn = n; hx0 = x0; hz0 = z0; hstep = st; hm.assign(h, h + n * n); }

static vector<V> P; static vector<int> T;
int build(float voxel, const float* bb, int* counts) {
  vx = voxel; org = {bb[0], bb[1], bb[2]}; float bs = vx * B; gx = ceilf((bb[3] - bb[0]) / bs); gy = ceilf((bb[4] - bb[1]) / bs); gz = ceilf((bb[5] - bb[2]) / bs); head.assign((size_t)gx * gy * gz, -1); cand.clear(); float hd = bs * .87f;
  auto add = [&](V lo, V hi, float m, auto test, int id) { int i0 = max(0, (int)floorf((lo.x - m - org.x) / bs)), i1 = min(gx - 1, (int)floorf((hi.x + m - org.x) / bs)), j0 = max(0, (int)floorf((lo.y - m - org.y) / bs)), j1 = min(gy - 1, (int)floorf((hi.y + m - org.y) / bs)), k0 = max(0, (int)floorf((lo.z - m - org.z) / bs)), k1 = min(gz - 1, (int)floorf((hi.z + m - org.z) / bs));
    for (int i = i0; i <= i1; i++) for (int j = j0; j <= j1; j++) for (int k = k0; k <= k1; k++) { V c = org + V{(i + .5f) * bs, (j + .5f) * bs, (k + .5f) * bs}; if (!test(c)) continue; int& h = head[(size_t)(i * gy + j) * gz + k]; if (h < 0) { h = cand.size(); cand.push_back({}); } if (id >= 0) cand[h].push_back(id); } };
  for (int s = 0; s < (int)S.size(); s++) { const Seg& q = S[s]; float m = max(q.ra, q.rb) + Lm[q.limb].margin + .06f + 2 * vx; V lo{min(q.a.x, q.b.x), min(q.a.y, q.b.y), min(q.a.z, q.b.z)}, hi{max(q.a.x, q.b.x), max(q.a.y, q.b.y), max(q.a.z, q.b.z)}; add(lo, hi, m + hd, [&](V c) { V ab = q.b - q.a; float t = clampf(dot(c - q.a, ab) / max(dot(ab, ab), 1e-12f), 0, 1); return len(c - q.a - ab * t) < m + hd; }, s); }
  for (auto& b : Bl) add(b.c - b.r, b.c + b.r, b.k + 2 * vx, [](V) { return true; }, -1); for (auto& pl : planes) add(pl[0], pl[0], 1.6f, [](V) { return true; }, -1);
  int nb = cand.size(); vector<array<int, 3>> pos(nb); for (int i = 0; i < gx; i++) for (int j = 0; j < gy; j++) for (int k = 0; k < gz; k++) { int h = bid(i, j, k); if (h >= 0) pos[h] = {i, j, k}; }
  val.assign(nb, {});
#pragma omp parallel for num_threads(3) schedule(dynamic, 16)
  for (int b = 0; b < nb; b++) { auto& v = val[b]; v.resize(B * B * B); V o = org + V{pos[b][0] * bs, pos[b][1] * bs, pos[b][2] * bs}; float c = field(o + V{bs / 2, bs / 2, bs / 2}, cand[b].data(), cand[b].size(), true); if (planes.empty() && fabsf(c) > hd * 1.6f + .12f) { fill(v.begin(), v.end(), c); continue; } for (int i = 0; i < B; i++) for (int j = 0; j < B; j++) for (int k = 0; k < B; k++) v[(i * B + j) * B + k] = field(o + V{i * vx, j * vx, k * vx}, cand[b].data(), cand[b].size(), true); }
  auto at = [&](int i, int j, int k) -> float { int b = bid(i >> 3, j >> 3, k >> 3); return b < 0 || i < 0 || j < 0 || k < 0 ? 1.f : val[b][((i & 7) * B + (j & 7)) * B + (k & 7)]; };
  P.clear(); T.clear(); vector<vector<int>> vid(nb, vector<int>()); vector<char> used(nb, 0);
  for (int b = 0; b < nb; b++) { int bi = pos[b][0] * 8, bj = pos[b][1] * 8, bk = pos[b][2] * 8; for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++) for (int k = 0; k < 8; k++) { float f[8]; int m = 0; for (int c = 0; c < 8; c++) { f[c] = at(bi + i + (c & 1), bj + j + (c >> 1 & 1), bk + k + (c >> 2)); if (f[c] < 0) m |= 1 << c; } if (m == 0 || m == 255) continue; V s{0, 0, 0}; int n = 0;
      static const int E[12][2] = {{0, 1}, {2, 3}, {4, 5}, {6, 7}, {0, 2}, {1, 3}, {4, 6}, {5, 7}, {0, 4}, {1, 5}, {2, 6}, {3, 7}}; for (auto& e : E) { bool a = f[e[0]] < 0, c = f[e[1]] < 0; if (a == c) continue; float t = f[e[0]] / (f[e[0]] - f[e[1]]); auto C = [&](int q) { return V{(float)(q & 1), (float)(q >> 1 & 1), (float)(q >> 2)}; }; s = s + C(e[0]) + (C(e[1]) - C(e[0])) * t; n++; }
      if (vid[b].empty()) vid[b].assign(512, -1); vid[b][(i * 8 + j) * 8 + k] = P.size(); s = s * (1.f / n); P.push_back(org + V{(bi + i + s.x) * vx, (bj + j + s.y) * vx, (bk + k + s.z) * vx}); } }
  auto vi = [&](int i, int j, int k) -> int { int b = bid(i >> 3, j >> 3, k >> 3); return b < 0 || vid[b].empty() ? -1 : vid[b][((i & 7) * 8 + (j & 7)) * 8 + (k & 7)]; }; int lost = 0;
  auto quad = [&](int a, int b, int c, int d, bool flip) { if (a < 0 || b < 0 || c < 0 || d < 0) { lost++; return; } if (flip) swap(b, d); if (len(P[a] - P[c]) < len(P[b] - P[d])) { int q[] = {a, b, c, a, c, d}; T.insert(T.end(), q, q + 6); } else { int q[] = {a, b, d, b, c, d}; T.insert(T.end(), q, q + 6); } };
  for (int b = 0; b < nb; b++) { int bi = pos[b][0] * 8, bj = pos[b][1] * 8, bk = pos[b][2] * 8; for (int i0 = 0; i0 < 8; i0++) for (int j0 = 0; j0 < 8; j0++) for (int k0 = 0; k0 < 8; k0++) { int i = bi + i0, j = bj + j0, k = bk + k0; bool s = at(i, j, k) < 0; 
      if (s != (at(i + 1, j, k) < 0)) quad(vi(i, j - 1, k - 1), vi(i, j, k - 1), vi(i, j, k), vi(i, j - 1, k), !s); if (s != (at(i, j + 1, k) < 0)) quad(vi(i - 1, j, k - 1), vi(i - 1, j, k), vi(i, j, k), vi(i, j, k - 1), !s); if (s != (at(i, j, k + 1) < 0)) quad(vi(i - 1, j - 1, k), vi(i, j - 1, k), vi(i, j, k), vi(i - 1, j, k), !s); } }
#pragma omp parallel for num_threads(3) schedule(dynamic, 512)
  for (int i = 0; i < (int)P.size(); i++) for (int it = 0; it < 2; it++) { float d = F(P[i]); if (fabsf(d) > vx) break; V g = grad(P[i], vx * .5f); P[i] = P[i] - g * (d * .8f); }
  val.clear(); val.shrink_to_fit(); counts[0] = P.size(); counts[1] = T.size() / 3; counts[2] = lost; counts[3] = nb; return 0;
}
void get_mesh(float* p, int* t) { memcpy(p, P.data(), P.size() * 12); memcpy(t, T.data(), T.size() * 4); }

// ---- quadric edge collapse with link-condition and flip checks. w = importance per vertex
int simplify(int nv, float* p, int nt, int* t, const float* w, int target, float maxErr) {
  struct Q { double a[10]; }; vector<Q> q(nv); memset(q.data(), 0, sizeof(Q) * nv); vector<V> v(nv); memcpy(v.data(), p, nv * 12); vector<float> W(w, w + nv); vector<vector<int>> vf(nv); vector<char> dead(nt, 0); vector<int> stamp(nv, 0);
  auto plane = [&](Q& Z, V n, double d, double k) { double a[4] = {n.x, n.y, n.z, d}; int o = 0; for (int i = 0; i < 4; i++) for (int j = i; j < 4; j++) Z.a[o++] += a[i] * a[j] * k; };
  auto err = [&](const Q& Z, V x) { double X[4] = {x.x, x.y, x.z, 1}; double r = 0; int o = 0; for (int i = 0; i < 4; i++) for (int j = i; j < 4; j++) r += Z.a[o++] * X[i] * X[j] * (i == j ? 1 : 2); return max(r, 0.); };
  for (int f = 0; f < nt; f++) { int* a = t + f * 3; V n = cross(v[a[1]] - v[a[0]], v[a[2]] - v[a[0]]); float A = len(n); n = norm(n); for (int c = 0; c < 3; c++) { vf[a[c]].push_back(f); plane(q[a[c]], n, -dot(n, v[a[0]]), A * W[a[c]]); } }
  struct E { double c; int a, b, sa, sb; V x; bool operator<(const E& o) const { return c > o.c; } }; priority_queue<E> h;
  auto push = [&](int a, int b) { Q z = q[a]; for (int i = 0; i < 10; i++) z.a[i] += q[b].a[i]; const double* m = z.a; double e = 1e-7 + 1e-5 * (m[0] + m[4] + m[7]); V mid = (v[a] + v[b]) * .5f; // solve the 3x3, regularised toward the edge middle
    double A = m[0] + e, Bb = m[1], C = m[2], D = m[4] + e, Ee = m[5], Ff = m[7] + e, r0 = -m[3] + e * mid.x, r1 = -m[6] + e * mid.y, r2 = -m[8] + e * mid.z, det = A * (D * Ff - Ee * Ee) - Bb * (Bb * Ff - Ee * C) + C * (Bb * Ee - D * C); V x = mid; if (fabs(det) > 1e-30) { x = {(float)((r0 * (D * Ff - Ee * Ee) - Bb * (r1 * Ff - Ee * r2) + C * (r1 * Ee - D * r2)) / det), (float)((A * (r1 * Ff - Ee * r2) - r0 * (Bb * Ff - Ee * C) + C * (Bb * r2 - r1 * C)) / det), (float)((A * (D * r2 - r1 * Ee) - Bb * (Bb * r2 - r1 * C) + r0 * (Bb * Ee - D * C)) / det)}; if (!(len(x - mid) < 1.0f * len(v[a] - v[b]) + 1e-5f)) x = mid; }
    float L = len(v[a] - v[b]); double c = err(z, x) + 1e-9 * L * L; for (V y : {mid, v[a], v[b]}) { double k = err(z, y) + 1e-9 * L * L; if (k < c * .999) { c = k; x = y; } } h.push({c, a, b, stamp[a], stamp[b], x}); };
  for (int f = 0; f < nt; f++) for (int c = 0; c < 3; c++) { int a = t[f * 3 + c], b = t[f * 3 + (c + 1) % 3]; if (a < b) push(a, b); } int live = nt; vector<int> na, nb;
  auto ring = [&](int a, vector<int>& o) { o.clear(); for (int f : vf[a]) if (!dead[f]) for (int c = 0; c < 3; c++) if (t[f * 3 + c] != a) o.push_back(t[f * 3 + c]); sort(o.begin(), o.end()); o.erase(unique(o.begin(), o.end()), o.end()); };
  while (live > target && !h.empty()) { E e = h.top(); h.pop(); if (stamp[e.a] != e.sa || stamp[e.b] != e.sb || e.sa < 0 || e.sb < 0) continue; if (e.c > maxErr) break; int a = e.a, b = e.b; ring(a, na); ring(b, nb); vector<int> co; set_intersection(na.begin(), na.end(), nb.begin(), nb.end(), back_inserter(co)); int sh = 0; for (int f : vf[a]) if (!dead[f]) { int* x = t + f * 3; if (x[0] == b || x[1] == b || x[2] == b) sh++; } if ((int)co.size() != sh || sh != 2) continue; if (na.size() + nb.size() > 34) continue;
    bool bad = false; for (int s = 0; s < 2 && !bad; s++) for (int f : vf[s ? b : a]) { if (dead[f]) continue; int* x = t + f * 3; int o = s ? a : b, me = s ? b : a; if (x[0] == o || x[1] == o || x[2] == o) continue; V y[3], z[3]; for (int c = 0; c < 3; c++) { y[c] = v[x[c]]; z[c] = x[c] == me ? e.x : y[c]; } V n0 = cross(y[1] - y[0], y[2] - y[0]), n1 = cross(z[1] - z[0], z[2] - z[0]); float l1 = len(n1); if (dot(n0, n1) < .25f * len(n0) * l1 || l1 < 1e-9f) { bad = true; break; } float m = max(len(z[1] - z[0]), max(len(z[2] - z[1]), len(z[0] - z[2]))); if (l1 < .035f * m * m) { float m0 = max(len(y[1] - y[0]), max(len(y[2] - y[1]), len(y[0] - y[2]))); if (l1 / (m * m) < len(n0) / (m0 * m0)) { bad = true; break; } } }
    if (bad) continue; v[a] = e.x; W[a] = max(W[a], W[b]); for (int i = 0; i < 10; i++) q[a].a[i] += q[b].a[i]; for (int f : vf[b]) { if (dead[f]) continue; int* x = t + f * 3; if (x[0] == a || x[1] == a || x[2] == a) { dead[f] = 1; live--; continue; } for (int c = 0; c < 3; c++) if (x[c] == b) x[c] = a; vf[a].push_back(f); } vf[a].erase(remove_if(vf[a].begin(), vf[a].end(), [&](int f) { return dead[f]; }), vf[a].end()); vf[b].clear(); stamp[b] = -1; stamp[a]++; ring(a, na); for (int o : na) push(min(a, o), max(a, o)); }
  int o = 0; for (int f = 0; f < nt; f++) if (!dead[f]) { memmove(t + o * 3, t + f * 3, 12); o++; } memcpy(p, v.data(), nv * 12); return o;
}

/** Pull simplified vertices back onto the field's surface; a vertex whose triangles would fold over stays where it was. Returns the mean distance before. */
float snap(int n, float* p, int nt, const int* t, float h) { vector<V> a(n), b(n); memcpy(a.data(), p, n * 12); double m = 0;
#pragma omp parallel for num_threads(3) reduction(+ : m)
  for (int i = 0; i < n; i++) { V x = a[i]; float d0 = F(x); m += fabsf(d0); for (int k = 0; k < 4; k++) { float d = F(x); if (fabsf(d) > .28f) break; x = x - grad(x, h) * (d * .85f); } b[i] = fabsf(F(x)) < fabsf(d0) && len(x - a[i]) < .3f ? x : a[i]; }
  for (int it = 0; it < 6; it++) { int bad = 0; for (int f = 0; f < nt; f++) { const int* q = t + f * 3; V n0 = cross(a[q[1]] - a[q[0]], a[q[2]] - a[q[0]]), n1 = cross(b[q[1]] - b[q[0]], b[q[2]] - b[q[0]]); if (dot(n0, n1) < .15f * len(n0) * len(n1)) for (int c = 0; c < 3; c++) { V& y = b[q[c]]; if (len(y - a[q[c]]) > 1e-6f) { y = it < 4 ? (y + a[q[c]]) * .5f : a[q[c]]; bad++; } } } if (!bad) break; }
  memcpy(p, b.data(), n * 12); return m / n; }
/** Per point: normal, occlusion, and for the two nearest limbs {id, distance, s, ox, oy, r}. */
void attribs(int n, const float* p, float gh, int nd, const float* dirs, float* nor, float* ao, float* hits, float* fval) {
#pragma omp parallel for num_threads(3) schedule(dynamic, 64)
  for (int i = 0; i < n; i++) { V x{p[i * 3], p[i * 3 + 1], p[i * 3 + 2]}; V g = grad(x, gh); nor[i * 3] = g.x; nor[i * 3 + 1] = g.y; nor[i * 3 + 2] = g.z; fval[i] = F(x); float* o = hits + i * 12; for (int k = 0; k < 2; k++) { o[k * 6] = -1; o[k * 6 + 1] = 1e9f; o[k * 6 + 2] = o[k * 6 + 3] = o[k * 6 + 4] = o[k * 6 + 5] = 0; }
    if (auto* c = candAt(x)) { size_t j = 0; while (j < c->size()) { int l = S[(*c)[j]].limb; Hit h{1e9f, 0, 0, 0, 0}; while (j < c->size() && S[(*c)[j]].limb == l) segDist(S[(*c)[j++]], x, h); float rec[6] = {(float)l, h.d, h.s, h.ox, h.oy, h.r}; if (h.d < o[1]) { memcpy(o + 6, o, 24); memcpy(o, rec, 24); } else if (h.d < o[7]) memcpy(o + 6, rec, 24); } }
    if (nd) { V t = norm(fabsf(g.y) < .9f ? cross(g, V{0, 1, 0}) : cross(g, V{1, 0, 0})), b = cross(g, t); float s = 0; for (int d = 0; d < nd; d++) { const float* e = dirs + d * 3; V r = t * e[0] + b * e[1] + g * e[2]; float u = .03f, m = 1; V y = x + g * .015f; for (int k = 0; k < 14 && u < 1.6f; k++) { V q = y + r * u; float dd = min(F(q, false), (q.y - ground(q.x, q.z)) * .9f + .04f); m = min(m, max(0.f, dd / (u * .5f) + sstep(.5f, 1.6f, u))); if (m < .01f) break; u += clampf(dd, .04f, .3f); } s += min(m, 1.f); } ao[i] = s / nd; } }
}
void eval(int n, const float* p, float* out, int detail) { for (int i = 0; i < n; i++) out[i] = F({p[i * 3], p[i * 3 + 1], p[i * 3 + 2]}, detail); }
}
