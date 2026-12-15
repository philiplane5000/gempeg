import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

describe('gempeg CLI', () => {
  it('prints the package version with --version', async () => {
    const { stdout } = await run(process.execPath, [cli, '--version']);
    expect(stdout.trim()).toBe(version);
  });

  it('prints usage with --help', async () => {
    const { stdout } = await run(process.execPath, [cli, '--help']);
    expect(stdout).toContain('Usage: gempeg');
    expect(stdout).toContain('--version');
  });

  it('prints usage when run with no arguments', async () => {
    const { stdout } = await run(process.execPath, [cli]);
    expect(stdout).toContain('Usage: gempeg');
  });
});
