// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An exclusion's `within:` is the one declaration of the hours an interval lies within, read
 * by the write's refusal and by the availability read. It is judged whole at publish: the hours entity
 * and its fields exist and are stored, the two ends are `time` fields, and each `match` key resolves to
 * the exclusion's own `over` or `weekday(<from>)`. The clean declaration is the control.
 */

import { judgeContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const professionals: ValidatableEntity = { name: 'professionals', fields: [{ name: 'name', type: 'string' }] };
const hours: ValidatableEntity = {
    name: 'working_hours',
    fields: [
        { name: 'professional', type: 'reference', references: 'professionals' },
        { name: 'other', type: 'reference', references: 'working_hours' },
        { name: 'weekday', type: 'number' },
        { name: 'label', type: 'string' },
        { name: 'opens_at', type: 'time' },
        { name: 'closes_at', type: 'time' },
        { name: 'sealed_close', type: 'time', personal: true },
        { name: 'shown_close', type: 'time', compute: { expression: 'closes_at', strategy: 'read' } },
    ],
};
const appointments: ValidatableEntity = {
    name: 'appointments',
    fields: [
        { name: 'professional', type: 'reference', references: 'professionals' },
        { name: 'starts_at', type: 'datetime' },
        { name: 'session_length', type: 'duration' },
        { name: 'status', type: 'enum' },
    ],
};
const allEntities = [professionals, hours, appointments];

interface Within { entity: string; match: readonly { field: string; is: string }[]; from: string; to: string }
const HOURS: Within = {
    entity: 'working_hours',
    match: [{ field: 'professional', is: 'professional' }, { field: 'weekday', is: 'weekday(starts_at)' }],
    from: 'opens_at',
    to: 'closes_at',
};

function judge(within: Within): readonly string[] {
    const exclusive = { over: 'professional', from: 'starts_at', to: 'starts_at + session_length', within };
    return judgeContractExpressions({
        entities: [professionals, hours, { ...appointments, checks: [{ name: 'no_double_booking', on: ['create', 'update'], exclusive }] }],
    }, allEntities, {}).errors;
}

describe('an exclusion\'s hours at publish', () => {
    it('publishes clean, with and without a weekday', () => {
        expect(judge(HOURS)).toEqual([]);
        expect(judge({ ...HOURS, match: [{ field: 'professional', is: 'professional' }] })).toEqual([]);
    });

    it.each([
        ['names no entity', { ...HOURS, entity: 'rotas' }, /within names the entity 'rotas', which the contract does not declare/],
        ['names its own entity', { ...HOURS, entity: 'appointments' }, /within names 'appointments' itself/],
        ['opens at no field', { ...HOURS, from: 'begins' }, /within from names 'begins', which is not a field of 'working_hours'/],
        ['opens at a number', { ...HOURS, from: 'weekday' }, /within from names 'working_hours.weekday', a 'number' field: it must be a 'time' field/],
        ['closes at a personal field', { ...HOURS, to: 'sealed_close' }, /within to names 'working_hours.sealed_close' is personal/],
        ['closes at a computed field', { ...HOURS, to: 'shown_close' }, /is computed when a record is read/],
        ['opens and closes at one field', { ...HOURS, to: 'opens_at' }, /name the same field 'opens_at'/],
        ['matches a key that is no field', { ...HOURS, match: [{ field: 'rota', is: 'professional' }] }, /match key 'rota' names 'rota', which is not a field of 'working_hours'/],
        ['matches the resource on a non-reference', { ...HOURS, match: [{ field: 'label', is: 'professional' }] }, /must be a reference to 'professionals'/],
        ['matches the resource on another reference', { ...HOURS, match: [{ field: 'other', is: 'professional' }] }, /must be a reference to 'professionals'/],
        ['matches an own field that is not over', { ...HOURS, match: [{ field: 'professional', is: 'status' }] }, /a row is matched on the exclusion's own 'over' field 'professional'/],
        ['matches a weekday of another field', { ...HOURS, match: [{ field: 'professional', is: 'professional' }, { field: 'weekday', is: 'weekday(session_length)' }] }, /the weekday of the exclusion's from field 'starts_at'/],
        ['matches the day on a string', { ...HOURS, match: [{ field: 'professional', is: 'professional' }, { field: 'label', is: 'weekday(starts_at)' }] }, /must be a 'number' field holding the weekday/],
        ['matches a value that is neither', { ...HOURS, match: [{ field: 'professional', is: 'professional' }, { field: 'weekday', is: 'day(starts_at)' }] }, /is neither a field of 'appointments' nor weekday/],
        ['never names the resource', { ...HOURS, match: [{ field: 'weekday', is: 'weekday(starts_at)' }] }, /names no row of the resource/],
        ['names the resource twice', { ...HOURS, match: [{ field: 'professional', is: 'professional' }, { field: 'other', is: 'professional' }] }, /names the resource under 2 keys/],
    ])('refuses hours that %s', (_why, within, message) => {
        const errors = judge(within);
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.join('\n')).toMatch(message);
        expect(errors[0]).toMatch(/^Check 'appointments\.no_double_booking' exclusive on 'appointments': /);
    });
});
