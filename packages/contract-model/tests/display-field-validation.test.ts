// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0134 QI-004 gate — every declared `display_field` (entity-level or
 * per-reference override) must name an existing displayable scalar field on the
 * correct entity; missing / non-scalar / reference targets are rejected at
 * contract-validation time (never a runtime surprise). Recursive label
 * resolution is a Non-Goal (NG-001), so a reference target is rejected.
 */

import { ValidationError } from '@zarel-ai/core';
import { validateDisplayFields } from '../src/parser/contract-validator';
import type { SystemContract } from '../src/parser/contract-schema';

function makeContract(entities: Array<Record<string, unknown>>): SystemContract {
    return {
        spec_version: '1.0',
        metadata: { name: 'test-tenant' },
        roles: [],
        entities: entities,
    } as unknown as SystemContract; // a deliberately partial fixture: only the sections the check reads
}

const usersEntity = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    name: 'users',
    fields: [
        { name: 'name', type: 'string', constraints: { unique: true } },
        { name: 'email', type: 'string' },
        { name: 'avatar', type: 'reference', references: 'files' },
    ],
    ...extra,
});

const filesEntity = (): Record<string, unknown> => ({
    name: 'files',
    fields: [{ name: 'path', type: 'string' }],
});

describe('validateDisplayFields — QI-004', () => {
    it('accepts a valid entity-level display_field (displayable scalar)', () => {
        const c = makeContract([usersEntity({ display_field: 'name' }), filesEntity()]);
        expect(() => validateDisplayFields(c)).not.toThrow();
    });

    it('accepts a valid per-reference display_field on the referenced entity', () => {
        const apps = {
            name: 'apps',
            fields: [{ name: 'owner_user', type: 'reference', references: 'users', display_field: 'email' }],
        };
        const c = makeContract([usersEntity(), filesEntity(), apps]);
        expect(() => validateDisplayFields(c)).not.toThrow();
    });

    it('rejects an entity-level display_field naming a missing field', () => {
        const c = makeContract([usersEntity({ display_field: 'nope' }), filesEntity()]);
        expect(() => validateDisplayFields(c)).toThrow(ValidationError);
    });

    it('rejects a non-scalar (reference) display_field target', () => {
        // users.avatar is a reference → not a displayable scalar
        const c = makeContract([usersEntity({ display_field: 'avatar' }), filesEntity()]);
        expect(() => validateDisplayFields(c)).toThrow(ValidationError);
    });

    it('rejects a per-reference display_field naming a field absent on the TARGET entity', () => {
        const apps = {
            name: 'apps',
            fields: [{ name: 'owner_user', type: 'reference', references: 'users', display_field: 'ghost' }],
        };
        const c = makeContract([usersEntity(), filesEntity(), apps]);
        expect(() => validateDisplayFields(c)).toThrow(ValidationError);
    });

    // ADR-0134 + ADR-0056 — composed labels via a computed display field. The
    // computed field must be materialized (strategy 'write') so the label resolver
    // and picker can read/search it; whether a 'read' (virtual) one can be computed for every row
    // is left to the expression judgement, which this parser cannot reach.
    const usersWithComputed = (strategy: 'write' | 'read'): Record<string, unknown> => ({
        name: 'users',
        fields: [
            { name: 'first_name', type: 'string' },
            { name: 'last_name', type: 'string' },
            {
                name: 'full_name',
                type: 'string',
                // ADR-0137: string concatenation is `+`. `||` was an expr-eval-ism (it read as
                // concatenation at HIGHER precedence than comparison, the origin of the plan-cap
                // regression) and the unified grammar rejects it outright.
                compute: { expression: 'first_name + \' \' + last_name', strategy, cache: false },
            },
        ],
        display_field: 'full_name',
    });

    it('accepts a display_field pointing at a WRITE-strategy computed field (composed label)', () => {
        const c = makeContract([usersWithComputed('write')]);
        expect(() => validateDisplayFields(c)).not.toThrow();
    });

    it('leaves a display_field pointing at a READ-strategy computed field to the expression judgement', () => {
        // Whether the database can compute it for every row is the computed-value authority's to
        // decide (expression-engine `computedDisplayFieldErrors`), which this parser cannot reach.
        const c = makeContract([usersWithComputed('read')]);
        expect(() => validateDisplayFields(c)).not.toThrow();
    });
});
