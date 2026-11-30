// The Neural view's figure from the Z-Anatomy nervous system (CC BY-SA 4.0, https://www.z-anatomy.com), adapted for
// Skeinwise: parts removed, decimated, regrouped (public/models/LICENSE.txt says how). The converter
// (docs/design/zanatomy/convert.mjs) writes it as one gzipped GLB; this turns it into the same Figure the built one is,
// so the scene draws either the same way. Brain: the cortex's gyri and sulci grouped into the view's lobes, the
// cerebellum and the stem. Nerves: the model's own nerves, each mapped to one of the view's 30 (or none), with the cord
// and the tracts from each lobe added as tubes, all carrying the distance a pulse runs along them.

import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { readGlb, unpack, type GlbAttribute, type GlbMesh } from './glb.ts';
import type { Figure, Slot, TubeSet } from './shape.ts';

/** Where the page fetches the model from (web/public/models, copied to dist/web/models by the build). */
export const ANATOMY_URL = '/models/nervous-system.glb.gz';

interface Extras {
  skeinwiseNeural: number;
  pathScale: number;
  groupOffset: number;
  toneShift: number;
  haloInflate: number;
  levelY: number[];
  cordTop: number[];
  target: number[];
  fitH: number;
  fitW: number;
  lobeGlow: number[][];
  areaAt: number[][];
  slots: number[][];
  mains: number[][];
}

/** How much larger the built figure's brain is drawn than a real one: see aRef below. */
const REF_SCALE = 4;
const LEVELS = 15;
const NERVES = 30;
const LOBES = 5;

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(`nervous-system.glb: ${why}`);
}

const nums = (a: unknown, n?: number): a is number[] => Array.isArray(a) && (n === undefined || a.length === n) && a.every((v) => Number.isFinite(v));

function extrasOf(raw: Record<string, unknown>): Extras {
  const e = raw as unknown as Extras;
  check(e.skeinwiseNeural === 1, 'not written for the Neural view');
  check(nums(e.levelY, LEVELS) && nums(e.cordTop, 3) && nums(e.target, 3), 'levels, cord top or target');
  check(Number.isFinite(e.fitH) && Number.isFinite(e.fitW) && Number.isFinite(e.haloInflate) && e.pathScale > 0, 'framing');
  check(Array.isArray(e.lobeGlow) && e.lobeGlow.length === LOBES && e.lobeGlow.every((g) => nums(g, 4)), 'lobe glows');
  check(Array.isArray(e.areaAt) && e.areaAt.length === LOBES && e.areaAt.every((g) => nums(g, 3)), 'area points');
  check(Array.isArray(e.slots) && e.slots.length === NERVES && e.slots.every((s) => nums(s) && s.length % 5 === 0 && s.length > 0), 'slots');
  check(Array.isArray(e.mains) && e.mains.length === NERVES && e.mains.every((m) => nums(m) && m.length % 3 === 0 && m.length >= 6), 'main branches');
  return e;
}

/** The chunks named `name.k`, joined: positions in scene units, indices offset to match. */
function join(meshes: GlbMesh[], name: string, extra: string[]) {
  const parts = meshes.filter((m) => m.name.startsWith(`${name}.`));
  check(parts.length > 0, `no ${name}`);
  let n = 0;
  let ni = 0;
  for (const m of parts) {
    const p = m.attributes.POSITION;
    check(p && p.size === 3, `${m.name} has no positions`);
    for (const key of extra) check(m.attributes[key]?.count === p.count, `${m.name} has no ${key}`);
    n += p.count;
    ni += m.indices.length;
  }
  const pos = new Float32Array(n * 3);
  const idx = new Uint32Array(ni);
  let base = 0;
  let at = 0;
  for (const m of parts) {
    const p = m.attributes.POSITION!;
    for (let i = 0; i < p.count; i++)
      for (let a = 0; a < 3; a++) pos[(base + i) * 3 + a] = m.translation[a]! + m.scale[a]! * unpack(p, i * 3 + a);
    for (let k = 0; k < m.indices.length; k++) {
      const v = m.indices[k]!;
      check(v < p.count, `${m.name} has an index out of range`);
      idx[at + k] = base + v;
    }
    at += m.indices.length;
    base += p.count;
  }
  return { n, pos, idx, parts };
}

/** Reads one attribute of the joined chunks as floats, through `f` (raw stored value, item, component). */
function gather(j: ReturnType<typeof join>, key: string, f: (a: GlbAttribute, i: number) => number): Float32Array {
  const size = j.parts[0]!.attributes[key]!.size;
  const out = new Float32Array(j.n * size);
  let base = 0;
  for (const m of j.parts) {
    const a = m.attributes[key]!;
    for (let i = 0; i < a.count * size; i++) out[base * size + i] = f(a, i);
    base += a.count;
  }
  return out;
}

class ModelTubes implements TubeSet {
  readonly pos: Float32Array;
  readonly nrm: Float32Array;
  readonly path: Float32Array;
  readonly tone: Float32Array;
  readonly group: Int16Array;
  readonly idx: Uint32Array;
  constructor(a: { pos: Float32Array; nrm: Float32Array; path: Float32Array; tone: Float32Array; group: Int16Array; idx: Uint32Array }) {
    this.pos = a.pos;
    this.nrm = a.nrm;
    this.path = a.path;
    this.tone = a.tone;
    this.group = a.group;
    this.idx = a.idx;
  }
  get n(): number {
    return this.group.length;
  }
  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new BufferAttribute(this.nrm, 3));
    g.setAttribute('aLit', new BufferAttribute(new Float32Array(this.n), 1));
    g.setAttribute('aPath', new BufferAttribute(this.path, 1));
    g.setAttribute('aTone', new BufferAttribute(this.tone, 1));
    g.setIndex(new BufferAttribute(this.idx, 1));
    return g;
  }
}

/** Builds the figure from the GLB's bytes (gzipped or not). Throws when they are not the model it expects. */
export async function figureFromBytes(bytes: Uint8Array): Promise<Figure> {
  const t0 = performance.now();
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const glb = readGlb(bytes);
  const e = extrasOf(glb.extras);

  // The brain: aInfo is (distance to its part's border, 0..1 over 6 cm; 1 on a sulcus; part 0 cerebrum, 1 cerebellum,
  // 2 stem; 1 on the great sulci), aLobe the lobe it belongs to. Its surface is its own reference, with no fold noise.
  const b = join(glb.meshes, 'brain', ['_INFO', '_LOBE']);
  const brain = new BufferGeometry();
  const bpos = new BufferAttribute(b.pos, 3);
  brain.setAttribute('position', bpos);
  // aRef is the surface the cortex's waves of light are laid on. The shader sizes them for the built figure's brain,
  // which is drawn about four times a real one's size, so the true-size brain's surface is scaled up for them (the
  // brain's centre is the origin) and the waves keep their size on the cortex.
  brain.setAttribute('aRef', new BufferAttribute(b.pos.map((x) => x * REF_SCALE), 3));
  brain.setAttribute('aWarp', bpos);
  brain.setAttribute(
    'aInfo',
    new BufferAttribute(
      gather(b, '_INFO', (a, i) => (i % 4 === 2 ? Math.round(unpack(a, i) * 2) : unpack(a, i))),
      4,
    ),
  );
  brain.setAttribute('aLobe', new BufferAttribute(gather(b, '_LOBE', unpack), 4));
  brain.setIndex(new BufferAttribute(b.idx, 1));
  brain.computeVertexNormals();

  // The nerves, cord and tracts: _NERVE is (path × pathScale, group + groupOffset + tone × 255 << toneShift).
  const t = join(glb.meshes, 'nerves', ['_NERVE']);
  const path = new Float32Array(t.n);
  const tone = new Float32Array(t.n);
  const group = new Int16Array(t.n);
  const raw = gather(t, '_NERVE', (a, i) => a.array[i]!);
  for (let i = 0; i < t.n; i++) {
    path[i] = raw[i * 2]! / e.pathScale;
    const g = raw[i * 2 + 1]!;
    group[i] = (g & ((1 << e.toneShift) - 1)) - e.groupOffset;
    tone[i] = (g >> e.toneShift) / 255;
  }
  const tg = new BufferGeometry();
  tg.setAttribute('position', new BufferAttribute(t.pos, 3));
  tg.setIndex(new BufferAttribute(t.idx, 1));
  tg.computeVertexNormals();
  const nrm = (tg.getAttribute('normal') as BufferAttribute).array as Float32Array;
  const tubes = new ModelTubes({ pos: t.pos, nrm, path, tone, group, idx: t.idx });
  tg.dispose();

  const v = (a: ArrayLike<number>, k = 0) => new Vector3(a[k]!, a[k + 1]!, a[k + 2]!);
  const slots: Slot[][] = e.slots.map((s) => {
    const list: Slot[] = [];
    for (let k = 0; k < s.length; k += 5) list.push({ p: v(s, k), path: s[k + 3]!, main: s[k + 4]! > 0.5 });
    return list;
  });
  const mains = e.mains.map((m) => Array.from({ length: m.length / 3 }, (_, k) => v(m, k * 3)));
  const outline: Vector3[] = [];
  for (let i = 0, step = Math.max(1, Math.floor(b.n / 400)); i < b.n; i += step) outline.push(v(b.pos, i * 3));

  return {
    kind: 'z-anatomy',
    brain,
    tubes,
    halos: tubes,
    haloInflate: e.haloInflate,
    slots,
    mains,
    outline,
    cordTop: v(e.cordTop),
    levelY: (i) => e.levelY[i] ?? e.levelY[e.levelY.length - 1]!,
    areaAt: e.areaAt.map((a) => [a[0]!, a[1]!, a[2]!]),
    lobeGlow: e.lobeGlow.map((g) => [g[0]!, g[1]!, g[2]!, g[3]!]),
    target: v(e.target),
    fitH: e.fitH,
    fitW: e.fitW,
    genMs: performance.now() - t0,
  };
}

/** Fetches the model and builds the figure from it. Throws when it cannot be had. */
export async function loadAnatomy(url = ANATOMY_URL): Promise<Figure> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`nervous-system.glb: ${res.status}`);
  return figureFromBytes(new Uint8Array(await res.arrayBuffer()));
}
