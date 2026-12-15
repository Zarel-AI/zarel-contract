// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Regenerate the schema-shape blocks embedded in the `zarel-contract-design`
 * skill's SKILL.md from the canonical Zod contract schema.
 *
 * The drift-prone enumerations (top-level keys, field types, authorization
 * section names) live between `<!-- BEGIN/END GENERATED: <name> -->` markers in
 * SKILL.md. This script re-derives them and rewrites the marker content in place.
 * The surrounding explanatory prose is hand-written and left untouched.
 *
 * Run via `npm run generate-skill-shapes` (or as part of
 * `npm run generate-skill-shapes`). A freshness test
 * (`contract-design/tests/skill-shapes.test.ts`) fails when SKILL.md is stale.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
    publishedContractSchema,
    extractShapes,
    renderBlocks,
    injectBlocks,
} from './skill-shapes';

const skillPath = path.resolve(__dirname, '..', 'skill', 'SKILL.template.md');

const shapes = extractShapes(publishedContractSchema());
const blocks = renderBlocks(shapes);
const updated = injectBlocks(fs.readFileSync(skillPath, 'utf8'), blocks);
fs.writeFileSync(skillPath, updated);

process.stdout.write(`Regenerated schema-shape blocks in: ${skillPath}\n`);
