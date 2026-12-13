// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0121 / FR-013: check-hygiene warning tests (the two advisory,
 * non-blocking publish-time warnings).
 */

import { checkCheckHygiene } from '../src/parser/contract-validator-check-hygiene';
import type { SystemContract } from '../src/parser/contract-schema';

function makeContract(entity: unknown): SystemContract {
    return {
        spec_version: '1.0',
        metadata: { name: 'test-tenant' },
        roles: [],
        entities: [entity],
    } as unknown as SystemContract; // a deliberately partial fixture: only the sections the check reads
}

function bookingEntity(check: { on: string[]; expression: string; name?: string }, opts?: { startRequired?: boolean }): unknown {
    return {
        name: 'bookings',
        label: 'Booking',
        description: '',
        fields: [
            { name: 'start_date', type: 'date', required: opts?.startRequired ?? false },
            { name: 'end_date', type: 'date', required: false },
        ],
        checks: [{
            name: check.name ?? 'end_after_start',
            on: check.on,
            expression: check.expression,
            message: 'end_before_start',
        }],
    };
}

describe('checkCheckHygiene (ADR-0121 / FR-013)', () => {
    it('warns: optional field in an unguarded range comparison', () => {
        const c = makeContract(bookingEntity({ on: ['create', 'update'], expression: 'end_date > start_date' }));
        const warnings = checkCheckHygiene(c);
        const unguarded = warnings.filter(w => w.rule === 'check-optional-field-unguarded-comparison');
        // both start_date and end_date are optional and compared unguarded
        expect(unguarded.length).toBeGreaterThanOrEqual(1);
        expect(unguarded.some(w => w.message.includes('end_date'))).toBe(true);
        expect(unguarded[0]!.message).toContain('null guard');
    });

    it('does NOT warn when the compared field is null-guarded', () => {
        const c = makeContract(bookingEntity(
            { on: ['create', 'update'], expression: 'end_date == null or end_date > start_date' },
            { startRequired: true },
        ));
        const warnings = checkCheckHygiene(c);
        const forEndDate = warnings.filter(w =>
            w.rule === 'check-optional-field-unguarded-comparison' && w.message.includes('\'end_date\''));
        expect(forEndDate).toHaveLength(0);
    });

    it('does NOT warn on equality (==) comparisons — range operators only', () => {
        const c = makeContract({
            name: 'apps',
            label: 'App',
            description: '',
            fields: [{ name: 'client', type: 'reference', references: 'clients', required: false }],
            checks: [{ name: 'cap', on: ['create'], expression: 'client.has_app_capacity == true', message: 'm' }],
        });
        const warnings = checkCheckHygiene(c);
        expect(warnings.filter(w => w.rule === 'check-optional-field-unguarded-comparison')).toHaveLength(0);
    });

    it('warns: cross-field (>=2 own fields) check that runs on create only', () => {
        const c = makeContract(bookingEntity(
            { on: ['create'], expression: 'end_date == null or end_date > start_date' },
            { startRequired: true },
        ));
        const warnings = checkCheckHygiene(c);
        const createOnly = warnings.filter(w => w.rule === 'check-cross-field-create-only');
        expect(createOnly).toHaveLength(1);
        expect(createOnly[0]!.message).toContain('bookings.end_after_start');
        expect(createOnly[0]!.message).toContain('on: [{ kind: verb, verb: create }] only');
    });

    it('does NOT warn cross-field when on includes update', () => {
        const c = makeContract(bookingEntity(
            { on: ['create', 'update'], expression: 'end_date == null or end_date > start_date' },
            { startRequired: true },
        ));
        const warnings = checkCheckHygiene(c);
        expect(warnings.filter(w => w.rule === 'check-cross-field-create-only')).toHaveLength(0);
    });

    it('returns no warnings for an entity with no checks', () => {
        const c = makeContract({ name: 'plain', label: 'P', description: '', fields: [{ name: 'x', type: 'string' }] });
        expect(checkCheckHygiene(c)).toHaveLength(0);
    });
});
