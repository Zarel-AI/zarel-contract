// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Bundle the local contract validator into a single self-contained ESM file
 * shipped with the `zarel-contract-design` skill.
 *
 * The bundle is GENERATED from the canonical validators (@zarel-ai/contract-model +
 * @zarel-ai/expression-engine) — never hand-written, never tracked: a tracked copy was found
 * four days behind its sources on 2026-08-17, and the copy tracked again later was a second
 * 1.9 MB statement of the same code. It is written under this package's own `dist/skill/` by `build`
 * (`dist` is the one output the build cache and the build order cover; `package.json`'s `files` leaves `dist/skill` out of this package's tarball), and `@zarel-ai/contract-design`'s build lays it
 * into the skill it publishes, so every built tree holds the bundle its sources state.
 *
 * Prerequisite: this package's dependencies are built (their `dist/` present), which
 * `npm run build:all` orders.
 */

import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
// The skill package (`contract-design`) lays this directory into the skill it publishes.
const OUTFILE = resolve(here, 'dist/skill/validate.mjs');

const NOTICES = resolve(dirname(OUTFILE), 'THIRD-PARTY-NOTICES.txt');

mkdirSync(dirname(OUTFILE), { recursive: true });

const result = await build({
    write: true,
    entryPoints: [resolve(here, 'src/cli.ts')],
    outfile: OUTFILE,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    // Bundled CJS deps (yaml, the built dist/) do dynamic require() of Node
    // builtins (e.g. 'process'). esbuild's ESM shim delegates to a real
    // `require` when one is in scope, so provide one via createRequire.
    banner: {
        js: [
            '#!/usr/bin/env node',
            // The skill is a publishable package's source: its files open with the package's header (`lint-a-public-source-file-carries-its-license-header`).
            '// SPDX-License-Identifier: MIT',
            '// Copyright 2026 Nicolas Moreno',
            'import { createRequire as __createRequire } from \'node:module\';',
            'const require = __createRequire(import.meta.url);',
            // Silence the bundled parser's internal logger by default so the CLI
            // output stays clean; advisory warnings are surfaced explicitly.
            'process.env.LOG_LEVEL = process.env.LOG_LEVEL || \'ERROR\';',
        ].join('\n'),
    },
    metafile: true,
    legalComments: 'none',
});

/**
 * The notices of the third-party packages the bundle inlines (zod, yaml, the temporal polyfill, ...): their
 * licenses require the notice to travel with a redistributed copy, and a tag redistributes this one. Derived from the
 * bundle's own inputs, so a package it starts to inline is named without anyone listing it.
 */
function thirdPartyNotices(inputs) {
    // Keyed by the package's directory, found from the input's own path (relative to the working directory), so it is
    // wherever the install put it: hoisted at a workspace root or inside the package.
    const dirs = new Map();
    for (const input of inputs) {
        const match = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
        if (match) dirs.set(match[1], resolve(process.cwd(), input.slice(0, match.index + match[0].length)));
    }
    return [...dirs.keys()].sort().map((name) => {
        const dir = dirs.get(name);
        const manifest = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
        const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license'].map((f) => resolve(dir, f)).find((f) => existsSync(f));
        const text = file ? readFileSync(file, 'utf8').trim() : `Licensed ${manifest.license}; the package ships no license file.`;
        return `${name}@${manifest.version} (${manifest.license})\n\n${text}\n`;
    }).join('\n----------------------------------------\n\n');
}

const notices = thirdPartyNotices(Object.keys(result.metafile.inputs));
writeFileSync(NOTICES, notices);
console.log(`Bundled contract validator -> ${OUTFILE}`);
