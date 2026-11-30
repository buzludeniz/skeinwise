// The Neural view's Z-Anatomy figure (web/public/models/nervous-system.glb.gz, read by web/src/neural/anatomy.ts and
// glb.ts): the shipped file reads into a whole figure, with every nerve the view names and the parts it needs, and the
// reader refuses what is not that file rather than guess. Its licence file sits beside it and says what was changed.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { figureFromBytes } from '../../web/src/neural/anatomy.ts';
import { readGlb } from '../../web/src/neural/glb.ts';

const DIR = join(import.meta.dirname, '../../web/public/models');
const FILE = join(DIR, 'nervous-system.glb.gz');
const CORD = -1;

describe('the Z-Anatomy figure', () => {
  it('ships gzipped and under the package limit of 1 MB a file', () => {
    const bytes = readFileSync(FILE);
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect(statSync(FILE).size).toBeLessThan(1_000_000);
  });

  it('reads into a whole figure: brain, nerves, the 30 named nerves, the lobes and the framing', async () => {
    const fig = await figureFromBytes(new Uint8Array(readFileSync(FILE)));
    expect(fig.kind).toBe('z-anatomy');
    const brainTris = fig.brain.index!.count / 3;
    expect(brainTris).toBeGreaterThan(100_000);
    expect(fig.brain.getAttribute('aInfo').itemSize).toBe(4);
    expect(fig.brain.getAttribute('aLobe').itemSize).toBe(4);
    // Every vertex belongs to a part: 0 cerebrum, 1 cerebellum, 2 stem; all three are there.
    const info = fig.brain.getAttribute('aInfo').array;
    const parts = new Set<number>();
    for (let i = 2; i < info.length; i += 4) parts.add(info[i]!);
    expect([...parts].sort()).toEqual([0, 1, 2]);

    expect(fig.tubes.n).toBeGreaterThan(50_000);
    const groups = new Set(Array.from(fig.tubes.group));
    for (let g = 0; g < 30; g++) expect(groups.has(g), `nerve ${g}`).toBe(true);
    expect(groups.has(CORD)).toBe(true);
    expect(fig.halos).toBe(fig.tubes);
    expect(fig.haloInflate).toBeGreaterThan(0);

    expect(fig.slots).toHaveLength(30);
    for (const s of fig.slots) expect(s.length).toBeGreaterThan(0);
    expect(fig.mains).toHaveLength(30);
    expect(fig.areaAt).toHaveLength(5);
    expect(fig.lobeGlow).toHaveLength(5);
    expect(fig.fitH).toBeGreaterThan(0);
    expect(fig.fitW).toBeGreaterThan(0);
    for (let l = 0; l < 15; l++) expect(Number.isFinite(fig.levelY(l))).toBe(true);
    const geo = fig.tubes.geometry();
    expect(geo.getAttribute('aPath').count).toBe(fig.tubes.n);
    expect(geo.index!.count % 3).toBe(0);
  });

  it('refuses bytes that are not a GLB, such as the page the server answers an unknown path with', async () => {
    await expect(figureFromBytes(new TextEncoder().encode('<!doctype html><title>Skeinwise</title>'))).rejects.toThrow(/not a glTF 2 binary/);
    expect(() => readGlb(new Uint8Array(40))).toThrow(/nervous-system\.glb/);
  });

  it('has its licence beside it: Z-Anatomy, CC BY-SA 4.0, and what was changed', () => {
    const text = readFileSync(join(DIR, 'LICENSE.txt'), 'utf8');
    expect(text).toContain('Z-Anatomy');
    expect(text).toContain('https://www.z-anatomy.com');
    expect(text).toContain('https://creativecommons.org/licenses/by-sa/4.0/');
    for (const change of ['Parts removed', 'Decimated', 'Regrouped']) expect(text).toContain(change);
  });
});
