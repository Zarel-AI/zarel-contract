// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Every property name and every literal value the bundled `references/schema.json` accepts is named by the skill.
 *
 * The measure is the one that found the gap: each name and literal of the schema searched, as a whole word, in the text a
 * reader of the skill has: `SKILL.md` and its generated `references/vocabularies.md`. A word that is absent is certainly
 * not taught; one that is present may still be taught poorly, which no test reads. A closed vocabulary needs no sentence of
 * the prose: it is generated, so the next value the language gains is there with no edit.
 *
 * What fails names the word, so the fix is a sentence in `skill/SKILL.template.md` for a property, and nothing for a value.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractVocabularies, publishedContractSchema, renderVocabularies } from '../generators/skill-shapes';

const TEMPLATE = resolve(__dirname, '../skill/SKILL.template.md');

/** Every key of a `properties` map and every string `enum` / `const` value, anywhere in the document. */
export function namesAndLiterals(document: unknown): { names: Set<string>; literals: Set<string> } {
    const names = new Set<string>();
    const literals = new Set<string>();
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
            node.forEach(walk);
        } else if (node !== null && typeof node === 'object') {
            const bag = node as Record<string, unknown>;
            const properties = bag['properties'];
            if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
                Object.keys(properties).forEach((k) => names.add(k));
            }
            const values = bag['enum'];
            if (Array.isArray(values)) {
                values.filter((v): v is string => typeof v === 'string').forEach((v) => literals.add(v));
            }
            if (typeof bag['const'] === 'string') {
                literals.add(bag['const']);
            }
            Object.values(bag).forEach(walk);
        }
    };
    walk(document);
    return { names, literals };
}

/** The words of `words` that `text` never holds as a whole word (a letter, digit, `_` or `-` beside it makes it part of another). */
export function absentFrom(text: string, words: Iterable<string>): string[] {
    return [...words].filter((w) => !new RegExp(`(?<![\\w-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text)).sort();
}

describe('the skill names everything the schema accepts', () => {
    const schema = publishedContractSchema();
    const skill = readFileSync(TEMPLATE, 'utf8');
    const text = `${skill}\n${renderVocabularies(extractVocabularies(schema))}`;
    const { names, literals } = namesAndLiterals(schema);

    it('reads a schema of a size that makes the measure mean something', () => {
        expect(names.size).toBeGreaterThan(150);
        expect(literals.size).toBeGreaterThan(150);
    });

    it('names every property of the schema', () => {
        expect(absentFrom(text, names)).toEqual([]);
    });

    it('names every literal value of the schema', () => {
        expect(absentFrom(text, literals)).toEqual([]);
    });

    it('is not vacuous: a word the text lacks is found absent, one it holds is not', () => {
        expect(absentFrom('a `cron` b', ['cron', 'offset'])).toEqual(['offset']);
        expect(absentFrom('xrecord.due', ['record.due'])).toEqual(['record.due']);
        expect(absentFrom('`message`,', ['message'])).toEqual([]);
    });
});
