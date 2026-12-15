// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * SKILL.md schema-shape freshness guard.
 *
 * The `zarel-contract-design` skill teaches contract structure in prose, but a
 * few of that prose's enumerations (top-level keys, field types, authorization
 * sections) are lifted from the schema and drift the moment the Zod schema moves.
 * `generators/generate-skill-shapes.ts` emits those enumerations between
 * `<!-- BEGIN/END GENERATED: <name> -->` markers in SKILL.md.
 *
 * This test re-derives the blocks from the CURRENT in-memory schema and asserts
 * the markers in SKILL.md match. It fails when the schema changed since the last
 * `npm run generate-skill-shapes` (or when a generated block was
 * hand-edited). This proves the specific enumerations are correct.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    publishedContractSchema,
    extractShapes,
    renderBlocks,
    extractBlocks,
} from '../generators/skill-shapes';

const SKILL_MD = resolve(
    __dirname,
    '../skill/SKILL.template.md',
);

describe('SKILL.md generated blocks are in sync with the contract schema', () => {
    it('every generated block matches the live schema', () => {
        const expected = renderBlocks(extractShapes(publishedContractSchema()));
        const actual = extractBlocks(readFileSync(SKILL_MD, 'utf8'));
        // If this fails: the contract schema changed (or a block was hand-edited).
        // Run `npm run generate-skill-shapes`, then review SKILL.md.
        expect(actual).toEqual(expected);
    });

    /**
     * The HAND-WRITTEN half, which is where the drift actually happened.
     *
     * When T129 made `roles` optional the generated block followed the schema
     * correctly and instantly. What went stale was the prose AROUND it — the
     * paragraph above the block, the YAML example, the `## Roles` section and the
     * authoring checklist all kept asserting `roles` was required, and the freshness
     * clause above could not see any of them because they sit OUTSIDE the markers.
     * Four sites were found by review, and a fifth survived a hand census.
     *
     * So this clause covers exactly the gap the marker gate leaves: it derives the
     * banned claim from the schema rather than hand-listing sentences. While the
     * schema requires no top-level section, no prose outside the generated blocks
     * may call one of those sections required.
     */
    it('no hand-written prose claims a top-level section is required when the schema requires none', () => {
        const shapes = extractShapes(publishedContractSchema());
        const source = readFileSync(SKILL_MD, 'utf8');

        // Only meaningful while the schema requires nothing. If a section ever becomes
        // required again this clause must be re-derived rather than deleted, so it says
        // so instead of silently passing.
        expect(shapes.requiredTopLevel).toEqual([]);

        const prose = source.replace(/<!-- BEGIN GENERATED:[\s\S]*?<!-- END GENERATED: [a-z-]+ -->/g, '');

        // Section names AND their English singulars. The first draft of this gate used
        // the key names alone and was VACUOUS against the very sentence it was written
        // for — "At least one role is required" says `role`, not `roles`, so nothing
        // matched and the gate reported green with the offender replanted. Measured,
        // not reasoned: the mutant was confirmed present in the file first.
        const nouns = [...new Set(shapes.topLevelKeys.flatMap((k) => [
            k, k.replace(/ies$/, 'y').replace(/s$/, ''),
        ]))].join('|');
        // A section noun and a requirement word within one clause of each other, in
        // either order. Bounded so an unrelated `required` later in the same paragraph
        // does not match. A noun after a `.` is a member of something else — the field
        // `confirmation.roles`, which the parser does require — never a section.
        const claim = new RegExp(
            `((?<![.\\w])(?:${nouns})\\b[^.\\n]{0,40}?\\bREQUIRED\\b|\\bREQUIRED\\b[^.\\n]{0,40}?(?<![.\\w])(?:${nouns})\\b)`,
            'gi',
        );
        const offenders = (prose.match(claim) ?? [])
            // The corrected prose states the SEAM rules, which legitimately pair a
            // section noun with the word: `replace` does require the `roles:` key even
            // though the schema does not. Those say "requires"; only "is required" and
            // a bare uppercase REQUIRED assert the section itself is mandatory.
            .filter((m) => /\bis required\b|\bREQUIRED\b(?![a-z])/i.test(m))
            .filter((m) => !/requires an explicit|requires no section/i.test(m));

        expect(offenders).toEqual([]);

        // Non-vacuity, against ALL THREE historical offenders rather than one — the
        // reason the first draft passed is that a single planted sample happened to be
        // the shape it could see.
        for (const planted of [
            'roles:                       # REQUIRED (array; may be empty)',
            '1. Only `roles` is required; use `metadata.name` for a tenant-bound contract.',
            'elevation — see Events, ADR-0120 §6). At least one role is required.',
        ]) {
            expect({ planted, hits: (planted.match(claim) ?? []).length })
                .toEqual({ planted, hits: expect.any(Number) });
            expect((planted.match(claim) ?? []).length).toBeGreaterThan(0);
        }
        // And a member's requirement is no section's: the parser's own refusal is quoted in the prose.
        expect('`confirmation: {}` is refused (`confirmation.roles is required — name who confirms`)'.match(claim)).toBeNull();

        // What this CANNOT see, stated rather than left to be discovered: a claim that
        // names the requirement by implication instead of the word — "every key but
        // `roles` is optional" was one of the five drifted sites and no `required`
        // appears in it. Widening to that shape would need a natural-language check,
        // not a bigger regex; the honest scope here is the literal assertion.
    });
});
