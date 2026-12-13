// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A computed field may read `actor`, the acting person's `users` record id: `driver == actor`. `actor` is a reserved
 * word, so no field is named it; it types as a string, and it is admitted at the computed site only (a check reads
 * `actor.<member>`).
 */
import { parseExpression, profileFor } from '@zarel-ai/expression-core';
import { judgeContractExpressions, validateExpression, validateExpressionReferences, type ValidatableEntity } from '../src/expression-validator';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler';

const DELIVERIES = {
    name: 'deliveries',
    fields: [
        { name: 'driver', type: 'reference', references: 'users' },
        { name: 'is_my_delivery', type: 'boolean', compute: { expression: 'driver == actor', strategy: 'read' } },
    ],
} as unknown as ValidatableEntity;

describe('a computed field reading `actor`', () => {
    it('publishes', () => {
        const r = validateExpression('driver == actor', 'deliveries', 'is_my_delivery', [DELIVERIES], {} as never);
        expect(r.errors).toEqual([]);
    });

    it('is a string, so it compares with a reference to users and not with a number', () => {
        const r = validateExpression('actor + 1', 'deliveries', 'is_my_delivery', [DELIVERIES], {} as never);
        expect(r.errors.length).toBeGreaterThan(0);
    });

    it('evaluates to whether the stored reference is the acting person', () => {
        const run = compileExpression(parseExpression('driver == actor')) as unknown as (c: ExecutionContext) => unknown;
        const ctx = (driver: string, actor: string | null): ExecutionContext => ({ field: (n: string) => (n === 'driver' ? driver : n === 'actor' ? actor : null) } as unknown as ExecutionContext);
        expect(run(ctx('u1', 'u1'))).toBe(true);
        expect(run(ctx('u2', 'u1'))).toBe(false);
    });

    it('is no name at a check, which reads actor.<member>', () => {
        const r = validateExpressionReferences('driver == actor', { profile: profileFor('checks'), owningEntity: DELIVERIES, subject: DELIVERIES, allEntities: [DELIVERIES], where: 'check' } as never);
        expect(r.length).toBeGreaterThan(0);
    });
});

describe('a computed field reading `actor` has one value per reader', () => {
    const entityWith = (compute: Record<string, unknown>): ValidatableEntity => ({
        name: 'deliveries',
        fields: [
            { name: 'driver', type: 'reference', references: 'users' },
            { name: 'is_my_delivery', type: 'boolean', compute: { expression: 'driver == actor', ...compute } },
        ],
    }) as unknown as ValidatableEntity;
    const errorsOf = (compute: Record<string, unknown>): readonly string[] => {
        const e = entityWith(compute);
        return judgeContractExpressions({ entities: [e] } as never, [e], {} as never).errors;
    };

    it('refuses strategy: write', () => {
        expect(errorsOf({ strategy: 'write', cache: false }).join('\n')).toMatch(/one value per reader.*strategy: write/);
    });
    it('refuses cache: true, the default', () => {
        expect(errorsOf({ strategy: 'read', cache: true }).join('\n')).toMatch(/one value per reader.*cache: true/);
        expect(errorsOf({ strategy: 'read' }).join('\n')).toMatch(/cache: true/);
    });
    it('accepts strategy: read with cache: false', () => {
        expect(errorsOf({ strategy: 'read', cache: false })).toEqual([]);
    });

    it('refuses a field that reads an actor-reading field, which has one value per reader as well', () => {
        const e = {
            name: 'deliveries',
            fields: [
                { name: 'driver', type: 'reference', references: 'users' },
                { name: 'open', type: 'boolean' },
                { name: 'is_my_delivery', type: 'boolean', compute: { expression: 'driver == actor', strategy: 'read', cache: false } },
                { name: 'can_edit', type: 'boolean', compute: { expression: 'is_my_delivery and open', strategy: 'read' } },
            ],
        } as unknown as ValidatableEntity;
        const errors = judgeContractExpressions({ entities: [e] } as never, [e], {} as never).errors.join('\n');
        expect(errors).toMatch(/can_edit.*one value per reader.*cache: true/);
    });
});
