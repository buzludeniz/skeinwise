// The notices file for the packages the page bundles (release/third-party.ts): which module ids name a package, which
// file holds its licence, and what the build plugin writes to dist/web.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { LICENSES_FILE, notice, noticesFile, packageRoot, thirdPartyLicenses, vendoredNotices } from '../release/third-party.ts';

const root = join(import.meta.dirname, '..');

/** A package folder with this package.json and these files, in a fresh node_modules that goes when the test ends. */
function fakePackage(name: string, version: string, files: Record<string, string>, license = 'MIT'): string {
  const temp = mkdtempSync(join(tmpdir(), 'skw-licences-'));
  onTestFinished(() => rmSync(temp, { recursive: true, force: true }));
  const dir = join(temp, 'node_modules', ...name.split('/'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, license }));
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
}

describe('packageRoot', () => {
  it('finds the package folder in a pnpm layout, a flat one and a scoped name', () => {
    const pnpm = '/w/node_modules/.pnpm/three@0.187.0/node_modules/three/build/three.core.js';
    expect(packageRoot(pnpm)).toBe('/w/node_modules/.pnpm/three@0.187.0/node_modules/three');
    expect(packageRoot('/w/node_modules/preact/hooks/dist/hooks.mjs')).toBe('/w/node_modules/preact');
    expect(packageRoot('/w/node_modules/@scope/pkg/dist/x.js')).toBe('/w/node_modules/@scope/pkg');
  });

  it("drops a query and reads a Windows path's backslashes", () => {
    expect(packageRoot('/w/node_modules/preact/dist/preact.mjs?v=1')).toBe('/w/node_modules/preact');
    expect(packageRoot('C:\\w\\node_modules\\preact\\dist\\preact.mjs')).toBe('C:/w/node_modules/preact');
  });

  it("is null for the page's own code and Vite's virtual modules", () => {
    expect(packageRoot('/w/web/src/main.tsx')).toBeNull();
    expect(packageRoot('\0vite/preload-helper.js')).toBeNull();
    expect(packageRoot('/w/node_modules/@scope')).toBeNull();
  });
});

describe('notice', () => {
  it('reads the licence file, whatever its usual name', () => {
    expect(notice(fakePackage('a', '1.0.0', { LICENSE: 'A licence\n' })).text).toBe('A licence');
    expect(notice(fakePackage('b', '2.0.0', { 'LICENSE.md': 'B licence' })).text).toBe('B licence');
    expect(notice(fakePackage('c', '3.0.0', { 'license.txt': 'C licence' }, 'ISC'))).toEqual({
      name: 'c',
      version: '3.0.0',
      license: 'ISC',
      text: 'C licence',
    });
  });

  it('throws when a package has no licence file, rather than ship without its notice', () => {
    expect(() => notice(fakePackage('bare', '1.0.0', { 'README.md': 'no licence here' }))).toThrow(/bare 1\.0\.0 has no licence file/);
  });
});

describe('noticesFile', () => {
  it('lists each package once, by name, with its licence text', () => {
    const z = fakePackage('zed', '1.0.0', { LICENSE: 'Zed licence' });
    const a = fakePackage('@scope/alpha', '0.1.0', { LICENSE: 'Alpha licence' }, 'ISC');
    const text = noticesFile([`${z}/dist/one.js`, `${z}/dist/two.js`, `${a}/index.js`, '/w/web/src/main.tsx']);
    expect(text.match(/^zed 1\.0\.0 \(MIT\)$/gm)).toHaveLength(1);
    expect(text.indexOf('@scope/alpha 0.1.0 (ISC)')).toBeLessThan(text.indexOf('zed 1.0.0 (MIT)'));
    expect(text).toContain('Alpha licence');
    expect(text).toContain('Zed licence');
  });

  it("holds the real notices of three.js, Preact and Lucide from this checkout's packages", () => {
    const require = createRequire(join(root, 'package.json'));
    const ids = ['three', 'preact', 'lucide-preact'].map((p) => require.resolve(p));
    const text = noticesFile(ids);
    expect(text).toContain('Copyright © 2010-2026 three.js authors');
    expect(text).toMatch(/^preact \d+\.\d+\.\d+ \(MIT\)$/m);
    expect(text).toMatch(/^lucide-preact \d+\.\d+\.\d+ \(ISC\)$/m);
    expect(text).toContain('Lucide Icons and Contributors');
    expect(text).toContain('Permission is hereby granted, free of charge');
  });
});

describe('the build plugin', () => {
  it("writes the notices for the modules in the bundle's chunks to dist/web, and skips its other files", () => {
    const pkg = fakePackage('lib', '1.2.3', { LICENSE: 'Lib licence' });
    const emitted: { type: string; fileName: string; source: string }[] = [];
    const plugin = thirdPartyLicenses();
    const bundle = {
      'assets/index.js': { type: 'chunk', moduleIds: ['/w/web/src/main.tsx', `${pkg}/index.js`] },
      'assets/index.css': { type: 'asset' },
    };
    const generate = plugin.generateBundle as (this: unknown, options: unknown, bundle: unknown) => void;
    generate.call({ emitFile: (f: (typeof emitted)[number]) => emitted.push(f) }, {}, bundle);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.fileName).toBe(LICENSES_FILE);
    expect(emitted[0]?.type).toBe('asset');
    expect(emitted[0]?.source).toContain('lib 1.2.3 (MIT)\n\nLib licence');
  });

  it('adds what comes from no package: the copied meshopt decoder and the Z-Anatomy model, after the packages', () => {
    const emitted: { source: string }[] = [];
    const generate = thirdPartyLicenses().generateBundle as (this: unknown, options: unknown, bundle: unknown) => void;
    const pkg = fakePackage('lib', '1.2.3', { LICENSE: 'Lib licence' });
    generate.call({ emitFile: (f: (typeof emitted)[number]) => emitted.push(f) }, {}, { 'a.js': { type: 'chunk', moduleIds: [`${pkg}/index.js`] } });
    const text = emitted[0]!.source;
    expect(text.indexOf('lib 1.2.3 (MIT)')).toBeLessThan(text.indexOf('The page also ships these'));
    expect(text).toContain('meshoptimizer reference decoder (web/src/neural/vendor/meshopt-decoder.js), 1.3.0 (MIT)');
    expect(text).toContain('Copyright (c) 2016-2026 Arseny Kapoulkine');
    expect(text).toContain('(models/nervous-system.glb.gz), Skeinwise adaptation (CC BY-SA 4.0)');
    expect(text).toContain('https://www.z-anatomy.com');
    expect(text).toContain('https://creativecommons.org/licenses/by-sa/4.0/');
    expect(vendoredNotices().map((n) => n.license)).toEqual(['MIT', 'CC BY-SA 4.0']);
  });

  it('runs only in the build, and the page build uses it', () => {
    expect(thirdPartyLicenses().apply).toBe('build');
    expect(readFileSync(join(root, 'web', 'vite.config.ts'), 'utf8')).toContain('plugins: [thirdPartyLicenses()]');
  });
});
