import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const testFiles = [
  'tests/layout.test.ts',
  'tests/editor.test.ts',
  'tests/consultation.test.ts',
  'tests/typology.test.ts',
  'tests/regression-m4.test.ts',
];
const outDir = mkdtempSync(join(tmpdir(), 'forma-tests-'));

try {
  const outfiles = [];
  for (const entry of testFiles) {
    const name = entry.split('/').pop().replace(/\.ts$/, '.mjs');
    const outfile = join(outDir, name);
    await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node20',
      outfile,
      external: ['node:*'],
    });
    outfiles.push(outfile);
  }

  const result = spawnSync(process.execPath, ['--test', ...outfiles], {
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
