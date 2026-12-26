// README, CHANGELOG and the docs describe 1.0 as it ships. Something that isn't there yet is in README's "Coming in
// 1.1", or marked Later or planned, never promised for a version number ("come in version 0.5") or left as "not
// available yet". The release gate checks src/, web/src, README.md and docs/ for those words; this keeps the README,
// the CHANGELOG and the docs clean. (web/src/views/FirstRun.tsx said "come in version 0.5" until 9843bc9.)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

/** A promise for a version number, or a feature left as not there yet. */
const LATER = /\bcomes? in version|not available yet|in version 0\./i;

/** A branch's note about itself. It is false from the moment it is merged, or released. */
const UNMERGED = /\b(?:not\s+merged|unmerged|under\s+unreleased)\b/i;

function markdown(path: string): string[] {
  const full = join(ROOT, path);
  if (!statSync(full).isDirectory()) return [path];
  return readdirSync(full).flatMap((name) => markdown(`${path}/${name}`)).filter((f) => f.endsWith('.md'));
}

const docs = ['README.md', 'CHANGELOG.md', ...markdown('docs')];

/** Every place in the docs that matches, by file and line. A `\s+` in the words also finds them wrapped onto the next line. */
const placesWith = (words: RegExp) =>
  docs.flatMap((file) => {
    const text = readFileSync(join(ROOT, file), 'utf8');
    return [...text.matchAll(new RegExp(words, 'gi'))].map((m) => `${file}:${text.slice(0, m.index).split('\n').length}: ${m[0]}`);
  });

describe('README, CHANGELOG and docs', () => {
  it('are all read', () => {
    expect(docs).toEqual(expect.arrayContaining(['README.md', 'CHANGELOG.md', 'docs/plan.md', 'docs/ui.md', 'docs/security.md']));
  });

  it('promise nothing for a version number, and leave nothing "not available yet"', () => {
    expect(placesWith(LATER)).toEqual([]);
  });

  it("don't say that what they describe isn't merged or released", () => {
    expect(placesWith(UNMERGED)).toEqual([]);
  });

  it("catches the first run's old wording and Settings' note", () => {
    expect(LATER.test('The agent servers come in version 0.5.')).toBe(true);
    expect(LATER.test('Not available yet. The choice is kept.')).toBe(true);
    expect(LATER.test('The record lives in ~/.skeinwise.')).toBe(false);
  });

  it("catches the build report's old notes, wrapped or not", () => {
    expect(UNMERGED.test('plan rows); not merged, not tagged, not on npm.')).toBe(true);
    expect(UNMERGED.test('`docs/ui.md` and `CHANGELOG.md` (under\r\nUnreleased).')).toBe(true);
    expect(UNMERGED.test('The merged galaxy settles.')).toBe(false);
    expect(UNMERGED.test('## [Unreleased]')).toBe(false);
  });
});
