// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Lays the contract language's JSON Schema in `dist/schema.json`, published as `@zarel-ai/contract/schema.json`. The model's own build
 * writes it from the schema its parser states (`@zarel-ai/contract-model`'s `build-schema.cjs`); this package publishes that file and
 * states no second one, so whoever authors against a pinned version reads that version's language from this one package.
 */
const { copyFileSync } = require('node:fs');
const { join } = require('node:path');

copyFileSync(join(__dirname, '..', 'contract-model', 'dist', 'schema.json'), join(__dirname, 'dist', 'schema.json'));
