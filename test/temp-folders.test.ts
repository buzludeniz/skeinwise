// A test removes the temp folder it made, also when it fails (temp.ts), and the whole run says so when one is left
// (temp-folders.ts, which vitest.config.ts runs around every run).
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { tempFolder } from './temp.ts';
import countedRun from './temp-folders.ts';

describe('tempFolder', () => {
  // it.fails passes when the test fails, so each of these ends the way a broken test does. The next test looks.
  const made: string[] = [];
  let hookThrows = false;
  beforeEach(() => {
    made.push(tempFolder('skw-temp-hook-'));
  });
  afterEach(() => {
    if (hookThrows) throw new Error('an afterEach that breaks, as closing a closed record does');
  });

  it.fails('is removed when an expectation fails', () => {
    made.push(tempFolder('skw-temp-test-'));
    expect(made.every((dir) => existsSync(dir))).toBe(false);
  });

  it.fails('is removed when an afterEach throws', () => {
    hookThrows = true;
  });

  it('left none of them', () => {
    hookThrows = false;
    const mine = made.pop()!;
    expect(existsSync(mine)).toBe(true);
    expect(made).toHaveLength(3);
    expect(made.filter((dir) => existsSync(dir))).toEqual([]);
  });
});

describe("the run's temp folder", () => {
  let base: string;
  let end: () => void;
  let run: string;
  beforeEach(() => {
    base = tempFolder('skw-temp-run-');
    vi.stubEnv(process.platform === 'win32' ? 'TEMP' : 'TMPDIR', base);
    end = countedRun();
    run = tmpdir();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is a folder of its own, and goes without a word when nothing is left in it', () => {
    expect(readdirSync(base).map((name) => join(base, name))).toEqual([run]);
    end();
    expect(readdirSync(base)).toEqual([]);
    expect(tmpdir()).toBe(base);
  });

  it('names what is left, a file too, and goes', () => {
    mkdirSync(join(run, 'folder-left'));
    writeFileSync(join(run, '.file-left'), '');
    expect(end).toThrow(/^The tests left 2 behind .*:\n\.file-left\nfolder-left$/);
    expect(readdirSync(base)).toEqual([]);
    expect(tmpdir()).toBe(base);
  });

  // Taking the folder's write permission away stands in for a file Windows holds open. It doesn't stop root.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('names what is left when it cannot be removed, and where it is', () => {
    const locked = join(run, 'locked-left');
    mkdirSync(locked);
    writeFileSync(join(locked, 'record.db'), '');
    chmodSync(locked, 0o500);
    onTestFinished(() => chmodSync(locked, 0o700));
    expect(end).toThrow(/^The tests left 1 behind .*:\nlocked-left\n/);
    expect(end).toThrow(`\nThe run's temp folder ${run} could not be removed: `);
    expect(tmpdir()).toBe(base);
  });
});
