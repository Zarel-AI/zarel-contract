// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `uniqueNames` — the one duplicate-name rule, and the two things it does NOT do.
 *
 * The refusal itself is covered where it matters, by
 * `tests/fitness/every-name-keyed-collection-refuses-a-duplicate.test.ts`, over every collection
 * the contract schema declares. What this file pins is the helper's own behaviour at the boundaries,
 * because both transitions were WRITTEN WRONG first and one of them shipped a comment asserting a
 * mechanism that does not exist.
 *
 * The first draft carried `if (!Array.isArray(rows)) return;` and a paragraph explaining that a
 * caller might hand the check an optional array whose default had not been applied. Measured on
 * the pinned zod, that callback never runs at all in that case — so the guard was unreachable and
 * its justification was false. `/code-review xhigh` measured it; these tests are what make the
 * replacement paragraph checkable instead of another claim.
 */
import { z } from 'zod';
import { uniqueNames } from '../src/schemas/unique-names';

const Row = z.object({ name: z.string(), extra: z.string().optional() });
const Parent = z.object({ rows: uniqueNames(z.array(Row), 'row', 'within the parent') });
const Defaulted = z.object({ rows: uniqueNames(z.array(Row), 'row', 'within the parent').optional().default([]) });

const messages = (result: z.ZodSafeParseResult<unknown>): string[] =>
    result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

describe('uniqueNames', () => {
    it('refuses a repeated name, naming the SECOND occurrence and pointing at the first', () => {
        const result = Parent.safeParse({ rows: [{ name: 'a' }, { name: 'b' }, { name: 'a' }] });
        expect(result.success).toBe(false);
        expect(messages(result)).toEqual([
            'rows.2.name: Duplicate row name \'a\' (also at index 0). Row names must be unique within the parent.',
        ]);
    });

    it('reports EVERY repeat, not just the first — three of one name is two issues', () => {
        const result = Parent.safeParse({ rows: [{ name: 'a' }, { name: 'a' }, { name: 'a' }] });
        expect(messages(result)).toHaveLength(2);
    });

    it('accepts distinct names, and an empty collection', () => {
        expect(Parent.safeParse({ rows: [{ name: 'a' }, { name: 'b' }] }).success).toBe(true);
        expect(Parent.safeParse({ rows: [] }).success).toBe(true);
    });

    it('composes with .optional().default([]) — the default is parsed through the refined array', () => {
        expect(Defaulted.safeParse({}).success).toBe(true);
        expect(Defaulted.safeParse({ rows: [{ name: 'a' }, { name: 'a' }] }).success).toBe(false);
    });

    // ── THE TWO THINGS IT DOES NOT DO ───────────────────────────────────────────────────────

    /**
     * ZOD SKIPS AN ARRAY-LEVEL CHECK WHEN THE ARRAY ITSELF FAILS TO PARSE. This is why the
     * `!Array.isArray(rows)` guard the first draft carried was unreachable: the callback never
     * runs, so there is nothing to guard against.
     */
    it('does not run at all when the value is not an array', () => {
        expect(messages(Parent.safeParse({ rows: 'nope' }))).toEqual([
            'rows: Invalid input: expected array, received string',
        ]);
    });

    /**
     * AND IT SKIPS THE CHECK WHEN ANY ELEMENT FAILS TO PARSE, which is a real consequence for an
     * author and not a detail: one bad field type in the same collection SUPPRESSES the duplicate
     * report entirely. They fix the type, republish, and only then learn about the duplicate.
     *
     * Pinned rather than fixed. Reporting both would mean moving the check off the array and onto
     * the parent object, where it would run on a partially-parsed value and have to re-derive
     * which elements survived — a second, weaker spelling of what zod already decides. The cost is
     * one extra round trip on a document that is already being refused; the cost of the
     * alternative is a rule that reads its own input differently from every sibling.
     */
    it('does not report a duplicate alongside an element that failed to parse', () => {
        const result = Parent.safeParse({ rows: [{ name: 'a' }, { name: 'a', extra: 42 }] });
        expect(result.success).toBe(false);
        expect(messages(result)).toEqual(['rows.1.extra: Invalid input: expected string, received number']);
    });
});
