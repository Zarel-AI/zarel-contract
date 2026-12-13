// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

/** The workspace packages this one bundles: the one list, in the manifest, which `lint-an-import-is-declared-by-its-owning-package` reads too. */
const { inlinedAtBuild } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { inlinedAtBuild: string[] };

/**
 * The tarball carries every package of the engine the validator is made of, JS and types, and depends on none of them:
 * `@zarel-ai/contract-model`, `core`, `expression-core`, `expression-engine` and `temporal-zones` are inlined. Third-party packages
 * (zod, yaml, the temporal polyfill) stay dependencies.
 */
const INLINED = inlinedAtBuild.map((name) => new RegExp(`^${name}(/|$)`));

export default defineConfig({
    entry: ['src/index.ts'],
    format: ['cjs', 'esm'],
    dts: { resolve: INLINED },
    noExternal: INLINED,
    tsconfig: 'tsconfig.build.json',
    clean: true,
    treeshake: true,
});
