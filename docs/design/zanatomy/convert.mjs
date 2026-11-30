// Converts Z-Anatomy's NervousSystem100.fbx (CC BY-SA 4.0, https://www.z-anatomy.com) into the model the Skeinwise
// Neural view draws: one GLB with two meshes, meshopt-coded (EXT_meshopt_compression) and gzipped.
//
//   brain   the cortex (Destrieux parcels, grouped into the view's four lobes), the cerebellum and the brainstem's
//           outer surface, with per-vertex _INFO (distance to the parcel's border, sulcus, part, great sulcus) and
//           _LOBE (frontal, parietal, temporal, occipital weights)
//   nerves  the peripheral nerves, the cauda equina, a cord traced from the model's spinal cord, and a tract from
//           each lobe down the brainstem, with per-vertex _NERVE (signal path, group, tone)
//
// The view's numbers (levels, slots, labels, lobe lights, framing) go in the GLB's extras.
//
// Usage: node --max-old-space-size=12000 convert.mjs <NervousSystem100.fbx> <out-dir>
// It writes nervous-system.glb, nervous-system.glb.gz (the file web/public/models holds) and report.json. Run it outside
// the repo, on a copy of the FBX in a folder of its own: the FBX is someone else's file, read as data.
// Needs three@0.187, @gltf-transform/{core,extensions,functions}@4 and meshoptimizer@1.3 beside it.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }) };
const THREE = await import('three');
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const { MeshoptSimplifier, MeshoptEncoder } = await import('meshoptimizer');
const { Document, NodeIO, VertexLayout } = await import('@gltf-transform/core');
const { KHRMeshQuantization, EXTMeshoptCompression } = await import('@gltf-transform/extensions');
const { reorder } = await import('@gltf-transform/functions');

const [inFile, outDir] = process.argv.slice(2);
if (!inFile || !outDir) throw new Error('usage: convert.mjs <in.fbx> <out-dir>');
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------------------------------------------------------
// Settings.

/** Centimetres per scene unit. Every part keeps the size and place Z-Anatomy gives it: nothing is scaled, warped or
 * moved, so the brain is as small beside the body as it really is. */
const CM = 44;
/** How far the decimation may move a surface, in scene units (the brain's is finer: it is small). */
const ERR_BRAIN = 0.0006;
const ERR_NERVE = 0.0025;
/** The largest step a stored position may take (scene units): positions are rounded to it, which gzip rewards. */
const STEP_BRAIN = 0.0001;
const STEP_NERVE = 0.0003;
/** Halos are the nerves pushed out along their normals by this much (scene units). */
const HALO_INFLATE = 0.016;
/** Path code for nerves that carry pulses but are not one of the 30 (cranial nerves, plexus branches, the trunk). */
const OTHER = -3;
const CORD = -1;
const CAUDA = -2;
const TRACT = -10;
const LEVELS = 15;
const nerveIndex = (level, side) => level * 2 + (side > 0 ? 0 : 1);

// ---------------------------------------------------------------------------------------------------------------
// Read the FBX: every mesh, in world space (cm, Y up, +x the body's left, +z its front).

const t0 = Date.now();
const raw = readFileSync(inFile);
const root = new FBXLoader().parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), '');
root.updateMatrixWorld(true);
const meshes = [];
root.traverse((o) => {
  if (!o.isMesh) return;
  const path = [];
  for (let p = o; p && p !== root; p = p.parent) path.unshift(p.name);
  const g = o.geometry;
  const pos = g.attributes.position;
  const tris = (g.index ? g.index.count : pos.count) / 3;
  if (tris <= 20) return; // the labels' marker meshes
  const p = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
    p[i * 3] = v.x;
    p[i * 3 + 1] = v.y;
    p[i * 3 + 2] = v.z;
  }
  // A mirrored mesh (the right side) turns its triangles inside out once moved: put the winding back.
  let index = g.index ? Uint32Array.from(g.index.array) : null;
  if (o.matrixWorld.determinant() < 0) {
    if (!index) index = Uint32Array.from({ length: pos.count }, (_, i) => i);
    for (let t = 0; t < index.length; t += 3) { const b = index[t + 1]; index[t + 1] = index[t + 2]; index[t + 2] = b; }
  }
  meshes.push({ path: path.join(' / '), name: o.name, p, index, tris });
});
console.error(`read ${meshes.length} meshes in ${Date.now() - t0} ms`);

// ---------------------------------------------------------------------------------------------------------------
// What is kept, and why the rest is not.

const dropped = new Map();
const drop = (why, m) => dropped.set(why, (dropped.get(why) ?? 0) + m.tris);
function classify(m) {
  const p = m.path;
  // Licence: the inner ear (cochlea, vestibule, canals) comes from a CC BY-NC-SA model, and the auditory parts beside it
  // and the vestibulocochlear nerve may too. NonCommercial parts are left out.
  if (/Sense_organsg \/ Earg/.test(p)) return drop('ear (inner ear CC BY-NC-SA; middle-ear parts unattributed)', m), null;
  if (/Vestibulocochlear|Cochlear_nerve|Vestibular_nerve|Vestibular_ganglion|Spiral_ganglion/.test(p)) return drop('vestibulocochlear nerve (may come from the CC BY-NC-SA inner-ear model)', m), null;
  // Clarity: what sits inside or around the glass and would cloud it.
  if (/Sense_organsg/.test(p)) return drop('eyes', m), null;
  if (/Meningesg/.test(p)) return drop('meninges', m), null;
  if (/Hippocamp/.test(p)) return drop('hippocampus (inside the glass)', m), null;
  if (/Telencephalong \/ (Frontal_lobeg|Parietal_lobeg|Temporal_lobeg|Occipital_lobeg|Limbic_lobeg|Insulag|Interlobar_sulcig)/.test(p)) return 'cortex';
  if (/White_matter_of_telencephalon/.test(p)) return drop('white matter of the cerebrum (inside the glass; source licence not stated)', m), null;
  if (/Cerebellumg/.test(p)) return /nucleus|Nucleus|White_matter|Arbor/.test(p) ? (drop('cerebellar nuclei and white matter', m), null) : 'cerebellum';
  if (/Brainstemg/.test(p)) return /Grey_matter|nucleus|Nucleus|Aqueduct|ventricle|Tegmentum/.test(p) ? (drop('brainstem nuclei, aqueduct, fourth ventricle', m), null) : 'stem';
  if (/Spinal_cordg/.test(p)) return 'cord'; // traced into a tube; its inner tracts are not drawn
  if (/Cauda_equina/.test(p)) return 'cauda';
  if (/Peripheral_nervous_systemg/.test(p)) return 'nerve';
  if (/Braing/.test(p)) return drop('diencephalon, basal nuclei, ventricles, basal forebrain (inside the glass)', m), null;
  return drop('other', m), null;
}
for (const m of meshes) m.kind = classify(m);

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers.

const clamp01 = (u) => Math.max(0, Math.min(1, u));
let Y0 = 0;
let Z0 = 0;
/** cm in the model to scene units, the brain's centre at the origin: a shift and one scale for the whole figure. */
const toScene = (x, y, z) => [x / CM, (y - Y0) / CM, (z - Z0) / CM];

function weld(p, index) {
  const n = p.length / 3;
  const map = new Map();
  const out = [];
  const remap = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(p[i * 3] * 1e4)},${Math.round(p[i * 3 + 1] * 1e4)},${Math.round(p[i * 3 + 2] * 1e4)}`;
    let j = map.get(key);
    if (j === undefined) {
      j = out.length / 3;
      map.set(key, j);
      out.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    }
    remap[i] = j;
  }
  const src = index ?? Uint32Array.from({ length: n }, (_, i) => i);
  const idx = [];
  for (let t = 0; t < src.length; t += 3) {
    const a = remap[src[t]];
    const b = remap[src[t + 1]];
    const c = remap[src[t + 2]];
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  return { p: Float32Array.from(out), idx: Uint32Array.from(idx) };
}

function compact(p, idx) {
  const map = new Int32Array(p.length / 3).fill(-1);
  const out = [];
  const ni = new Uint32Array(idx.length);
  let n = 0;
  for (let k = 0; k < idx.length; k++) {
    const v = idx[k];
    if (map[v] < 0) {
      map[v] = n++;
      out.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    }
    ni[k] = map[v];
  }
  return { p: Float32Array.from(out), idx: ni };
}

function transform(m) {
  const p = new Float32Array(m.p.length);
  for (let i = 0; i < p.length; i += 3) p.set(toScene(m.p[i], m.p[i + 1], m.p[i + 2]), i);
  return { p, idx: m.idx };
}

await MeshoptSimplifier.ready;
function simplify(m, ratio, err, lockBorder) {
  const target = Math.max(3, Math.floor((m.idx.length * ratio) / 3) * 3);
  if (target >= m.idx.length) return m;
  const flags = ['ErrorAbsolute', ...(lockBorder ? ['LockBorder'] : [])];
  const [idx] = MeshoptSimplifier.simplify(m.idx, m.p, 3, target, err, flags);
  return compact(m.p, idx);
}

class Heap {
  k = [];
  v = [];
  get size() {
    return this.k.length;
  }
  push(key, val) {
    const { k, v } = this;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop() {
    const { k, v } = this;
    const top = v[0];
    const lk = k.pop();
    const lv = v.pop();
    if (k.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= k.length) break;
        if (c + 1 < k.length && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}

/** Edges of a triangle mesh as CSR, and which vertices sit on its border (an edge only one triangle uses). */
function meshGraph(p, idx) {
  const n = p.length / 3;
  const count = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    for (const [a, b] of [[idx[t], idx[t + 1]], [idx[t + 1], idx[t + 2]], [idx[t + 2], idx[t]]]) {
      const key = a < b ? a * n + b : b * n + a;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
  const deg = new Uint32Array(n + 1);
  const border = new Uint8Array(n);
  for (const [key, c] of count) {
    const a = Math.floor(key / n);
    const b = key % n;
    deg[a]++;
    deg[b]++;
    if (c === 1) border[a] = border[b] = 1;
  }
  const off = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) off[i + 1] = off[i] + deg[i];
  const fill = off.slice(0, n);
  const nbr = new Uint32Array(off[n]);
  for (const key of count.keys()) {
    const a = Math.floor(key / n);
    const b = key % n;
    nbr[fill[a]++] = b;
    nbr[fill[b]++] = a;
  }
  return { n, off, nbr, border };
}

const dist3 = (p, a, b) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);

/** Distance along the surface from each vertex to the nearest border vertex. */
function borderDistance(p, g) {
  const d = new Float64Array(g.n).fill(Infinity);
  const h = new Heap();
  for (let i = 0; i < g.n; i++) if (g.border[i]) (d[i] = 0), h.push(0, i);
  while (h.size) {
    const u = h.pop();
    for (let e = g.off[u]; e < g.off[u + 1]; e++) {
      const w = g.nbr[e];
      const nd = d[u] + dist3(p, u, w);
      if (nd < d[w]) (d[w] = nd), h.push(nd, w);
    }
  }
  return d;
}

const triNormal = (p, idx, t) => {
  const a = idx[t * 3] * 3;
  const b = idx[t * 3 + 1] * 3;
  const c = idx[t * 3 + 2] * 3;
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
};

/**
 * The model's brain parts are closed shells (each parcel has an outer sheet, an inner one and a rim). Drawn as glass,
 * the inner sheets would cloud it, so only what can be seen from outside is kept: each part is drawn from many
 * directions into a depth buffer, and a triangle that is nearest and faces the viewer at any pixel is kept.
 */
function visibleTriangles(P, idx, res = 1024, ndir = 128) {
  const nv = P.length / 3;
  const nt = idx.length / 3;
  const c = [0, 0, 0];
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) c[a] += P[i * 3 + a] / nv;
  let radius = 0;
  for (let i = 0; i < nv; i++) radius = Math.max(radius, Math.hypot(P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]));
  const N = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) N.set(triNormal(P, idx, t), t * 3);
  const vis = new Uint8Array(nt);
  const depth = new Float32Array(res * res);
  const owner = new Int32Array(res * res);
  const X = new Float32Array(nv);
  const Y = new Float32Array(nv);
  const Z = new Float32Array(nv);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const scale = res / (2 * radius * 1.01);
  for (let k = 0; k < ndir; k++) {
    const dy = 1 - (2 * (k + 0.5)) / ndir;
    const rr = Math.sqrt(1 - dy * dy);
    const d = [Math.cos(golden * k) * rr, dy, Math.sin(golden * k) * rr];
    const up = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let u = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
    const ul = Math.hypot(...u);
    u = u.map((x) => x / ul);
    const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    for (let i = 0; i < nv; i++) {
      const x = P[i * 3] - c[0], y = P[i * 3 + 1] - c[1], z = P[i * 3 + 2] - c[2];
      X[i] = (x * u[0] + y * u[1] + z * u[2]) * scale + res / 2;
      Y[i] = (x * v[0] + y * v[1] + z * v[2]) * scale + res / 2;
      Z[i] = x * d[0] + y * d[1] + z * d[2];
    }
    depth.fill(-Infinity);
    owner.fill(-1);
    for (let t = 0; t < nt; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], cc = idx[t * 3 + 2];
      const ax = X[a], ay = Y[a], bx = X[b], by = Y[b], cx = X[cc], cy = Y[cc];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
      const x1 = Math.min(res - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
      const y1 = Math.min(res - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      const inv = 1 / area;
      const za = Z[a], zb = Z[b], zc = Z[cc];
      for (let py = y0; py <= y1; py++) {
        const sy = py + 0.5;
        for (let px = x0; px <= x1; px++) {
          const sx = px + 0.5;
          const w0 = ((bx - sx) * (cy - sy) - (by - sy) * (cx - sx)) * inv;
          if (w0 < 0) continue;
          const w1 = ((cx - sx) * (ay - sy) - (cy - sy) * (ax - sx)) * inv;
          if (w1 < 0 || w0 + w1 > 1) continue;
          const z = w0 * za + w1 * zb + (1 - w0 - w1) * zc;
          const kk = py * res + px;
          if (z > depth[kk]) (depth[kk] = z), (owner[kk] = t);
        }
      }
    }
    for (let kk = 0; kk < owner.length; kk++) {
      const t = owner[kk];
      if (t >= 0 && N[t * 3] * d[0] + N[t * 3 + 1] * d[1] + N[t * 3 + 2] * d[2] > 0) vis[t] = 1;
    }
  }
  return vis;
}

/** Grows what is kept a little along each sheet (never round a sharp rim), and fills small holes. */
function growKept(p, idx, keep, rounds = 2) {
  const nt = idx.length / 3;
  const nv = p.length / 3;
  const byEdge = new Map();
  for (let t = 0; t < nt; t++) {
    for (const [a, b] of [[idx[t * 3], idx[t * 3 + 1]], [idx[t * 3 + 1], idx[t * 3 + 2]], [idx[t * 3 + 2], idx[t * 3]]]) {
      const key = a < b ? a * nv + b : b * nv + a;
      (byEdge.get(key) ?? byEdge.set(key, []).get(key)).push(t);
    }
  }
  const nrm = Array.from({ length: nt }, (_, t) => triNormal(p, idx, t));
  const cos = Math.cos((50 * Math.PI) / 180);
  for (let r = 0; r < rounds; r++) {
    const add = [];
    for (const ts of byEdge.values()) {
      for (const t of ts) {
        if (!keep[t]) continue;
        for (const u of ts) {
          if (keep[u]) continue;
          const a = nrm[t];
          const b = nrm[u];
          if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > cos) add.push(u);
        }
      }
    }
    for (const u of add) keep[u] = 1;
  }
  const onKept = new Uint8Array(nv);
  for (let t = 0; t < nt; t++) if (keep[t]) onKept[idx[t * 3]] = onKept[idx[t * 3 + 1]] = onKept[idx[t * 3 + 2]] = 1;
  for (let t = 0; t < nt; t++) if (!keep[t] && onKept[idx[t * 3]] && onKept[idx[t * 3 + 1]] && onKept[idx[t * 3 + 2]]) keep[t] = 1;
  return keep;
}

// ---------------------------------------------------------------------------------------------------------------
// The brain: parcels grouped into lobes, the cerebellum, the brainstem.

const LOBE_OF = { Frontal_lobeg: 0, Parietal_lobeg: 1, Temporal_lobeg: 2, Occipital_lobeg: 3 };
const GREAT = /Central_sulcus|Lat_Fis-post|Parieto-occipital_sulcus|Calcarine_sulcus/;

const welded = new Map();
for (const m of meshes) if (m.kind) welded.set(m, weld(m.p, m.index));

// Centre the scene on the brain's middle (cortex bounding box).
{
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const [m, w] of welded) {
    if (m.kind !== 'cortex') continue;
    for (let i = 0; i < w.p.length; i += 3) {
      const s = toScene(w.p[i], w.p[i + 1], w.p[i + 2]);
      for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], s[a])), (hi[a] = Math.max(hi[a], s[a]));
    }
  }
  Y0 = ((lo[1] + hi[1]) / 2) * CM;
  Z0 = ((lo[2] + hi[2]) / 2) * CM;
}

const brainParts = [];
for (const [m, w] of welded) {
  if (m.kind !== 'cortex' && m.kind !== 'cerebellum' && m.kind !== 'stem') continue;
  const t = transform(w);
  let mx = 0;
  for (let i = 0; i < t.p.length; i += 3) mx += t.p[i];
  brainParts.push({ m, w: t, set: m.kind === 'cortex' ? (mx > 0 ? 0 : 1) : 2 });
}
// Each hemisphere's cortex on its own (so its inner face is kept), then the cerebellum and brainstem together.
const tv = Date.now();
for (let set = 0; set < 3; set++) {
  const parts = brainParts.filter((b) => b.set === set);
  const P = [];
  const I = [];
  for (const b of parts) {
    const base = P.length / 3;
    b.t0 = I.length / 3;
    for (const v of b.w.p) P.push(v);
    for (const v of b.w.idx) I.push(base + v);
  }
  const vis = visibleTriangles(Float32Array.from(P), Uint32Array.from(I));
  for (const b of parts) b.vis = vis.slice(b.t0, b.t0 + b.w.idx.length / 3);
}
console.error(`visibility in ${Date.now() - tv} ms`);
const brain = { p: [], idx: [], info: [], lobe: [], lobeKnown: [], parts: [] };
const parcelStats = { cortex: [0, 0, 0], cerebellum: [0, 0, 0], stem: [0, 0, 0] };
const hidden = [];
for (const { m, w: tw, vis } of brainParts) {
  const keep = growKept(tw.p, tw.idx, vis);
  const kept = [];
  for (let t = 0; t < keep.length; t++) if (keep[t]) kept.push(tw.idx[t * 3], tw.idx[t * 3 + 1], tw.idx[t * 3 + 2]);
  if (kept.length < tw.idx.length * 0.08) hidden.push(`${m.name} ${kept.length / 3}/${tw.idx.length / 3}`);
  if (!kept.length) continue;
  const outer = compact(tw.p, Uint32Array.from(kept));
  const ratio = m.kind === 'cortex' ? 0.75 : 0.5;
  const s = simplify(outer, ratio, ERR_BRAIN, true);
  parcelStats[m.kind][0] += tw.idx.length / 3;
  parcelStats[m.kind][1] += outer.idx.length / 3;
  parcelStats[m.kind][2] += s.idx.length / 3;
  const g = meshGraph(s.p, s.idx);
  const bd = borderDistance(s.p, g);
  const part = m.kind === 'cortex' ? 0 : m.kind === 'cerebellum' ? 1 : 2;
  const sulcus = m.kind === 'cortex' && /sulc|Fis/i.test(m.name) && !/gyr/i.test(m.name) ? 1 : 0;
  const great = m.kind === 'cortex' && GREAT.test(m.name) ? 1 : 0;
  const lobeGroup = Object.entries(LOBE_OF).find(([k]) => m.path.includes(`/ ${k} /`));
  const base = brain.p.length / 3;
  for (let i = 0; i < g.n; i++) {
    brain.p.push(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]);
    brain.info.push(Math.min(1, bd[i] / 0.015), sulcus, part / 2, great);
    const l = [0, 0, 0, 0];
    if (lobeGroup) l[lobeGroup[1]] = 1;
    brain.lobe.push(...l);
    brain.lobeKnown.push(lobeGroup ? 1 : m.kind === 'cortex' ? 0 : 2);
  }
  brain.parts.push([base, brain.p.length / 3, brain.idx.length]);
  for (const v of s.idx) brain.idx.push(base + v);
}
console.error('mostly hidden parts', hidden.length, hidden.slice(0, 30).join('; '));
// Cortex outside the four lobe groups (cingulate, insula, the interlobar sulci) takes the lobe of the nearest vertex
// that has one.
{
  const P = brain.p;
  const cell = 0.015;
  const grid = new Map();
  const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  brain.lobeKnown.forEach((k, i) => {
    if (k !== 1) return;
    const kk = key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    (grid.get(kk) ?? grid.set(kk, []).get(kk)).push(i);
  });
  brain.lobeKnown.forEach((k, i) => {
    if (k !== 0) return;
    const [x, y, z] = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const [cx, cy, cz] = [Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell)];
    let best = -1;
    let bd = Infinity;
    for (let r = 0; r < 12 && best < 0; r++) {
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++)
          for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
            for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
              const d = (P[j * 3] - x) ** 2 + (P[j * 3 + 1] - y) ** 2 + (P[j * 3 + 2] - z) ** 2;
              if (d < bd) (bd = d), (best = j);
            }
          }
    }
    if (best >= 0) for (let a = 0; a < 4; a++) brain.lobe[i * 4 + a] = brain.lobe[best * 4 + a];
  });
}
const brainVerts = brain.p.length / 3;
console.error(`brain: ${brainVerts} vertices, ${brain.idx.length / 3} triangles (source, outer, kept)`, parcelStats);

// Where each lobe glows (inside, on the body's left; the view mirrors it) and where its label points (on the surface).
const lobeGlow = [];
const areaAt = [];
let brainBox;
{
  const P = brain.p;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < brainVerts; i++) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[i * 3 + a])), (hi[a] = Math.max(hi[a], P[i * 3 + a]));
  brainBox = { lo, hi };
  const hemi = [0, 0, 0];
  let hn = 0;
  for (let i = 0; i < brainVerts; i++) {
    if (brain.info[i * 4 + 2] !== 0 || P[i * 3] <= 0) continue;
    for (let a = 0; a < 3; a++) hemi[a] += P[i * 3 + a];
    hn++;
  }
  for (let a = 0; a < 3; a++) hemi[a] /= hn;
  for (let lobe = 0; lobe < 5; lobe++) {
    const pick = (i) => P[i * 3] > 0.005 && (lobe < 4 ? brain.lobeKnown[i] === 1 && brain.lobe[i * 4 + lobe] === 1 : brain.info[i * 4 + 2] === 0.5);
    const c = [0, 0, 0];
    const blo = [Infinity, Infinity, Infinity];
    const bhi = [-Infinity, -Infinity, -Infinity];
    let n = 0;
    for (let i = 0; i < brainVerts; i++) {
      if (!pick(i)) continue;
      for (let a = 0; a < 3; a++) (c[a] += P[i * 3 + a]), (blo[a] = Math.min(blo[a], P[i * 3 + a])), (bhi[a] = Math.max(bhi[a], P[i * 3 + a]));
      n++;
    }
    for (let a = 0; a < 3; a++) c[a] /= n;
    const centre = lobe < 4 ? hemi : [hemi[0] * 0.5, c[1], c[2]];
    const glow = c.map((v, a) => v + (centre[a] - v) * 0.25);
    const diag = Math.hypot(bhi[0] - blo[0], bhi[1] - blo[1], bhi[2] - blo[2]);
    lobeGlow.push([...glow, Math.max(0.11, Math.min(0.22, diag * 0.75))]);
    const dir = c.map((v, a) => v - centre[a]);
    const dl = Math.hypot(...dir);
    let best = -1;
    let bv = -Infinity;
    for (let i = 0; i < brainVerts; i++) {
      if (!pick(i)) continue;
      const v = ((P[i * 3] - centre[0]) * dir[0] + (P[i * 3 + 1] - centre[1]) * dir[1] + (P[i * 3 + 2] - centre[2]) * dir[2]) / dl;
      if (v > bv) (bv = v), (best = i);
    }
    areaAt.push([P[best * 3], P[best * 3 + 1], P[best * 3 + 2]]);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The axis the signals run down: the brainstem's middle, then the cord's, from slices of the model (cm).

function slices(ms, yLo, yHi, step) {
  const out = [];
  for (let y = yHi; y >= yLo - 1e-6; y -= step) {
    let sx = 0;
    let sz = 0;
    let n = 0;
    const pts = [];
    for (const w of ms) {
      for (let i = 0; i < w.p.length; i += 3) {
        if (Math.abs(w.p[i + 1] - y) > step * 0.6) continue;
        sx += w.p[i];
        sz += w.p[i + 2];
        n++;
        pts.push(w.p[i], w.p[i + 2]);
      }
    }
    if (!n) continue;
    const cx = sx / n;
    const cz = sz / n;
    const rs = [];
    for (let k = 0; k < pts.length; k += 2) rs.push(Math.hypot(pts[k] - cx, pts[k + 1] - cz));
    rs.sort((a, b) => a - b);
    out.push({ y, x: cx, z: cz, r: rs[Math.floor(rs.length * 0.9)] ?? 0 });
  }
  return out;
}
const cordMeshes = [...welded].filter(([m]) => m.kind === 'cord').map(([, w]) => w);
const stemMeshes = [...welded].filter(([m]) => m.kind === 'stem').map(([, w]) => w);
let cordTopY = -Infinity;
let cordBotY = Infinity;
for (const w of cordMeshes) for (let i = 1; i < w.p.length; i += 3) (cordTopY = Math.max(cordTopY, w.p[i])), (cordBotY = Math.min(cordBotY, w.p[i]));
const cordSlices = slices(cordMeshes, cordBotY + 0.3, cordTopY - 0.2, 0.8);
const stemSlices = slices(stemMeshes, cordTopY + 0.5, cordTopY + 7, 0.8);
// Smooth the cord's line and radius a little.
const smooth = (arr, key, k = 2) => arr.map((_, i) => {
  let s = 0;
  let n = 0;
  for (let j = Math.max(0, i - k); j <= Math.min(arr.length - 1, i + k); j++) (s += arr[j][key]), n++;
  return s / n;
});
for (const key of ['x', 'z', 'r']) smooth(cordSlices, key).forEach((v, i) => (cordSlices[i][key] = v));
for (const key of ['x', 'z']) smooth(stemSlices, key).forEach((v, i) => (stemSlices[i][key] = v));

// ---------------------------------------------------------------------------------------------------------------
// Tubes for the cord and the tracts (the same construction as the view's own figure).

const tubes = { p: [], idx: [], path: [], group: [], tone: [], parts: [] };
function addTube(pts, radius, segs, group, path, tone) {
  const m = pts.length;
  const T = pts.map((_, i) => new THREE.Vector3().subVectors(pts[Math.min(m - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize());
  let prev = Math.abs(T[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const base = tubes.p.length / 3;
  for (let i = 0; i < m; i++) {
    const t = T[i];
    const N = prev.clone().addScaledVector(t, -prev.dot(t)).normalize();
    const B = new THREE.Vector3().crossVectors(t, N);
    prev = N;
    const r = typeof radius === 'function' ? radius(i, m) : radius;
    for (let j = 0; j < segs; j++) {
      const th = (j / segs) * Math.PI * 2;
      const c = Math.cos(th);
      const s = Math.sin(th);
      tubes.p.push(pts[i].x + (N.x * c + B.x * s) * r, pts[i].y + (N.y * c + B.y * s) * r, pts[i].z + (N.z * c + B.z * s) * r);
      tubes.path.push(path(i));
      tubes.group.push(group);
      tubes.tone.push(tone);
    }
  }
  for (let i = 0; i < m - 1; i++)
    for (let j = 0; j < segs; j++) {
      const a = base + i * segs + j;
      const b = base + i * segs + ((j + 1) % segs);
      tubes.idx.push(a, b, a + segs, b, b + segs, a + segs);
    }
  tubes.parts.push([base, tubes.p.length / 3]);
}
const arcLengths = (pts) => {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return s;
};
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const sceneOf = (s) => V(toScene(s.x, s.y, s.z));

const stemLine = stemSlices.map(sceneOf); // top down
const cordLine = cordSlices.map(sceneOf); // top down
const cordTop = cordLine[0];
const stemTop = stemLine[0] ?? cordTop;
const stemMid = stemLine[Math.floor(stemLine.length / 2)] ?? cordTop;

// Tracts: from each lobe's light through the deep white matter to the brainstem and down to the cord's top.
const tracts = [];
for (const s of [1, -1]) {
  lobeGlow.forEach((g, lobe) => {
    const head = V([s * g[0], g[1], g[2]]);
    const ctrl = [head];
    if (lobe < 4) {
      const capsule = V([s * 0.04, stemTop.y + 0.045, stemTop.z + 0.03]);
      ctrl.push(head.clone().lerp(capsule, 0.55), capsule, stemTop.clone(), stemMid.clone(), cordTop.clone());
    } else {
      const ped = V([s * 0.045, stemMid.y + 0.01, stemMid.z - 0.015]);
      ctrl.push(head.clone().lerp(ped, 0.5), ped, stemMid.clone().lerp(cordTop, 0.4), cordTop.clone());
    }
    tracts.push({ pts: new THREE.CatmullRomCurve3(ctrl).getSpacedPoints(lobe < 4 ? 60 : 36), lobe });
  });
}
const tractLen = tracts.map((t) => arcLengths(t.pts));
const LMAX = Math.max(...tractLen.map((s) => s[s.length - 1]));
tracts.forEach((t, k) => {
  const s = tractLen[k];
  const end = s[s.length - 1];
  addTube(t.pts, 0.004, 5, TRACT - t.lobe, (i) => LMAX - (end - s[i]), 1);
});

// The cord: the model's own line and thickness, as a tube.
const cordS = arcLengths(cordLine);
addTube(cordLine, (i) => cordSlices[i].r / CM, 12, CORD, (i) => LMAX + cordS[i], 1);

// The axis for rooting nerves: the brainstem (paths before LMAX) then the cord (after it).
const stemS = arcLengths([...stemLine, cordTop]);
const stemEnd = stemS[stemS.length - 1];
const axis = [
  ...stemLine.map((p, i) => ({ p, path: LMAX - (stemEnd - stemS[i]) })),
  ...cordLine.map((p, i) => ({ p, path: LMAX + cordS[i] })),
];
function nearestOnAxis(x, y, z) {
  let best = { d: Infinity, path: 0, y: 0 };
  for (let i = 0; i < axis.length - 1; i++) {
    const a = axis[i].p;
    const b = axis[i + 1].p;
    const ab = [b.x - a.x, b.y - a.y, b.z - a.z];
    const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-12;
    const u = clamp01(((x - a.x) * ab[0] + (y - a.y) * ab[1] + (z - a.z) * ab[2]) / l2);
    const q = [a.x + ab[0] * u, a.y + ab[1] * u, a.z + ab[2] * u];
    const d = Math.hypot(x - q[0], y - q[1], z - q[2]);
    if (d < best.d) best = { d, path: axis[i].path + (axis[i + 1].path - axis[i].path) * u, y: q[1] };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Nerves: which of the view's 30 each mesh belongs to.

/** Splits a welded mesh into its connected pieces. */
function pieces(w) {
  const n = w.p.length / 3;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  for (let t = 0; t < w.idx.length; t += 3) {
    const a = find(w.idx[t]);
    parent[find(w.idx[t + 1])] = a;
    parent[find(w.idx[t + 2])] = a;
  }
  const by = new Map();
  for (let t = 0; t < w.idx.length; t += 3) {
    const r = find(w.idx[t]);
    (by.get(r) ?? by.set(r, []).get(r)).push(w.idx[t], w.idx[t + 1], w.idx[t + 2]);
  }
  return [...by.values()].map((idx) => compact(w.p, Uint32Array.from(idx)));
}

const LEVEL_OF = [
  [/Median_nerve/, 0],
  [/Ulnar_nerve/, 1],
  [/Radial_nerve/, 2],
  [/Musculocutaneous_nerve/, 3],
  [/Common_fibular_nerve|Common_peroneal_nerve/, 12],
  [/Sciatic_nerve|Tibial_nerve/, 11],
  [/Femoral_nerve|Saphenous_nerve/, 13],
  [/Obturator_nerve/, 14],
];
const nervePieces = []; // { key, w (cm, welded), name }
for (const [m, w] of welded) {
  if (m.kind === 'cauda') nervePieces.push({ key: 'cauda', w, name: m.name });
  if (m.kind !== 'nerve') continue;
  let mx = 0;
  for (let i = 0; i < w.p.length; i += 3) mx += w.p[i];
  const side = mx >= 0 ? 1 : -1;
  if (/Intercostal_nerves[lr]$/.test(m.path)) {
    // One mesh holds every intercostal nerve on a side: split it, and the seven in the middle of the chest are levels
    // 4 to 10, top down. The rest carry pulses as other nerves.
    const ps = pieces(w).filter((q) => q.idx.length / 3 >= 150);
    const cy = (q) => {
      let s = 0;
      for (let i = 1; i < q.p.length; i += 3) s += q.p[i];
      return s / (q.p.length / 3);
    };
    ps.sort((a, b) => cy(b) - cy(a));
    const first = Math.max(0, Math.floor((ps.length - 7) / 2));
    ps.forEach((q, i) => {
      const level = i >= first && i < first + 7 ? 4 + (i - first) : -1;
      nervePieces.push({ key: level >= 0 ? nerveIndex(level, side) : 'other', w: q, name: `${m.name} #${i + 1}` });
    });
    continue;
  }
  const hit = LEVEL_OF.find(([re]) => re.test(m.path));
  nervePieces.push({ key: hit ? nerveIndex(hit[1], side) : 'other', w, name: m.name });
}

// Decimate each piece, then work out the signal's path along each nerve over a grid of small cells.
const CELL = 0.01;
const groups = new Map(); // key -> [{ s }]
let nerveTrisIn = 0;
let nerveTrisOut = 0;
for (const piece of nervePieces) {
  const s = simplify(transform(piece.w), 0.1, ERR_NERVE, false);
  nerveTrisIn += piece.w.idx.length / 3;
  nerveTrisOut += s.idx.length / 3;
  (groups.get(piece.key) ?? groups.set(piece.key, []).get(piece.key)).push(s);
}

const OFFS = [];
for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) if ((dx || dy || dz) && dx * dx + dy * dy + dz * dz <= 5) OFFS.push([dx, dy, dz]);
const cellKey = (x, y, z) => (x + 2000) * 16777216 + (y + 2000) * 4096 + (z + 2000);

/** Paths along a group of nerve meshes. 'tree' joins every piece into one nerve rooted nearest the axis; 'forest'
 * roots each connected piece on its own. Returns each vertex's path and, for a tree, its main line and branches. */
function nervePaths(parts, mode) {
  const verts = [];
  for (const s of parts) for (let i = 0; i < s.p.length; i += 3) verts.push(s.p[i], s.p[i + 1], s.p[i + 2]);
  const nv = verts.length / 3;
  const cellOfV = new Int32Array(nv);
  const index = new Map();
  const cells = []; // { ix, iy, iz, sum:[x,y,z], n }
  for (let i = 0; i < nv; i++) {
    const ix = Math.floor(verts[i * 3] / CELL);
    const iy = Math.floor(verts[i * 3 + 1] / CELL);
    const iz = Math.floor(verts[i * 3 + 2] / CELL);
    const k = cellKey(ix, iy, iz);
    let c = index.get(k);
    if (c === undefined) {
      c = cells.length;
      index.set(k, c);
      cells.push({ ix, iy, iz, x: 0, y: 0, z: 0, n: 0 });
    }
    const C = cells[c];
    C.x += verts[i * 3];
    C.y += verts[i * 3 + 1];
    C.z += verts[i * 3 + 2];
    C.n++;
    cellOfV[i] = c;
  }
  for (const C of cells) (C.x /= C.n), (C.y /= C.n), (C.z /= C.n);
  const nc = cells.length;
  const nbrs = cells.map((C) => {
    const out = [];
    for (const [dx, dy, dz] of OFFS) {
      const j = index.get(cellKey(C.ix + dx, C.iy + dy, C.iz + dz));
      if (j !== undefined) out.push(j);
    }
    return out;
  });
  const cd = (a, b) => Math.hypot(cells[a].x - cells[b].x, cells[a].y - cells[b].y, cells[a].z - cells[b].z);
  const dist = new Float64Array(nc).fill(Infinity);
  const pred = new Int32Array(nc).fill(-1);
  const heap = new Heap();
  const run = () => {
    while (heap.size) {
      const u = heap.pop();
      for (const w of nbrs[u]) {
        const nd = dist[u] + cd(u, w);
        if (nd < dist[w]) (dist[w] = nd), (pred[w] = u), heap.push(nd, w);
      }
    }
  };
  const axisOf = cells.map((C) => nearestOnAxis(C.x, C.y, C.z));
  const seed = (c) => {
    const a = axisOf[c];
    dist[c] = a.path + a.d;
    heap.push(dist[c], c);
  };
  let root = 0;
  if (mode === 'tree') {
    for (let c = 1; c < nc; c++) if (axisOf[c].d < axisOf[root].d) root = c;
    seed(root);
    run();
    // Pieces that do not touch: join each to the nearest cell already reached, and carry on.
    for (;;) {
      const reached = [];
      const left = [];
      for (let c = 0; c < nc; c++) (dist[c] < Infinity ? reached : left).push(c);
      if (!left.length) break;
      const G = 0.1;
      const grid = new Map();
      for (const c of reached) {
        const k = cellKey(Math.floor(cells[c].x / G), Math.floor(cells[c].y / G), Math.floor(cells[c].z / G));
        (grid.get(k) ?? grid.set(k, []).get(k)).push(c);
      }
      let best = [Infinity, -1, -1];
      for (const u of left) {
        const gx = Math.floor(cells[u].x / G);
        const gy = Math.floor(cells[u].y / G);
        const gz = Math.floor(cells[u].z / G);
        for (let r = 0; r < 40; r++) {
          let found = false;
          for (let dx = -r; dx <= r; dx++)
            for (let dy = -r; dy <= r; dy++)
              for (let dz = -r; dz <= r; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
                for (const c of grid.get(cellKey(gx + dx, gy + dy, gz + dz)) ?? []) {
                  found = true;
                  const d = cd(u, c);
                  if (d < best[0]) best = [d, u, c];
                }
              }
          if (found && r > 0) break;
        }
      }
      if (best[1] < 0) break;
      const [d, u, c] = best;
      dist[u] = dist[c] + d;
      pred[u] = c;
      heap.push(dist[u], u);
      run();
    }
  } else {
    const seen = new Uint8Array(nc);
    for (let c = 0; c < nc; c++) {
      if (seen[c]) continue;
      const comp = [c];
      seen[c] = 1;
      for (let q = 0; q < comp.length; q++) for (const w of nbrs[comp[q]]) if (!seen[w]) (seen[w] = 1), comp.push(w);
      let r = c;
      for (const k of comp) if (axisOf[k].d < axisOf[r].d) r = k;
      seed(r);
    }
    run();
  }
  const path = new Float32Array(nv);
  for (let i = 0; i < nv; i++) path[i] = dist[cellOfV[i]];
  if (mode !== 'tree') return { path };

  // The main line runs from the root to the farthest cell; branches from the next farthest cells back to the tree.
  const covered = new Uint8Array(nc);
  const cover = (c) => {
    covered[c] = 1;
    for (const w of nbrs[c]) covered[w] = 1;
  };
  const trace = (c) => {
    const line = [];
    for (let u = c; u >= 0; u = pred[u]) {
      line.push(u);
      if (covered[u] && line.length > 1) break;
    }
    return line.reverse();
  };
  const order = Array.from({ length: nc }, (_, i) => i).filter((c) => dist[c] < Infinity).sort((a, b) => dist[b] - dist[a]);
  const lines = [];
  const main = trace(order[0]);
  main.forEach(cover);
  lines.push(main);
  for (const c of order) {
    if (lines.length >= 7) break;
    if (covered[c]) continue;
    const line = trace(c);
    line.forEach(cover);
    if (dist[line[line.length - 1]] - dist[line[0]] >= 0.18) lines.push(line);
  }
  const polylines = lines.map((line) => {
    const pts = line.map((c) => ({ x: cells[c].x, y: cells[c].y, z: cells[c].z, path: dist[c] }));
    // Smooth the cell centres into a line along the nerve.
    return pts.map((_, i) => {
      const q = { x: 0, y: 0, z: 0, path: pts[i].path };
      let n = 0;
      for (let j = Math.max(0, i - 3); j <= Math.min(pts.length - 1, i + 3); j++) (q.x += pts[j].x), (q.y += pts[j].y), (q.z += pts[j].z), n++;
      return { x: q.x / n, y: q.y / n, z: q.z / n, path: q.path };
    });
  });
  return { path, root: cells[root], rootAxisY: axisOf[root].y, rootPath: dist[root], polylines };
}

function resample(line, step) {
  const out = [line[0]];
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    let t = step - carry;
    while (t <= l) {
      const u = t / l;
      out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, path: a.path + (b.path - a.path) * u });
      t += step;
    }
    carry = l - (t - step);
  }
  return out;
}

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const slots = Array.from({ length: LEVELS * 2 }, () => []);
const mains = Array.from({ length: LEVELS * 2 }, () => []);
const rootY = Array.from({ length: LEVELS }, () => []);
const addNerveMesh = (s, path, group, tone) => {
  const base = tubes.p.length / 3;
  for (let i = 0; i < s.p.length / 3; i++) {
    tubes.p.push(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]);
    tubes.path.push(path[i]);
    tubes.group.push(group);
    tubes.tone.push(tone);
  }
  for (const v of s.idx) tubes.idx.push(base + v);
  tubes.parts.push([base, tubes.p.length / 3]);
};
for (const [key, parts] of groups) {
  const mode = typeof key === 'number' ? 'tree' : 'forest';
  const res = nervePaths(parts, mode);
  let off = 0;
  const group = typeof key === 'number' ? key : key === 'cauda' ? CAUDA : OTHER;
  const tone = typeof key === 'number' ? 0 : key === 'cauda' ? 1 : 0.55;
  for (const s of parts) {
    const n = s.p.length / 3;
    addNerveMesh(s, res.path.subarray(off, off + n), group, tone);
    off += n;
  }
  if (mode !== 'tree') continue;
  rootY[key >> 1].push(res.rootAxisY);
  // Slots: points along the main line and the branches, about evenly spaced, at most 60 to a nerve.
  const total = res.polylines.reduce((sum, l) => sum + (l[l.length - 1].path - l[0].path), 0);
  const step = Math.max(0.035, total / 60);
  res.polylines.forEach((line, li) => {
    const pts = resample(line, step);
    pts.forEach((q, k) => {
      if (k === 0 || (li === 0 && q.path - res.rootPath < 0.05)) return;
      slots[key].push([r4(q.x), r4(q.y), r4(q.z), r4(q.path), li === 0 ? 1 : 0]);
    });
    if (li === 0) mains[key] = resample(line, 0.04).map((q) => [r4(q.x), r4(q.y), r4(q.z)]);
  });
  slots[key].sort((a, b) => a[3] - b[3]);
}
const levelY = rootY.map((ys) => r4(ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length)));
console.error(`nerves: ${nerveTrisIn} -> ${nerveTrisOut} triangles; tubes ${tubes.p.length / 3} vertices, ${tubes.idx.length / 3} triangles`);
console.error('slots per nerve', slots.map((s) => s.length).join(' '));
console.error('levelY', levelY.join(' '));

// ---------------------------------------------------------------------------------------------------------------
// Framing: the whole figure's box.

const lo = [Infinity, Infinity, Infinity];
const hi = [-Infinity, -Infinity, -Infinity];
for (const P of [brain.p, tubes.p]) for (let i = 0; i < P.length; i += 3) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[i + a])), (hi[a] = Math.max(hi[a], P[i + a]));
const target = [0, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2].map(r4);
const fitH = r4((hi[1] - lo[1]) * 1.04);
const fitW = r4(Math.max(hi[0] - lo[0], hi[2] - lo[2]) * 1.08);
console.error('box', lo.map(r4), hi.map(r4), 'target', target, 'fit', fitH, fitW);

// ---------------------------------------------------------------------------------------------------------------
// Write the GLB: positions quantized (KHR_mesh_quantization), the view's data as small integers, then gzip.

const PATH_SCALE = 1000;
const doc = new Document();
const buf = doc.createBuffer();
doc.createExtension(KHRMeshQuantization).setRequired(true);
const scene = doc.createScene('Neural');
/**
 * Writes a mesh as chunks of at most 65,536 vertices (so indices are 16-bit), each its own node named name.k; the
 * loader joins them again. Positions are 16-bit, scaled to each chunk's box by its node (KHR_mesh_quantization) and
 * rounded to steps of at most `step` scene units.
 */
function addChunks(name, acc, attrs, step) {
  const P = acc.p;
  const I = acc.idx;
  let pos = 0;
  const ranges = [];
  for (const [v0, v1] of acc.parts) {
    const i0 = pos;
    while (pos < I.length && I[pos] >= v0 && I[pos] < v1) pos++;
    ranges.push([v0, v1, i0, pos]);
  }
  if (pos !== I.length) throw new Error(`${name}: indices out of their parts`);
  const chunks = [];
  for (const r of ranges) {
    const cur = chunks[chunks.length - 1];
    if (!cur || r[1] - cur[0] > 65535) chunks.push([...r]);
    else (cur[1] = r[1]), (cur[3] = r[3]);
  }
  chunks.forEach(([v0, v1, i0, i1], k) => {
    const n = v1 - v0;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = v0; i < v1; i++) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[i * 3 + a])), (hi[a] = Math.max(hi[a], P[i * 3 + a]));
    const centre = lo.map((v, a) => (v + hi[a]) / 2);
    const half = lo.map((v, a) => Math.max(1e-6, (hi[a] - v) / 2));
    const snap = half.map((h) => 2 ** Math.max(0, Math.floor(Math.log2((step * 32767) / h))));
    const q = new Int16Array(n * 3);
    for (let i = 0; i < n; i++)
      for (let a = 0; a < 3; a++) {
        const v = ((P[(v0 + i) * 3 + a] - centre[a]) / half[a]) * 32767;
        q[i * 3 + a] = Math.max(-32767, Math.min(32767, Math.round(v / snap[a]) * snap[a]));
      }
    const idx = n > 65536 ? new Uint32Array(i1 - i0) : new Uint16Array(i1 - i0);
    for (let j = i0; j < i1; j++) idx[j - i0] = I[j] - v0;
    const prim = doc
      .createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(q).setNormalized(true).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(buf));
    for (const [key, type, make] of attrs) prim.setAttribute(key, doc.createAccessor().setType(type).setArray(make(v0, v1)).setNormalized(type === 'VEC4').setBuffer(buf));
    const node = doc.createNode(`${name}.${k}`).setMesh(doc.createMesh(`${name}.${k}`).addPrimitive(prim)).setTranslation(centre).setScale(half);
    scene.addChild(node);
  });
  return chunks.length;
}
const u8 = (arr, v0, v1) => Uint8Array.from(arr.slice(v0 * 4, v1 * 4), (v) => Math.round(clamp01(v) * 255));
const brainChunks = addChunks(
  'brain',
  brain,
  [
    ['_INFO', 'VEC4', (v0, v1) => u8(brain.info, v0, v1)],
    ['_LOBE', 'VEC4', (v0, v1) => u8(brain.lobe, v0, v1)],
  ],
  STEP_BRAIN,
);
const nerveChunks = addChunks(
  'nerves',
  tubes,
  [
    [
      '_NERVE',
      'VEC2',
      (v0, v1) => {
        const d = new Uint16Array((v1 - v0) * 2);
        for (let i = v0; i < v1; i++) {
          d[(i - v0) * 2] = Math.min(65535, Math.round(tubes.path[i] * PATH_SCALE));
          d[(i - v0) * 2 + 1] = tubes.group[i] + 64 + 256 * Math.round(tubes.tone[i] * 255);
        }
        return d;
      },
    ],
  ],
  STEP_NERVE,
);
console.error('chunks', brainChunks, nerveChunks);
const asset = doc.getRoot().getAsset();
asset.copyright =
  'Z-Anatomy (https://www.z-anatomy.com), CC BY-SA 4.0. Adapted for Skeinwise: parts removed, decimated, regrouped.';
doc.getRoot().setExtras({
  skeinwiseNeural: 1,
  source: 'Z-Anatomy NervousSystem100.fbx (github.com/LluisV/Z-Anatomy, branch PC-Version)',
  licence: 'CC BY-SA 4.0',
  pathScale: PATH_SCALE,
  groupOffset: 64,
  toneShift: 8,
  haloInflate: HALO_INFLATE,
  codes: { CORD, CAUDA, OTHER, TRACT },
  levelY,
  cordTop: [cordTop.x, cordTop.y, cordTop.z].map(r4),
  target,
  fitH,
  fitW,
  lobeGlow: lobeGlow.map((g) => g.map(r4)),
  areaAt: areaAt.map((g) => g.map(r4)),
  slots: slots.map((s) => s.flat()),
  mains: mains.map((m) => m.flat()),
});

await MeshoptEncoder.ready;
await doc.transform(reorder({ encoder: MeshoptEncoder, target: 'size' }));
const io = new NodeIO()
  .setVertexLayout(VertexLayout.SEPARATE)
  .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
// For comparison only: the same GLB without meshopt compression.
const glbPlain = await io.writeBinary(doc);
// Shipped: every buffer view meshopt-coded as it is (no further quantizing or filters), then gzipped. The app decodes
// it with meshoptimizer's plain-JavaScript reference decoder, since the page's CSP allows no WebAssembly.
doc
  .createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const glb = await io.writeBinary(doc);
const gz = gzipSync(glb, { level: 9 });
writeFileSync(join(outDir, 'nervous-system.glb'), glb);
writeFileSync(join(outDir, 'nervous-system.glb.gz'), gz);
const report = {
  triangles: { brain: brain.idx.length / 3, nerves: tubes.idx.length / 3 },
  vertices: { brain: brainVerts, nerves: tubes.p.length / 3 },
  bytes: { plain: glbPlain.length, plainGzip: gzipSync(glbPlain, { level: 9 }).length, glb: glb.length, gzip: gz.length },
  decimation: { ...parcelStats, nerves: [nerveTrisIn, nerveTrisOut] },
  dropped: Object.fromEntries(dropped),
  ms: Date.now() - t0,
};
writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
