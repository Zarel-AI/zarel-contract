// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Write the skill's `references/vocabularies.md`: every closed vocabulary of the schema `@zarel-ai/contract` publishes,
 * with all its values. Nothing tracks the file; the build lays it out beside `schema.json` (`build.mjs`).
 *
 * Usage: tsx generators/generate-vocabularies.ts <output file>
 */
import { writeFileSync } from 'node:fs';
import { publishedContractSchema, extractVocabularies, renderVocabularies } from './skill-shapes';

const target = process.argv[2];
if (target === undefined) {
    throw new Error('generate-vocabularies: pass the file to write');
}
writeFileSync(target, renderVocabularies(extractVocabularies(publishedContractSchema())));
