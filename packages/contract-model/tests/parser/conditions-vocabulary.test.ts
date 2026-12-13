// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ADR-0102 S5a — US2 zod belt: every condition-bearing grant rejects a `when`
// qualifier carrying keys outside the supported vocabulary AT PARSE TIME,
// naming the offending key(s); absent/{} keep parsing (unconstrained).
//
// ADR-0136 re-expression: the four per-policy schemas collapsed into the single
// role-centric `AuthorizationSchema`, whose superRefine routes each on-path's
// `when` through the same shape-scoped `supportedConditionsSchema`
// (config→section, records→entity, flows→flow, system→runtime_system).

import { AuthorizationSchema } from '../../src/parser/authorization-schemas';

interface Shape {
    readonly name: string;
    readonly onPath: string;
    readonly action: string;
}

// FR-B6: a config grant and a flows grant take no `when` at all — no key was ever supported on their shapes.
const KEYLESS: Shape[] = [
    { name: 'config-section grant', onPath: 'metadata', action: 'update' },
    { name: 'flows grant', onPath: 'flows/instances/f1', action: 'trigger' },
];
// A records grant's `when` is the NAME of a boolean field, not a conditions object — `a-when-names-one-boolean-field-of-the-record`.
const SHAPES: Shape[] = [
    { name: 'system grant (runtime_system shape)', onPath: 'system', action: 'view_traces' },
];

function build(shape: Shape, qualifiers?: Record<string, unknown>): unknown {
    return [{ role: 'admin', grants: [{ on: shape.onPath, actions: [{ [shape.action]: qualifiers ?? {} }] }] }];
}

describe.each(SHAPES)('$name — conditions vocabulary belt (US2)', (shape) => {
    it('parses without a `conditions` qualifier (unchanged)', () => {
        expect(AuthorizationSchema.safeParse(build(shape)).success).toBe(true);
    });

    it('parses with an empty-object `conditions` (unconstrained)', () => {
        expect(AuthorizationSchema.safeParse(build(shape, { conditions: {} })).success).toBe(true);
    });

    it('rejects unsupported `conditions` keys, naming them', () => {
        const result = AuthorizationSchema.safeParse(build(shape, { conditions: { not_a_thing: true, also_bad: 1 } }));
        expect(result.success).toBe(false);
        const messages = (result.error?.issues ?? []).map((i) => i.message).join('\n');
        expect(messages).toContain('also_bad');
        expect(messages).toContain('not_a_thing');
    });

    it('takes no `when`: a system grant\'s block is its `conditions`, and a `when` names a boolean field of a record', () => {
        const result = AuthorizationSchema.safeParse(build(shape, { when: 'is_mine' }));
        expect(result.success).toBe(false);
        expect((result.error?.issues ?? []).map((i) => i.message).join('\n')).toMatch(/`when` names a boolean field of a record/);
    });
});

describe.each(KEYLESS)('$name — takes neither `when` nor `conditions`', (shape) => {
    it('parses without one', () => {
        expect(AuthorizationSchema.safeParse(build(shape)).success).toBe(true);
    });

    it.each([
        ['when', 'is_mine'],
        ['conditions', {}],
        ['conditions', { llm_providers: ['gemini'] }],
        ['conditions', { record: { owner: 'actor' } }],
    ])('refuses `%s: %j`, naming that it is not applicable', (key, value) => {
        const result = AuthorizationSchema.safeParse(build(shape, { [key]: value }));
        expect(result.success).toBe(false);
        expect((result.error?.issues ?? []).map((i) => i.message).join('\n')).toMatch(new RegExp(`qualifier "${key}" is not applicable to a (config|flows) on-path`));
    });
});
