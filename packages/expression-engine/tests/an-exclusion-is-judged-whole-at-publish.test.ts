// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An exclusion is judged at publish as the runtime will read it: a lock on the stored
 * `over` reference, an interval over stored `datetime` fields, and a `where` the SQL read can
 * evaluate. The appointment example publishes clean, and is the control every refusal is measured
 * against.
 */

import { judgeContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const professionals: ValidatableEntity = { name: 'professionals', fields: [{ name: 'name', type: 'string' }] };
const appointments: ValidatableEntity = {
    name: 'appointments',
    fields: [
        { name: 'professional', type: 'reference', references: 'professionals' },
        { name: 'sealed_professional', type: 'reference', references: 'professionals', personal: true },
        { name: 'watchers', type: 'reference[]', references: 'professionals' },
        { name: 'starts_at', type: 'datetime' },
        { name: 'ends_at', type: 'datetime' },
        { name: 'sealed_start', type: 'datetime', personal: true },
        { name: 'shown_start', type: 'datetime', compute: { expression: 'starts_at', strategy: 'read' } },
        { name: 'duration', type: 'duration' },
        { name: 'minutes', type: 'number' },
        { name: 'state', type: 'enum' },
    ],
};
const allEntities = [professionals, appointments];

interface Exclusion { over: string; from: string; to: string; where?: string }
const SLOT: Exclusion = { over: 'professional', from: 'starts_at', to: 'starts_at + duration', where: 'state != "cancelled"' };

function judge(exclusive: Exclusion): readonly string[] {
    return judgeContractExpressions({
        entities: [professionals, { ...appointments, checks: [{ name: 'no_double_booking', on: ['create', 'update'], exclusive }] }],
    }, allEntities, {}).errors;
}

describe('an exclusion at publish', () => {
    it('publishes clean with an end field, an end plus a duration, and no where', () => {
        expect(judge(SLOT)).toEqual([]);
        expect(judge({ ...SLOT, to: 'ends_at' })).toEqual([]);
        expect(judge({ over: 'professional', from: 'starts_at', to: 'ends_at' })).toEqual([]);
    });

    it.each([
        ['over names no field', { ...SLOT, over: 'doctor' }, /over names 'doctor', which is not a field of 'appointments'/],
        ['over is not a reference', { ...SLOT, over: 'state' }, /a 'enum' field: it must be a single 'reference' field/],
        ['over is a reference[]', { ...SLOT, over: 'watchers' }, /a 'reference\[\]' field/],
        ['over is personal', { ...SLOT, over: 'sealed_professional' }, /over names 'sealed_professional', which is personal/],
        ['from names no field', { ...SLOT, from: 'begins' }, /from names 'begins', which is not a field/],
        ['from is not a datetime', { ...SLOT, from: 'minutes' }, /from names 'minutes', a 'number' field: it must be a 'datetime' field/],
        ['from is personal', { ...SLOT, from: 'sealed_start' }, /from names 'sealed_start', which is personal/],
        ['from is computed when read', { ...SLOT, from: 'shown_start' }, /from names 'shown_start', which is computed when a record is read/],
        ['to adds a number field', { ...SLOT, to: 'starts_at + minutes' }, /to names 'minutes', a 'number' field: it must be a 'duration' field/],
        ['to is not a datetime', { ...SLOT, to: 'minutes' }, /to names 'minutes', a 'number' field: it must be a 'datetime' field/],
        ['to is an expression', { ...SLOT, to: 'starts_at + 30' }, /to 'starts_at \+ 30' is not a datetime field/],
        ['where navigates', { ...SLOT, where: 'professional.name == "x"' }, /its interval cannot be read/],
        ['where reads the clock', { ...SLOT, where: 'hour(now()) > 3' }, /its interval cannot be read/],
    ])('refuses an exclusion whose %s', (_why, exclusive, message) => {
        const errors = judge(exclusive);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^Check 'appointments\.no_double_booking' exclusive on 'appointments': /);
        expect(errors[0]).toMatch(message);
    });

    it('a where naming an unknown field is refused once, by the reference pass', () => {
        const errors = judge({ ...SLOT, where: 'nope == 1' });
        expect(errors).toHaveLength(1);
        expect(errors[0]).not.toMatch(/exclusive on/);
    });
});
