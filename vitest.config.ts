import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Child processes rather than worker threads: the prompt tests call process.chdir().
    pool: 'forks',
    // CLI tests start Node and encode real images, which can exceed the 5 s default on slow machines.
    testTimeout: 20_000,
  },
});
