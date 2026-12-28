// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// The condition a grant may carry, held AT PARSE TIME by the single role-centric `AuthorizationSchema`:
// a records grant's `when` names one boolean field of the record (`a-when-names-one-boolean-field-of-the-record`),
// every other family takes none, and `conditions` is no qualifier of any grant (ADR-0157): what a runtime
// grant is confined to is a selector (`providers`), under the one selector schema.

import { AuthorizationSchema } from '../../src/parser/authorization-schemas';

interface Shape {
    readonly name: string;
    readonly kind: string;
    readonly onPath: string;
    readonly action: string;
    /** The qualifiers the action takes, written always. */
    readonly qualifiers?: Record<string, unknown>;
}

// A config grant, a flows grant and a runtime grant take no `when`: it names a field of a record, and none of them is on one.
const KEYLESS: Shape[] = [
    { name: 'config-section grant', kind: 'config', onPath: 'metadata', action: 'update' },
    { name: 'flows grant', kind: 'flows', onPath: 'flows/instances/f1', action: 'trigger' },
    { name: 'runtime grant', kind: 'runtime', onPath: 'audit/traces', action: 'read' },
    { name: 'runtime grant on `system`', kind: 'runtime', onPath: 'system', action: 'import_tenant_data' },
    { name: 'runtime grant that takes `providers`', kind: 'runtime', onPath: 'credentials/llm_service', action: 'update', qualifiers: { providers: { kind: 'all' } } },
];
const RECORDS: Shape = { name: 'records grant', kind: 'records', onPath: 'records/orders', action: 'read', qualifiers: { fields: { kind: 'all' } } };

function build(shape: Shape, qualifiers?: Record<string, unknown>): unknown {
    return [{ role: 'admin', grants: [{ on: shape.onPath, actions: [{ [shape.action]: { ...shape.qualifiers, ...qualifiers } }] }] }];
}

const messagesOf = (input: unknown): string => {
    const result = AuthorizationSchema.safeParse(input);
    return result.success ? '' : result.error.issues.map((issue) => issue.message).join('\n');
};

describe.each(KEYLESS)('$name — takes no `when`', (shape) => {
    it('parses without one', () => {
        expect(AuthorizationSchema.safeParse(build(shape)).success).toBe(true);
    });

    it('refuses `when`, naming that it is not applicable', () => {
        const messages = messagesOf(build(shape, { when: 'is_mine' }));
        expect(messages).toContain(`qualifier "when" is not applicable to a ${shape.kind} on-path`);
        expect(messages).toContain(`\`when\` names a boolean field of a record: a ${shape.kind} on-path takes none`);
    });
});

describe.each([...KEYLESS, RECORDS])('$name — `conditions` is no qualifier', (shape) => {
    it.each([
        [{}],
        [{ llm_providers: ['gemini'] }],
        [{ record: { owner: 'actor' } }],
        [{ field: 'is_mine' }],
    ])('refuses `conditions: %j` as a key the statement does not have', (value) => {
        expect(messagesOf(build(shape, { conditions: value }))).toContain('Unrecognized key: "conditions"');
    });
});

describe('records grant — its `when` is the only condition a grant carries', () => {
    it('parses with a field name and without one', () => {
        expect(AuthorizationSchema.safeParse(build(RECORDS)).success).toBe(true);
        expect(AuthorizationSchema.safeParse(build(RECORDS, { when: 'is_mine' })).success).toBe(true);
    });

    it('refuses a condition object: `when` is one field name', () => {
        expect(AuthorizationSchema.safeParse(build(RECORDS, { when: { not_a_thing: true } })).success).toBe(false);
        expect(AuthorizationSchema.safeParse(build(RECORDS, { when: { field: 'is_mine' } })).success).toBe(false);
    });
});
