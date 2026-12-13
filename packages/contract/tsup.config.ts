// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

/** The workspace packages this one bundles: the one list, in the manifest, which `lint-an-import-is-declared-by-its-owning-package` reads too. */
const { inlinedAtBuild } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { inlinedAtBuild: string[] };

/**
 * The tarball carries what the declared entry needs of the engine's own packages, JS and types, and depends on no private package:
 * `@zarel-ai/contract-model`, `@zarel-ai/core` and `@zarel-ai/expression-core` are inlined. Third-party packages (zod, yaml)
 * stay dependencies, which is what lets a client's own `zod` be the one the schemas are built from.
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
