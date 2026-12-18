// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Writes `dist/schema.json`, the contract language's JSON Schema, from the schema the parser itself states
 * (`SystemContractSchema`, read from the package's own build). Published as `@zarel-ai/contract/schema.json` (that package copies this file), so whoever
 * authors against a pinned engine version reads that version's language from the one package, never from a copy.
 *
 * Options, which `tests/contract-schema-structural-keys.test.ts` repeats so its gate judges the schema this file writes:
 *   - `unrepresentable: 'any'`: a `.transform()` or refinement has no JSON Schema form and degrades to `{}`;
 *   - `io: 'input'`: the AUTHORING shape, what a contract YAML may contain before transforms and defaults.
 */
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { z } = require('zod');
const { SystemContractSchema } = require('./dist/authoring/index.js');

const toJsonSchema = z.toJSONSchema;
writeFileSync(join(__dirname, 'dist', 'schema.json'), JSON.stringify(toJsonSchema(SystemContractSchema, { unrepresentable: 'any', io: 'input' }), null, 2));
