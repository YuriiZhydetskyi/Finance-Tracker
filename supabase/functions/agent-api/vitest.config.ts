import { defineConfig } from 'vitest/config';

// Runs in Node: everything except index.ts and config.ts is runtime-portable.
// tools/agent is the command line over this function; its tests live next to it and
// run here, so both sides of the contract are checked by one workspace.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.test.ts', '../../../tools/agent/**/*.test.ts'],
    exclude: ['**/node_modules/**'],
  },
});
