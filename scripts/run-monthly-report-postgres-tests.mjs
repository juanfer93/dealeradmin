import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const databaseUrl = process.env.MONTHLY_REPORT_TEST_DATABASE_URL;
let localDatabase = false;
try {
  const url = new URL(databaseUrl ?? '');
  localDatabase = ['postgres:', 'postgresql:'].includes(url.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
} catch {
  // Do not print a malformed connection string or its credentials.
}

if (!localDatabase) {
  console.error('Monthly report regression requires MONTHLY_REPORT_TEST_DATABASE_URL pointing to an isolated local PostgreSQL database. Tests were not run.');
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)),
    'run', 'apps/api/src/features/reports/tests',
  ], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) console.error('Could not start the monthly report regression tests.');
  process.exitCode = result.status ?? 1;
}
