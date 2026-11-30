// The Neural view's figure: a glass brain with its stem and cerebellum, the spinal cord and thirty nerves, all
// generated here from a seed from general anatomy. No meshes, textures, fonts or images are loaded. Ported from the
// design mock-up (docs/design/glass-neural/v3/src/neural3d.js on v1/design-glass-neural); the change for the app is
// that what is lit is no longer baked in: every tube vertex knows its nerve, tract or the cord, so scene.ts can light
// any set of them, and each nerve's entry points are slots the record fills.

import { BufferAttribute, BufferGeometry, CatmullRomCurve3, IcosahedronGeometry, Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LEVELS, nerveIndex } from './model.ts';

// ---------------------------------------------------------------------------------------------------------------
// Small maths: a seeded random, seeded 3D simplex noise, smooth min and max.

export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Noise = (x: number, y: number, z: number) => number;

function makeNoise(random: () => number): Noise {
  const g = [1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1];
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const t = p[i]!;
    p[i] = p[j]!;
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  const pm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255]!;
    pm[i] = (perm[i]! % 12) * 3;
  }
  const F3 = 1 / 3;
  const G3 = 1 / 6;
  const corner = (gi: number, x: number, y: number, z: number) => {
    let t = 0.6 - x * x - y * y - z * z;
    if (t < 0) return 0;
    t *= t;
    return t * t * (g[gi]! * x + g[gi + 1]! * y + g[gi + 2]! * z);
  };
  return (x, y, z) => {
    const s = (x + y + z) * F3;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const k = Math.floor(z + s);
    const t = (i + j + k) * G3;
    const x0 = x - i + t;
    const y0 = y - j + t;
    const z0 = z - k + t;
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) [i1, j1, k1, i2, j2, k2] = [1, 0, 0, 1, 1, 0];
      else if (x0 >= z0) [i1, j1, k1, i2, j2, k2] = [1, 0, 0, 1, 0, 1];
      else [i1, j1, k1, i2, j2, k2] = [0, 0, 1, 1, 0, 1];
    } else if (y0 < z0) [i1, j1, k1, i2, j2, k2] = [0, 0, 1, 0, 1, 1];
    else if (x0 < z0) [i1, j1, k1, i2, j2, k2] = [0, 1, 0, 0, 1, 1];
    else [i1, j1, k1, i2, j2, k2] = [0, 1, 0, 1, 1, 0];
    const ii = i & 255;
    const jj = j & 255;
    const kk = k & 255;
    const P = (n: number) => perm[n]!;
    return (
      32 *
      (corner(pm[ii + P(jj + P(kk))]!, x0, y0, z0) +
        corner(pm[ii + i1 + P(jj + j1 + P(kk + k1))]!, x0 - i1 + G3, y0 - j1 + G3, z0 - k1 + G3) +
        corner(pm[ii + i2 + P(jj + j2 + P(kk + k2))]!, x0 - i2 + 2 * G3, y0 - j2 + 2 * G3, z0 - k2 + 2 * G3) +
        corner(pm[ii + 1 + P(jj + 1 + P(kk + 1))]!, x0 - 1 + 3 * G3, y0 - 1 + 3 * G3, z0 - 1 + 3 * G3))
    );
  };
}

const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
export const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

// Gradient noise with an integer hash, written twice, in TS and in GLSL, so they agree: the CPU cuts the folds into
// the mesh, the fragment shader draws the same folds' sulci as lines exactly one pixel wide at any zoom.
function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f)) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}
function grad(h: number, x: number, y: number, z: number): number {
  const k = h & 15;
  const u = k < 8 ? x : y;
  const v = k < 4 ? y : k === 12 || k === 14 ? x : z;
  return ((k & 1) === 0 ? u : -u) + ((k & 2) === 0 ? v : -v);
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function gnoise(x: number, y: number, z: number): number {
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const Z = Math.floor(z);
  const fx = x - X;
  const fy = y - Y;
  const fz = z - Z;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);
  const g = (i: number, j: number, k: number) => grad(hash3(X + i, Y + j, Z + k), fx - i, fy - j, fz - k);
  return lerp(lerp(lerp(g(0, 0, 0), g(1, 0, 0), u), lerp(g(0, 1, 0), g(1, 1, 0), u), v), lerp(lerp(g(0, 0, 1), g(1, 0, 1), u), lerp(g(0, 1, 1), g(1, 1, 1), u), v), w);
}
export const GNOISE_GLSL = /* glsl */ `
  uint hash3(ivec3 q) {
    uvec3 p = uvec3(q);
    uint h = (p.x * 0x8da6b343u) ^ (p.y * 0xd8163841u) ^ (p.z * 0xcb1ab31fu);
    h ^= h >> 15u; h *= 0x2c1b3c6du; h ^= h >> 12u; h *= 0x297a2d39u; h ^= h >> 15u;
    return h;
  }
  float grad(uint h, vec3 p) {
    uint k = h & 15u;
    float u = k < 8u ? p.x : p.y;
    float v = k < 4u ? p.y : ((k == 12u || k == 14u) ? p.x : p.z);
    return ((k & 1u) == 0u ? u : -u) + ((k & 2u) == 0u ? v : -v);
  }
  float gnoise(vec3 p) {
    vec3 i = floor(p), f = p - i; ivec3 c = ivec3(i);
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = grad(hash3(c), f), b = grad(hash3(c + ivec3(1, 0, 0)), f - vec3(1, 0, 0));
    float d = grad(hash3(c + ivec3(0, 1, 0)), f - vec3(0, 1, 0)), e = grad(hash3(c + ivec3(1, 1, 0)), f - vec3(1, 1, 0));
    float g = grad(hash3(c + ivec3(0, 0, 1)), f - vec3(0, 0, 1)), h = grad(hash3(c + ivec3(1, 0, 1)), f - vec3(1, 0, 1));
    float k = grad(hash3(c + ivec3(0, 1, 1)), f - vec3(0, 1, 1)), l = grad(hash3(c + ivec3(1, 1, 1)), f - vec3(1, 1, 1));
    return mix(mix(mix(a, b, u.x), mix(d, e, u.x), u.y), mix(mix(g, h, u.x), mix(k, l, u.x), u.y), u.z);
  }`;

// ---------------------------------------------------------------------------------------------------------------
// The brain. Units: the cerebrum is about 2 long; +z is the front, +y is up, +x is the brain's left. The major sulci
// are curves in (z, y) on the outer surface; the same formulas cut the grooves here and draw them in the glass shader.

const sp = (x: number) => 0.5 * (x + Math.sqrt(x * x + 0.0016));
const ysyl = (z: number) => -0.18 + (0.45 - z) * 0.325 + 0.575 * sp(-0.35 - z); // the lateral (Sylvian) fissure
const zcen = (y: number, s: number) => -0.05 + (0.7 - y) * 0.3 + 0.02 * Math.sin(y * 13 + 0.7 * s); // the central sulcus
const zpo = (y: number) => -0.64 + (0.6 - y) * 0.12; // the parieto-occipital sulcus

export const MAJORS_GLSL = /* glsl */ `
  float sp(float x) { return 0.5 * (x + sqrt(x * x + 0.0016)); }
  float ysyl(float z) { return -0.18 + (0.45 - z) * 0.325 + 0.575 * sp(-0.35 - z); }
  float zcen(float y, float s) { return -0.05 + (0.70 - y) * 0.30 + 0.02 * sin(y * 13.0 + 0.7 * s); }
  float zpo(float y) { return -0.64 + (0.6 - y) * 0.12; }
  float lineAA(float f, float w) { return 1.0 - smoothstep(w, w + 1.0, abs(f) / max(fwidth(f), 1e-6)); }
  float majors(vec3 p, float nxs, float w) {
    float s = p.x >= 0.0 ? 1.0 : -1.0;
    float lat = smoothstep(0.0, 0.35, nxs);
    float ys = ysyl(p.z), zc = zcen(p.y, s);
    float L = lineAA(p.y - ys, w * 1.25) * smoothstep(-0.56, -0.48, p.z) * (1.0 - smoothstep(0.42, 0.5, p.z)) * lat;
    L = max(L, lineAA(p.z - zc, w) * smoothstep(ys + 0.03, ys + 0.09, p.y) * smoothstep(-0.4, 0.1, nxs));
    L = max(L, 0.6 * lineAA(p.z - zc - 0.13, w * 0.8) * smoothstep(ys + 0.10, ys + 0.16, p.y) * lat * smoothstep(-0.2, 0.2, sin(p.y * 7.0 + 2.0)));
    L = max(L, 0.6 * lineAA(p.z - zc + 0.12, w * 0.8) * smoothstep(ys + 0.06, ys + 0.12, p.y) * lat * smoothstep(-0.2, 0.2, sin(p.y * 6.0 + 4.1)));
    L = max(L, 0.75 * lineAA(p.y - ys + 0.14, w * 0.9) * smoothstep(-0.58, -0.5, p.z) * (1.0 - smoothstep(0.32, 0.4, p.z)) * lat);
    L = max(L, lineAA(p.z - zpo(p.y), w) * smoothstep(0.2, 0.32, p.y) * mix(1.0, smoothstep(0.42, 0.58, p.y), lat));
    return L;
  }`;

function majorGroove(x: number, y: number, z: number, nxs: number): [number, number] {
  const s = x >= 0 ? 1 : -1;
  const lat = ss(0, 0.35, nxs);
  const ys = ysyl(z);
  const zc = zcen(y, s);
  let g = 0;
  let near = 9;
  const take = (d: number, e: number, depth: number, width: number) => {
    if (e <= 0.001) return;
    g = Math.max(g, depth * e * Math.exp(-(d * d) / (width * width)));
    near = Math.min(near, d + (1 - e) * 0.2);
  };
  take(Math.abs(y - ys), ss(-0.56, -0.48, z) * (1 - ss(0.42, 0.5, z)) * lat, 0.05, 0.04);
  take(Math.abs(z - zc), ss(ys + 0.03, ys + 0.09, y) * ss(-0.4, 0.1, nxs), 0.032, 0.026);
  take(Math.abs(z - zc - 0.13), ss(ys + 0.1, ys + 0.16, y) * lat * ss(-0.2, 0.2, Math.sin(y * 7 + 2)), 0.02, 0.02);
  take(Math.abs(z - zc + 0.12), ss(ys + 0.06, ys + 0.12, y) * lat * ss(-0.2, 0.2, Math.sin(y * 6 + 4.1)), 0.02, 0.02);
  take(Math.abs(y - ys + 0.14), ss(-0.58, -0.5, z) * (1 - ss(0.32, 0.4, z)) * lat, 0.022, 0.022);
  take(Math.abs(z - zpo(y)), ss(0.2, 0.32, y) * (1 + (ss(0.42, 0.58, y) - 1) * lat), 0.03, 0.026);
  return [g, near];
}

// Lobe weights: frontal, parietal, temporal, occipital. Boundaries follow the major sulci.
function lobeWeights(x: number, y: number, z: number): number[] {
  const s = x >= 0 ? 1 : -1;
  const ys = ysyl(z);
  const zc = zcen(y, s);
  const zp = zpo(y);
  const occ = 1 - ss(zp - 0.04, zp + 0.04, z);
  const tem = (1 - occ) * (1 - ss(ys - 0.03, ys + 0.03, y)) * (1 - ss(0.44, 0.52, z));
  const fro = (1 - occ) * (1 - tem) * ss(-0.03, 0.03, z - zc);
  return [fro, Math.max(0, 1 - occ - tem - fro), tem, occ];
}

function shapeHemisphere(px: number, py: number, pz: number, s: number): [number, number, number] {
  const q = px * s;
  let X = s * (0.27 + (q > 0 ? 0.6 : 0.5) * q);
  let Y = 0.05 + 0.62 * py;
  const Z = -0.02 + 1.04 * pz;
  const front = ss(0.2, 1.05, Z);
  const back = ss(0.4, 1.05, -Z);
  X *= 1 - 0.17 * front - 0.1 * back;
  if (Y > 0.05) Y = 0.05 + (Y - 0.05) * (1 - 0.2 * front - 0.06 * back);
  Y -= 0.07 * back;
  const L = ss(0.18, 0.5, Math.abs(X));
  const wF = ss(0.32, 0.52, Z);
  const wO = ss(0.45, 0.65, -Z);
  const floorY = (-0.3 - 0.32 * L) * (1 - wF) * (1 - wO) - 0.24 * wF - 0.33 * wO * (1 - wF);
  Y = smax(Y, floorY, 0.08);
  X = s > 0 ? smax(X, 0.012, 0.03) : -smax(-X, 0.012, 0.03);
  return [X, Y, Z];
}

// Per vertex: aRef (the surface before grooving), aInfo (y minor-fold mask, z part: 0 cerebrum, 1 cerebellum,
// 2 stem, w the normal's lateral component), aLobe (lobe weights) and aWarp (the point in fold-noise space).
function brainAttributes(g: BufferGeometry, ref: Float32Array, info: Float32Array, lobe: Float32Array, warp: Float32Array): BufferGeometry {
  g.setAttribute('aRef', new BufferAttribute(ref, 3));
  g.setAttribute('aInfo', new BufferAttribute(info, 4));
  g.setAttribute('aLobe', new BufferAttribute(lobe, 4));
  g.setAttribute('aWarp', new BufferAttribute(warp, 3));
  return g;
}

const FOLD_F = 5.0;
const FOLD_WF = 2.0;
const FOLD_WA = 0.06;

function buildHemisphere(s: number, detail: number, noise: Noise): BufferGeometry {
  let g: BufferGeometry = new IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-5);
  const pos = g.getAttribute('position') as BufferAttribute;
  const n = pos.count;
  const off = s > 0 ? 0 : 57.31;
  for (let i = 0; i < n; i++) {
    const [X, Y, Z] = shapeHemisphere(pos.getX(i), pos.getY(i), pos.getZ(i), s);
    const a = 0.018;
    const f = 1.1;
    pos.setXYZ(i, X + a * noise(X * f + off, Y * f, Z * f), Y + a * noise(X * f, Y * f + off + 19.1, Z * f), Z + a * noise(X * f + 7.7, Y * f, Z * f + off));
  }
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal') as BufferAttribute;
  const ref = new Float32Array(n * 3);
  const info = new Float32Array(n * 4);
  const lobe = new Float32Array(n * 4);
  const warp = new Float32Array(n * 3);
  const o = s > 0 ? [40, 40, 40] : [57.3, 45.1, 49.7];
  const warpOf = (x: number, y: number, z: number) => [
    (x + FOLD_WA * noise(x * FOLD_WF + off, y * FOLD_WF, z * FOLD_WF)) * FOLD_F + o[0]!,
    (y + FOLD_WA * noise(x * FOLD_WF, y * FOLD_WF + off + 31.7, z * FOLD_WF)) * FOLD_F + o[1]!,
    (z + FOLD_WA * noise(x * FOLD_WF + 13.3, y * FOLD_WF, z * FOLD_WF + off)) * FOLD_F + o[2]!,
  ];
  const field = (x: number, y: number, z: number) => {
    const w = warpOf(x, y, z);
    return gnoise(w[0]!, w[1]!, w[2]!);
  };
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nxs = nrm.getX(i) * s;
    const e = 0.003;
    const f0 = field(x, y, z);
    const gr = Math.hypot(field(x + e, y, z) - f0, field(x, y + e, z) - f0, field(x, y, z + e) - f0) / e;
    const dist = f0 / Math.max(gr, 0.5);
    const [gMajor, near] = majorGroove(x, y, z, nxs);
    const mask = ss(-0.8, -0.5, noise(x * 1.4 + 11 + off, y * 1.4, z * 1.4)) * ss(0.03, 0.065, near) * ss(-0.75, -0.35, nxs);
    const groove = Math.max(0.014 * mask * Math.exp(-(dist * dist) / 0.0004), gMajor);
    ref[i * 3] = x;
    ref[i * 3 + 1] = y;
    ref[i * 3 + 2] = z;
    info[i * 4 + 1] = mask;
    info[i * 4 + 3] = nxs;
    lobe.set(lobeWeights(x, y, z), i * 4);
    warp.set(warpOf(x, y, z), i * 3);
    pos.setXYZ(i, x - nrm.getX(i) * groove, y - nrm.getY(i) * groove, z - nrm.getZ(i) * groove);
  }
  g.computeVertexNormals();
  return brainAttributes(g, ref, info, lobe, warp);
}

const CBL = v3(0, -0.52, -0.55); // the cerebellum's centre
// The folia fan out from the hilum like the leaves of a book from its binding.
export const FOLIA = v3(0, CBL.y + 0.02, CBL.z + 0.3);
export const FOLIA_ANGLE = 0.06;
export const FISSURE = -0.1;

function buildCerebellum(detail: number): BufferGeometry {
  let g: BufferGeometry = new IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-5);
  const pos = g.getAttribute('position') as BufferAttribute;
  const n = pos.count;
  for (let i = 0; i < n; i++) {
    const X = 0.47 * pos.getX(i);
    let Y = 0.27 * pos.getY(i);
    let Z = 0.34 * pos.getZ(i);
    const lobe = Math.exp(-(X * X) / 0.012);
    Y *= 1 + 0.16 * ss(0.08, 0.34, Math.abs(X));
    if (Y < 0) Y *= 1 - 0.3 * lobe;
    Y = smin(Y, 0.17 - 0.04 * lobe, 0.06);
    Z = smin(Z, 0.27, 0.08);
    if (Z < 0) Z *= 1 - 0.24 * lobe;
    pos.setXYZ(i, CBL.x + X, CBL.y + Y, CBL.z + Z);
  }
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal') as BufferAttribute;
  const ref = new Float32Array(n * 3);
  const info = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const phi = Math.atan2(y - FOLIA.y, -(z - FOLIA.z));
    const mask = ss(-0.12, 0.06, -(z - CBL.z));
    const fis = phi - FISSURE;
    const groove = 0.03 * mask * Math.exp(-(fis * fis) / 0.006);
    ref[i * 3] = x;
    ref[i * 3 + 1] = y;
    ref[i * 3 + 2] = z;
    info[i * 4 + 1] = mask;
    info[i * 4 + 2] = 1;
    pos.setXYZ(i, x - nrm.getX(i) * groove, y - nrm.getY(i) * groove, z - nrm.getZ(i) * groove);
  }
  g.computeVertexNormals();
  return brainAttributes(g, ref, info, new Float32Array(n * 4), new Float32Array(n * 3));
}

// ---------------------------------------------------------------------------------------------------------------
// Tubes: every nerve, tract and the cord in one geometry (one draw call). Per vertex: its group (a nerve's index, or
// one of the codes below), its signal distance from the brain (for the travelling light) and its tone.

/** Group codes for tube vertices that are not a nerve. */
export const CORD = -1;
export const CAUDA = -2;
/** A tract from lobe k is TRACT - k. */
export const TRACT = -10;

type PerPoint = number | ((i: number, m: number) => number);

export class Tubes {
  pos: number[] = [];
  nrm: number[] = [];
  path: number[] = [];
  tone: number[] = [];
  group: number[] = [];
  idx: number[] = [];
  n = 0;

  add(pts: Vector3[], radius: PerPoint, segs: number, group: number, path: PerPoint = 0, tone = 0): void {
    const m = pts.length;
    if (m < 2) return;
    const T = pts.map((_, i) => v3(0, 0, 0).subVectors(pts[Math.min(m - 1, i + 1)]!, pts[Math.max(0, i - 1)]!).normalize());
    let prev = Math.abs(T[0]!.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
    const base = this.n;
    const val = (f: PerPoint, i: number) => (typeof f === 'function' ? f(i, m) : f);
    for (let i = 0; i < m; i++) {
      const t = T[i]!;
      const N = prev.clone().addScaledVector(t, -prev.dot(t)).normalize();
      const B = v3(0, 0, 0).crossVectors(t, N);
      prev = N;
      const r = val(radius, i);
      const P = val(path, i);
      const p = pts[i]!;
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        const c = Math.cos(th);
        const s = Math.sin(th);
        const dx = N.x * c + B.x * s;
        const dy = N.y * c + B.y * s;
        const dz = N.z * c + B.z * s;
        this.pos.push(p.x + dx * r, p.y + dy * r, p.z + dz * r);
        this.nrm.push(dx, dy, dz);
        this.path.push(P);
        this.tone.push(tone);
        this.group.push(group);
      }
    }
    for (let i = 0; i < m - 1; i++) {
      for (let j = 0; j < segs; j++) {
        const a = base + i * segs + j;
        const b = base + i * segs + ((j + 1) % segs);
        this.idx.push(a, b, a + segs, b, b + segs, a + segs);
      }
    }
    this.n += m * segs;
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nrm), 3));
    g.setAttribute('aLit', new BufferAttribute(new Float32Array(this.n), 1));
    g.setAttribute('aPath', new BufferAttribute(new Float32Array(this.path), 1));
    g.setAttribute('aTone', new BufferAttribute(new Float32Array(this.tone), 1));
    g.setIndex(this.n > 65535 ? new BufferAttribute(new Uint32Array(this.idx), 1) : new BufferAttribute(new Uint16Array(this.idx), 1));
    return g;
  }
}

export const arcLengths = (pts: Vector3[]): number[] => {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
  return s;
};

function buildStem(): BufferGeometry {
  const curve = new CatmullRomCurve3([v3(0, -0.08, -0.08), v3(0, -0.4, -0.1), v3(0, -0.72, -0.18), v3(0, -1.06, -0.33)]);
  const M = 40;
  const pts = curve.getSpacedPoints(M);
  const bump = (u: number) => Math.exp(-(((u - 0.38) / 0.13) ** 2));
  pts.forEach((p, i) => {
    p.z += 0.045 * bump(i / M);
  });
  const t = new Tubes();
  t.add(pts, (i) => 0.12 - 0.05 * (i / M) + 0.05 * bump(i / M), 22, CAUDA);
  const g = new BufferGeometry();
  const n = t.n;
  const pos = new Float32Array(t.pos);
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(t.nrm), 3));
  g.setIndex(new BufferAttribute(new Uint32Array(t.idx), 1));
  const info = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) info[i * 4 + 2] = 2;
  return brainAttributes(g, pos.slice(), info, new Float32Array(n * 4), new Float32Array(n * 3));
}

// ---------------------------------------------------------------------------------------------------------------
// The body: the cord's S-curve, the levels of the nerves, and each nerve's branching shape.

const CORD_TOP = -1.02;
const CORD_BOT = -2.85;
const cordZ = (y: number) => -0.35 + 0.09 * Math.sin(2 * Math.PI * 1.15 * ((CORD_TOP - y) / (CORD_TOP - CORD_BOT)));
export const levelY = (i: number) => -1.12 - (i * 1.55) / (LEVELS - 1);
const PX = 0.00578; // the 2D mock-up's pixels, in scene units
const NERVE_R = 0.0032;

interface GrowOpt {
  at: [number, number];
  spread: [number, number];
  lenK: [number, number];
}
const GROW: GrowOpt = { at: [0.3, 0.8], spread: [0.32, 0.72], lenK: [0.34, 0.6] };
type Branch2 = { pts: [number, number, number][]; w: number };

function grow(rr: () => number, rz: () => number, x: number, y: number, z: number, a: number, zs: number, len: number, w: number, depth: number, bend: number, list: Branch2[], opt: GrowOpt): void {
  const steps = Math.max(5, Math.round(len / 9));
  const pts: [number, number, number][] = [[x, y, z]];
  const angs = [a];
  let p: [number, number, number] = [x, y, z];
  let aa = a;
  for (let k = 0; k < steps; k++) {
    aa += bend + (rr() - 0.5) * 0.1;
    const st = len / steps;
    p = [p[0] + Math.cos(aa) * st, p[1] + Math.sin(aa) * st, p[2] + zs * st];
    pts.push(p);
    angs.push(aa);
  }
  list.push({ pts, w });
  if (depth > 0) {
    for (let b = 0, nb = 1 + Math.floor(rr() * 2); b < nb; b++) {
      const lerpR = ([lo, hi]: [number, number]) => lo + rr() * (hi - lo);
      const k = Math.floor(steps * lerpR(opt.at));
      const side = rr() < 0.5 ? -1 : 1;
      const q = pts[k]!;
      grow(rr, rz, q[0], q[1], q[2], angs[k]! + side * lerpR(opt.spread), zs + (rz() - 0.5) * 0.7, len * lerpR(opt.lenK), w * 0.62, depth - 1, bend * 0.5, list, opt);
    }
  }
}

// Arms reach out and a little forward, the chest's nerves wrap forward round a notional ribcage, the legs run down.
function placeNerve(i: number, side: number, dx: number, dy: number, dz: number): Vector3 {
  const y0 = levelY(i);
  const z0 = cordZ(y0);
  const u = dx * PX;
  const d = dy * PX;
  const w = dz * PX;
  if (i < 4) {
    const R = 6;
    return v3(side * (0.035 + R * Math.sin(u / R)), y0 - d, z0 + R * (1 - Math.cos(u / R)) + w);
  }
  if (i < 11) {
    const R = 0.62;
    return v3(side * (0.035 + R * Math.sin(u / R)), y0 - d, z0 + R * (1 - Math.cos(u / R)) + w);
  }
  const HIP = 0.24;
  const hu = HIP * Math.tanh(u / HIP);
  return v3(side * (0.03 + hu + 0.22 * (u - hu)), y0 - d, z0 + 0.06 * d + w);
}

/** Where a nerve's entries can sit: points along its branches, ordered by their signal distance from the cord. */
export interface Slot {
  p: Vector3;
  main: boolean;
  /** How far along the figure's paths it sits (the same measure as a tube's aPath), so a pulse passing lights it. */
  path: number;
}

/** Where each lobe's light and label sit: on the surface for the label, inside for the glow. */
export const AREA_AT: [number, number, number][] = [
  [0.5, 0.26, 0.8],
  [0.42, 0.62, -0.3],
  [0.8, -0.36, 0.02],
  [0.3, 0.02, -1.0],
  [0.42, -0.6, -0.76],
];

/** Where each lobe's light glows inside the glass (the left side; the right mirrors it), and how big it is. */
export const LOBE_GLOW: [number, number, number, number][] = [
  [0.42, 0.2, 0.55, 1.05],
  [0.34, 0.44, -0.22, 0.9],
  [0.55, -0.26, 0.06, 0.8],
  [0.26, 0.04, -0.84, 0.8],
  [0.28, -0.55, -0.6, 0.8],
];

/** What the scene needs of a set of tubes: each vertex's position and group, and a fresh geometry to draw. */
export interface TubeSet {
  readonly pos: ArrayLike<number>;
  readonly group: ArrayLike<number>;
  readonly n: number;
  geometry(): BufferGeometry;
}

/** A figure the scene can draw: the one built here, or the Z-Anatomy model (anatomy.ts), which stands in for it. */
export interface Figure {
  kind: 'z-anatomy' | 'built';
  brain: BufferGeometry;
  tubes: TubeSet;
  /** The glow round the tubes: thicker tubes of its own, or, when haloInflate is above 0, the tubes themselves pushed
   * out by that much along their normals. */
  halos: TubeSet;
  haloInflate: number;
  /** For each nerve, its slots, and its main branch (for its label). */
  slots: Slot[][];
  mains: Vector3[][];
  /** A few hundred points on the brain, to find its outline on screen. */
  outline: Vector3[];
  /** Where a new entry with no nerve yet lands: the top of the cord. */
  cordTop: Vector3;
  /** The height where each level's nerves leave the cord, which is lit down to the lowest lit one. */
  levelY: (level: number) => number;
  /** Each lobe's label point and glow (see AREA_AT and LOBE_GLOW). */
  areaAt: [number, number, number][];
  lobeGlow: [number, number, number, number][];
  /** The point the figure turns about, and the height and width a view fits on screen. */
  target: Vector3;
  fitH: number;
  fitW: number;
  genMs: number;
}

/** Builds the whole figure. About 300 ms on an M1 Max; done once per page. */
export function buildFigure(): Figure {
  const t0 = performance.now();
  const noise = makeNoise(rng(42));
  const hemis = [buildHemisphere(1, 48, noise), buildHemisphere(-1, 48, noise)];
  const brain = mergeGeometries([...hemis, buildCerebellum(30), buildStem()])!;
  hemis.forEach((h) => h.dispose());

  const tubes = new Tubes();
  const halos = new Tubes();
  const HALO = 3.6;

  // Tracts inside the glass, one from each lobe on each side: light runs from a lit lobe down the stem.
  const tail = [v3(0, -0.55, -0.17), v3(0, -0.86, -0.27), v3(0, -1.0, -0.32)];
  const tractHeads = (s: number): Vector3[][] => [
    [v3(s * 0.42, 0.22, 0.55), v3(s * 0.3, 0.05, 0.25), v3(s * 0.14, -0.12, 0.0), v3(s * 0.04, -0.27, -0.12)],
    [v3(s * 0.36, 0.48, -0.2), v3(s * 0.26, 0.22, -0.12), v3(s * 0.12, -0.06, -0.06), v3(s * 0.04, -0.27, -0.12)],
    [v3(s * 0.6, -0.26, 0.1), v3(s * 0.4, -0.2, 0.02), v3(s * 0.16, -0.18, -0.04), v3(s * 0.04, -0.3, -0.12)],
    [v3(s * 0.28, 0.08, -0.85), v3(s * 0.22, 0.0, -0.6), v3(s * 0.12, -0.1, -0.3), v3(s * 0.04, -0.27, -0.14)],
    [v3(s * 0.32, -0.56, -0.64), v3(s * 0.2, -0.54, -0.46), v3(s * 0.08, -0.6, -0.28)],
  ];
  const tracts: { pts: Vector3[]; lobe: number }[] = [];
  for (const s of [1, -1]) {
    tractHeads(s).forEach((head, lobe) => {
      const ctrl = lobe === 4 ? [...head, v3(0, -0.82, -0.25), v3(0, -1.0, -0.32)] : [...head, ...tail];
      tracts.push({ pts: new CatmullRomCurve3(ctrl).getSpacedPoints(lobe === 4 ? 30 : 60), lobe });
    });
  }
  const tractLen = tracts.map((t) => arcLengths(t.pts));
  const LMAX = Math.max(...tractLen.map((s) => s[s.length - 1]!));
  tracts.forEach((t, k) => {
    const s = tractLen[k]!;
    const end = s[s.length - 1]!;
    const path = (i: number) => LMAX - (end - s[i]!);
    tubes.add(t.pts, 0.0085, 5, TRACT - t.lobe, path, 1);
    halos.add(t.pts, 0.0085 * HALO, 6, TRACT - t.lobe, path, 1);
  });

  // The cord: an S-curve seen from the side, tapering.
  const cord: Vector3[] = [];
  for (let y = CORD_TOP + 0.06; y >= CORD_BOT; y -= 0.03) cord.push(v3(0, y, cordZ(y)));
  const cordS = arcLengths(cord);
  const cordEnd = cord[cord.length - 1]!;
  const cordPath = (i: number) => LMAX + cordS[i]!;
  tubes.add(cord, (i, m) => (0.022 - 0.006 * (i / m)) * (1 - 0.5 * ss(m - 6, m, i)), 12, CORD, cordPath, 1);
  halos.add(cord, 0.021 * 2.0, 10, CORD, cordPath, 1);
  const pathAtY = (y: number) => {
    let best = 0;
    cord.forEach((p, i) => {
      if (Math.abs(p.y - y) < Math.abs(cord[best]!.y - y)) best = i;
    });
    return cordPath(best);
  };

  // The cauda equina: strands fanning down from the end of the cord.
  for (let k = -4; k <= 4; k++) {
    const r = rng(300 + k + 4);
    const zj = (r() - 0.5) * 0.12;
    const pts = new CatmullRomCurve3([cordEnd.clone(), v3(k * 0.016, cordEnd.y - 0.26, cordEnd.z + zj * 0.4), v3(k * 0.042, cordEnd.y - 0.7, cordEnd.z + zj)]).getSpacedPoints(20);
    tubes.add(pts, (i, m) => (k ? 0.0042 : 0.006) * (1 - 0.4 * (i / m)), 4, CAUDA, 0, 1);
  }

  // Nerves and their entry slots.
  const slots: Slot[][] = [];
  const mains: Vector3[][] = [];
  for (let i = 0; i < LEVELS; i++) {
    let a: number;
    let len: number;
    let bend: number;
    let opt = GROW;
    if (i < 4) {
      a = 0.16 + i * 0.035;
      len = 335 + i * 20;
      bend = 0.005;
      opt = { at: [0.55, 0.95], spread: [0.18, 0.45], lenK: [0.18, 0.34] };
    } else if (i < 11) {
      a = 0.3 + (i - 4) * 0.035;
      len = 118 + (i % 3) * 22;
      bend = 0.03;
    } else {
      a = 1.1;
      len = 250 - (i - 11) * 21;
      bend = -0.004;
      opt = { at: [0.45, 0.95], spread: [0.15, 0.4], lenK: [0.2, 0.38] };
    }
    const shape: Branch2[] = [];
    grow(rng(100 + i), rng(900 + i), 0, 0, 0, a, 0, len, 2.2, 2, bend, shape, opt);
    const rootPath = pathAtY(levelY(i));
    for (const side of [1, -1] as const) {
      const index = nerveIndex(i, side);
      const branches = shape.map((b) => ({ w: b.w, pts: b.pts.map(([dx, dy, dz]) => placeNerve(i, side, dx, dy, dz)) }));
      const startPath: number[] = [];
      branches.forEach((b, bi) => {
        let sp0 = rootPath;
        if (bi > 0) {
          let best = Infinity;
          for (let pj = 0; pj < bi; pj++) {
            const al = arcLengths(branches[pj]!.pts);
            branches[pj]!.pts.forEach((q, qi) => {
              const d = q.distanceToSquared(b.pts[0]!);
              if (d < best) {
                best = d;
                sp0 = startPath[pj]! + al[qi]!;
              }
            });
          }
        }
        startPath.push(sp0);
      });
      const nerveSlots: Slot[] = [];
      branches.forEach((b, bi) => {
        const s = arcLengths(b.pts);
        const r0 = b.w * NERVE_R;
        const radius = (k: number, m: number) => r0 * (1 - 0.55 * (k / (m - 1)));
        const path = (k: number) => startPath[bi]! + s[k]!;
        tubes.add(b.pts, radius, bi === 0 ? 6 : 4, index, path, 0);
        halos.add(b.pts, (k, m) => radius(k, m) * HALO, 6, index, path, 0);
        b.pts.forEach((p, k) => {
          if (k > 0 && k % 2 === 0) nerveSlots.push({ p, main: bi === 0, path: path(k) });
        });
      });
      nerveSlots.sort((x, y) => x.path - y.path);
      slots[index] = nerveSlots;
      mains[index] = branches[0]!.pts;
    }
  }

  const bpos = brain.getAttribute('position') as BufferAttribute;
  const outline: Vector3[] = [];
  for (let i = 0, step = Math.max(1, Math.floor(bpos.count / 400)); i < bpos.count; i += step) outline.push(v3(bpos.getX(i), bpos.getY(i), bpos.getZ(i)));

  return {
    kind: 'built',
    brain,
    tubes,
    halos,
    haloInflate: 0,
    slots,
    mains,
    outline,
    cordTop: cord[2]!.clone(),
    levelY,
    areaAt: AREA_AT,
    lobeGlow: LOBE_GLOW,
    target: v3(0, -1.64, -0.2),
    fitH: 5.35,
    fitW: 3.6,
    genMs: performance.now() - t0,
  };
}
