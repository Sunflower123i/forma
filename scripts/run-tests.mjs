import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const outDir = mkdtempSync(join(tmpdir(), 'forma-tests-'));
const outfile = join(outDir, 'layout.test.mjs');

try {
  await build({
    entryPoints: ['tests/layout.test.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile,
    external: ['node:*'],
  });

  const result = spawnSync(process.execPath, ['--test', outfile], {
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
