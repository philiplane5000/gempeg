#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Command } from 'commander';

// package.json sits one level up from both src/cli.ts (dev) and dist/cli.js (build).
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const program = new Command()
  .name('gempeg')
  .description('Convert and resize images into web-optimized files, WebP by default.')
  .version(version, '-v, --version', 'print the version')
  .helpOption('-h, --help', 'show this help')
  .action(() => {
    // Nothing to convert yet: inputs and options arrive in session 2 (docs/PLAN.md).
    program.help();
  });

await program.parseAsync();
