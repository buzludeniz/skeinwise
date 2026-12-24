// Runs once around the whole test run (globalSetup in vitest.config.ts). The run gets a temp folder of its own, every
// test makes its folders in there, and the run fails if one is left when the last test is done: a test removes what it
// made, also when it fails.

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What os.tmpdir() reads: TMPDIR on macOS and Linux, TEMP on Windows. */
const NAME = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';

export default function setup(): () => void {
  const before = process.env[NAME];
  const run = mkdtempSync(join(tmpdir(), 'skw-run-'));
  process.env[NAME] = run;
  return () => {
    if (before === undefined) delete process.env[NAME];
    else process.env[NAME] = before;
    const left = readdirSync(run).sort();
    const faults: string[] = [];
    if (left.length) faults.push(`The tests left ${left.length} behind in the temp folder; a test removes what it made, also when it fails:\n${left.join('\n')}`);
    try {
      rmSync(run, { recursive: true, force: true });
    } catch (err) {
      // On Windows, a file that is still open. The names above say whose it is.
      faults.push(`The run's temp folder ${run} could not be removed: ${(err as Error).message}`);
    }
    if (faults.length) throw new Error(faults.join('\n'));
  };
}
