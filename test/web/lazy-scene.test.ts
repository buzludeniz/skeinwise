// three.js and the scene load on first use, in their own chunk, so the app's first load stays small (LS-16).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = `${dir}/${name}`; // '/' on every OS, as the paths these tests expect
    return statSync(join(ROOT, path)).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const sources = files('web/src').map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }));

describe('the lazy scene', () => {
  it('imports three.js only in the scenes', () => {
    const users = sources.filter((s) => /from 'three'|import\('three'\)/.test(s.text)).map((s) => s.file);
    expect(users).toEqual([
      'web/src/brain/scene.ts',
      'web/src/galaxy/scene.ts',
      'web/src/neural/anatomy.ts',
      'web/src/neural/scene.ts',
      'web/src/neural/shape.ts',
    ]);
  });

  it('uses only the two three.js addons, and only in the 3D scenes', () => {
    const addons = sources.flatMap((s) => [...s.text.matchAll(/from '(three\/[^']+)'/g)].map((m) => `${s.file}: ${m[1]}`));
    expect(addons).toEqual([
      'web/src/galaxy/scene.ts: three/examples/jsm/controls/OrbitControls.js',
      'web/src/neural/scene.ts: three/examples/jsm/controls/OrbitControls.js',
      'web/src/neural/shape.ts: three/examples/jsm/utils/BufferGeometryUtils.js',
    ]);
  });

  it('reaches each scene only through a dynamic import or a type import', () => {
    const statics = sources
      .filter((s) => /^import (?!type )[^;]*from '[./]*((brain|neural|galaxy)\/)?(scene|shape)\.ts';/m.test(s.text))
      .map((s) => s.file);
    expect(statics).toEqual(['web/src/neural/scene.ts']); // the Neural scene's own figure, in its chunk
    const dynamic = sources.filter((s) => /import\('[./]*((brain|neural|galaxy)\/)?scene\.ts'\)/.test(s.text)).map((s) => s.file);
    expect(dynamic).toEqual(['web/src/brain/useBrain.ts', 'web/src/views/GalaxyView.tsx', 'web/src/views/NeuralView.tsx']);
  });

  it('keeps Vite’s chunk warning at its default', () => {
    expect(readFileSync(join(ROOT, 'web/vite.config.ts'), 'utf8')).not.toContain('chunkSizeWarningLimit');
  });
});
