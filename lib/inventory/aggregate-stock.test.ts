import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it('executes the inventory validator against eight rollback-only PostgreSQL cases', async () => {
 const { stdout } = await promisify(execFile)(process.execPath, ['scripts/test-pos-inventory.mjs'], {
  cwd: process.cwd(), windowsHide: true,
 });
 expect(stdout).toContain('PASS: 8 isolated PostgreSQL inventory regression cases; zero fixtures retained');
}, 30_000);
