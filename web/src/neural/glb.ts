// A small reader for the one GLB the Neural view loads (public/models/nervous-system.glb.gz): its JSON, its buffer views
// (meshopt-coded ones decoded with meshoptimizer's plain-JavaScript decoder), and each node's mesh as plain arrays. It
// reads what the converter writes (docs/design/zanatomy/convert.mjs) and refuses what it does not know, rather than
// guess: one buffer in the BIN chunk, triangles, no sparse accessors, no node hierarchy.

import { MeshoptDecoder } from './vendor/meshopt-decoder.js';

type Typed = Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array;

export interface GlbAttribute {
  /** The values as stored, one item after another (no stride). */
  array: Typed;
  /** Values per item: 1 for SCALAR, 2 for VEC2 and so on. */
  size: number;
  count: number;
  normalized: boolean;
}

export interface GlbMesh {
  /** The node's name (the converter names its chunks brain.0, brain.1, nerves.0 ...). */
  name: string;
  translation: [number, number, number];
  scale: [number, number, number];
  attributes: Record<string, GlbAttribute>;
  indices: Uint16Array | Uint32Array;
}

export interface Glb {
  meshes: GlbMesh[];
  extras: Record<string, unknown>;
  copyright: string;
}

interface Json {
  asset?: { copyright?: string; version?: string };
  extensionsRequired?: string[];
  extras?: Record<string, unknown>;
  buffers?: { byteLength: number; uri?: string; extensions?: Record<string, { fallback?: boolean }> }[];
  bufferViews?: {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
    extensions?: { EXT_meshopt_compression?: { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string } };
  }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; sparse?: unknown }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  nodes?: { name?: string; mesh?: number; translation?: number[]; scale?: number[]; rotation?: number[]; matrix?: number[]; children?: number[] }[];
}

const KNOWN = new Set(['KHR_mesh_quantization', 'EXT_meshopt_compression']);
const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const COMPONENTS: Record<number, { bytes: number; make: (n: number) => Typed }> = {
  5120: { bytes: 1, make: (n) => new Int8Array(n) },
  5121: { bytes: 1, make: (n) => new Uint8Array(n) },
  5122: { bytes: 2, make: (n) => new Int16Array(n) },
  5123: { bytes: 2, make: (n) => new Uint16Array(n) },
  5125: { bytes: 4, make: (n) => new Uint32Array(n) },
  5126: { bytes: 4, make: (n) => new Float32Array(n) },
};

function fail(why: string): never {
  throw new Error(`nervous-system.glb: ${why}`);
}

/** Reads a GLB file's bytes. Throws on anything it does not expect. */
export function readGlb(bytes: Uint8Array): Glb {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(4, true) !== 2) fail('not a glTF 2 binary');
  const length = Math.min(dv.getUint32(8, true), bytes.byteLength);
  let json: Json | null = null;
  let bin: Uint8Array | null = null;
  for (let at = 12; at + 8 <= length; ) {
    const size = dv.getUint32(at, true);
    const type = dv.getUint32(at + 4, true);
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as Json;
    else if (type === 0x004e4942) bin = body;
    at += 8 + size;
  }
  if (!json || !bin) fail('no JSON or BIN chunk');
  for (const e of json.extensionsRequired ?? []) if (!KNOWN.has(e)) fail(`needs ${e}`);

  // Buffer 0 is the BIN chunk; a meshopt fallback buffer has no bytes of its own and is never read.
  const buffers = (json.buffers ?? []).map((b, i) => (i === 0 && b.uri === undefined ? bin : null));
  const views = new Map<number, { data: Uint8Array; stride: number }>();
  const view = (i: number) => {
    const known = views.get(i);
    if (known) return known;
    const v = json.bufferViews?.[i] ?? fail(`no buffer view ${i}`);
    const m = v.extensions?.EXT_meshopt_compression;
    let data: Uint8Array;
    if (m) {
      const src = buffers[m.buffer] ?? fail(`meshopt buffer ${m.buffer} has no bytes`);
      const off = m.byteOffset ?? 0;
      data = new Uint8Array(m.count * m.byteStride);
      MeshoptDecoder.decodeGltfBuffer(data, m.count, m.byteStride, src.subarray(off, off + m.byteLength), m.mode, m.filter);
    } else {
      const src = buffers[v.buffer] ?? fail(`buffer ${v.buffer} has no bytes`);
      const off = v.byteOffset ?? 0;
      data = src.subarray(off, off + v.byteLength);
    }
    const made = { data, stride: v.byteStride ?? 0 };
    views.set(i, made);
    return made;
  };
  const accessor = (i: number): GlbAttribute => {
    const a = json.accessors?.[i] ?? fail(`no accessor ${i}`);
    if (a.sparse || a.bufferView === undefined) fail('sparse or empty accessors');
    const c = COMPONENTS[a.componentType] ?? fail(`component type ${a.componentType}`);
    const size = SIZES[a.type] ?? fail(`accessor type ${a.type}`);
    const { data, stride } = view(a.bufferView);
    const itemBytes = size * c.bytes;
    const step = stride || itemBytes;
    const out = c.make(a.count * size);
    const outBytes = new Uint8Array(out.buffer);
    const base = a.byteOffset ?? 0;
    if (base + (a.count - 1) * step + itemBytes > data.byteLength) fail(`accessor ${i} runs past its view`);
    for (let k = 0; k < a.count; k++) outBytes.set(data.subarray(base + k * step, base + k * step + itemBytes), k * itemBytes);
    return { array: out, size, count: a.count, normalized: !!a.normalized };
  };

  const meshes: GlbMesh[] = [];
  for (const node of json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    if (node.children?.length || node.matrix || node.rotation) fail('nested or rotated nodes');
    const mesh = json.meshes?.[node.mesh] ?? fail(`no mesh ${node.mesh}`);
    for (const p of mesh.primitives) {
      if ((p.mode ?? 4) !== 4 || p.indices === undefined) fail('a primitive that is not indexed triangles');
      const attributes: Record<string, GlbAttribute> = {};
      for (const [key, idx] of Object.entries(p.attributes)) attributes[key] = accessor(idx);
      const ind = accessor(p.indices).array;
      if (!(ind instanceof Uint16Array || ind instanceof Uint32Array)) fail('indices that are not 16 or 32 bit');
      const t = node.translation ?? [0, 0, 0];
      const s = node.scale ?? [1, 1, 1];
      meshes.push({ name: node.name ?? '', translation: [t[0]!, t[1]!, t[2]!], scale: [s[0]!, s[1]!, s[2]!], attributes, indices: ind });
    }
  }
  return { meshes, extras: json.extras ?? {}, copyright: json.asset?.copyright ?? '' };
}

/** A normalized integer's value as the GPU reads it (KHR_mesh_quantization's rules). */
export function unpack(a: GlbAttribute, i: number): number {
  const v = a.array[i]!;
  if (!a.normalized) return v;
  if (a.array instanceof Int8Array) return Math.max(v / 127, -1);
  if (a.array instanceof Uint8Array) return v / 255;
  if (a.array instanceof Int16Array) return Math.max(v / 32767, -1);
  if (a.array instanceof Uint16Array) return v / 65535;
  return v;
}
