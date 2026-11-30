// The licences of the packages the page bundles (three.js, Preact, Lucide), written to dist/web beside the page. Vite
// drops every comment when it minifies, licence headers included, so the built page carries no notice of its own. The
// MIT and ISC licences ask that their copyright and permission notice go with every copy, and the npm package is one.
// Two things come from no package and are listed after them: meshoptimizer's decoder, copied into web/src/neural/vendor,
// and the Neural view's figure, adapted from the Z-Anatomy model (CC BY-SA 4.0), whose own notice sits beside it in
// dist/web/models.
// web/vite.config.ts runs this as a build plugin, and the package check (pack-check.ts) refuses a package without it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/** The file in dist/web that holds the notices. */
export const LICENSES_FILE = 'third-party-licenses.txt';

const NODE_MODULES = '/node_modules/';
const LICENCE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;

/** The folder of the package a bundled module comes from, or null when the module is the page's own or Vite's. */
export function packageRoot(id: string): string | null {
  const path = id.replace(/\\/g, '/').replace(/\?.*$/, '');
  if (path.startsWith('\0')) return null;
  const at = path.lastIndexOf(NODE_MODULES);
  if (at < 0) return null;
  const rest = path.slice(at + NODE_MODULES.length).split('/');
  const parts = rest[0]?.startsWith('@') ? 2 : 1; // a scoped name is two folders, @scope/name
  const name = rest.slice(0, parts);
  if (name.length < parts || !name.every(Boolean)) return null;
  return path.slice(0, at + NODE_MODULES.length) + name.join('/');
}

export interface Notice {
  name: string;
  version: string;
  license: string;
  text: string;
}

/** A package's name, version, licence and the text of its licence file. Throws when it has no licence file. */
export function notice(root: string): Notice {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
  const file = readdirSync(root).find((f) => LICENCE_FILE.test(f));
  if (!file) throw new Error(`${pkg.name} ${pkg.version} has no licence file to ship with the page (in ${root})`);
  return { name: pkg.name, version: pkg.version, license: pkg.license ?? 'see its licence', text: readFileSync(join(root, file), 'utf8').trim() };
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** What the page ships from outside node_modules, each with the repo file that holds its notice. */
export const VENDORED = [
  {
    name: 'meshoptimizer reference decoder (web/src/neural/vendor/meshopt-decoder.js)',
    version: '1.3.0',
    license: 'MIT',
    file: 'web/src/neural/vendor/LICENSE-meshoptimizer.md',
  },
  {
    name: 'Z-Anatomy nervous system, adapted (models/nervous-system.glb.gz)',
    version: 'Skeinwise adaptation',
    license: 'CC BY-SA 4.0',
    file: 'web/public/models/LICENSE.txt',
  },
] as const;

/** The notices of what VENDORED lists, read from the repo. */
export function vendoredNotices(root = ROOT): Notice[] {
  return VENDORED.map((v) => ({ name: v.name, version: v.version, license: v.license, text: readFileSync(join(root, v.file), 'utf8').trim() }));
}

/** The notices file for the packages these module ids come from, one entry per package, sorted by name, then the
 * notices of what the page ships from outside any package, in the order given. */
export function noticesFile(moduleIds: Iterable<string>, vendored: Notice[] = []): string {
  const roots = new Set<string>();
  for (const id of moduleIds) {
    const root = packageRoot(id);
    if (root) roots.add(root);
  }
  const byName = new Map<string, Notice>();
  for (const root of roots) {
    const n = notice(root);
    byName.set(`${n.name}@${n.version}`, n);
  }
  const entries = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  const rule = `\n\n${'-'.repeat(80)}\n\n`;
  const head = 'The Skeinwise page includes code from these packages. Their licences follow, as each one asks.';
  const own = vendored.length
    ? `${rule}The page also ships these, which come from no package.${rule}${vendored.map((n) => `${n.name}, ${n.version} (${n.license})\n\n${n.text}`).join(rule)}`
    : '';
  return `${head}${rule}${entries.map((n) => `${n.name} ${n.version} (${n.license})\n\n${n.text}`).join(rule)}${own}\n`;
}

/** The build plugin: writes the notices for every package in the page's chunks to dist/web. */
export function thirdPartyLicenses(): Plugin {
  return {
    name: 'skeinwise-third-party-licenses',
    apply: 'build',
    generateBundle(_options, bundle) {
      const ids = Object.values(bundle).flatMap((out) => (out.type === 'chunk' ? out.moduleIds : []));
      this.emitFile({ type: 'asset', fileName: LICENSES_FILE, source: noticesFile(ids, vendoredNotices()) });
    },
  };
}
