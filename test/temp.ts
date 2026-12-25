import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

/**
 * A temp folder for the running test, for use in the test itself or in a beforeEach. It is removed after the afterEach
 * hooks, also when the test fails or one of those hooks throws or never ends: a hook that throws keeps the ones after it
 * from running, so a folder removed in a hook can stay behind.
 */
export function tempFolder(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
