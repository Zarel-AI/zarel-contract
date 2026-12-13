// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A transition's `from` / `to` is a state name, a slug: the rule
 * `contract."entities/fields/transitions"` stores under (`chk_transitions_from`, `^[a-z][a-z0-9_]*$`)
 * and `FieldTransitionRepository` writes by (`assertSlug`). `StateTransitionSchema` used to coerce a
 * number and a boolean to a string for "a numeric field with transitions", and every number it
 * produced (`"0"`, `"1"`) was refused by the next layer. One rule now, at all three; and a field whose
 * values are never strings is refused for declaring transitions, by its type.
 */

import { FieldSchema, StateTransitionSchema } from '../src/parser/entity-schemas';

const messagesOf = (schema: { safeParse: (raw: unknown) => { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, raw: unknown): string[] => {
    const parsed = schema.safeParse(raw);
    return parsed.success ? [] : (parsed.error?.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('a transition endpoint is a slug', () => {
    it('a slug parses as itself', () => {
        expect(StateTransitionSchema.parse({ name: 'open->in_review' })).toMatchObject({ name: 'open->in_review' });
    });

    it.each([
        ['a number', 1],
        ['zero', 0],
        ['a boolean', true],
    ])('%s is refused, never coerced to a string', (_kind, value) => {
        expect(messagesOf(StateTransitionSchema, { name: value })).toHaveLength(1);
        expect(messagesOf(StateTransitionSchema, { name: value })[0]).toMatch(/^name: /);
    });

    it.each([
        ['a digit string the coercion used to produce', '0'],
        ['a state with a space', 'In Progress'],
        ['an upper-case state', 'Open'],
        ['the transition encoding\'s separator', 'a__b'],
        ['65 characters, one past the column', `s${'a'.repeat(64)}`],
    ])('%s is refused here, as the repository and the column refuse it', (_kind, value) => {
        expect(StateTransitionSchema.safeParse({ name: `open->${value}` }).success).toBe(false);
    });

    it('64 characters, the column\'s width, parse', () => {
        expect(StateTransitionSchema.safeParse({ name: `open->s${'a'.repeat(63)}` }).success).toBe(true);
    });
});

describe('a field whose values are not strings cannot declare transitions', () => {
    const transitions = [{ name: 'open->closed' }];

    it.each(['number', 'boolean', 'duration', 'reference', 'currency', 'enum[]', 'date', 'datetime', 'time', 'period'])(
        'a %s field is refused, and the refusal names its type',
        (type) => {
            const field = { name: 'status', type, transitions, ...(type === 'reference' ? { references: 'tickets' } : {}),
                ...(type === 'currency' ? { config: { default_currency: 'USD' } } : {}),
                ...(type === 'enum[]' ? { options: ['open', 'closed'] } : {}) };
            expect(messagesOf(FieldSchema, field)).toContain(
                `transitions: a ${type} field cannot declare transitions: a transition's states are slugs, which a ${type} value never is — store the states as slugs, in an enum field`,
            );
        },
    );

    it.each([
        ['enum', { options: ['open', 'closed'] }],
        ['string', {}],
        ['markdown', {}],
    ])('a %s field declares them', (type, extra) => {
        expect(messagesOf(FieldSchema, { name: 'status', type, transitions, ...extra })).toEqual([]);
    });

    it.each([
        ['no transitions', {}],
        ['an empty list, which an editor sends for a field with no transitions', { transitions: [] }],
    ])('a number field with %s is not refused for them', (_kind, extra) => {
        expect(messagesOf(FieldSchema, { name: 'count', type: 'number', ...extra })).toEqual([]);
    });
});
