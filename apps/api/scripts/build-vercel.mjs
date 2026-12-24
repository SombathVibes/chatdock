#!/usr/bin/env node
// Packs the built API (dist/) into one file for Vercel. Vercel's loader cannot `require()`
// the ES modules some libraries depend on; in one file there is nothing left to load.

import { build } from 'esbuild';

await build({
  entryPoints: ['scripts/vercel-handler.js'],
  outfile: 'dist/vercel.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  keepNames: true,
  // Some libraries inside still use require() for Node's own modules.
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __toPath } from 'node:url';",
      'const require = __createRequire(import.meta.url);',
      "const __filename = __toPath(import.meta.url), __dirname = __toPath(new URL('.', import.meta.url));",
    ].join('\n'),
  },
  // These contain programs, not JavaScript: Vercel copies them as they are.
  external: ['@node-rs/argon2', 'ffmpeg-static'],
  plugins: [
    {
      // NestJS tries optional packages we don't use; leave those as they are.
      name: 'optional-packages',
      setup(b) {
        b.onResolve(
          { filter: /^(@nestjs\/|class-|@fastify\/|pg-native|bufferutil|utf-8-validate|cloudflare:)/ },
          async (args) => {
            if (args.pluginData === 'checked') return;
            const found = await b.resolve(args.path, {
              resolveDir: args.resolveDir,
              kind: args.kind,
              importer: args.importer,
              pluginData: 'checked',
            });
            return found.errors.length ? { path: args.path, external: true } : found;
          },
        );
      },
    },
  ],
  logLevel: 'info',
});
