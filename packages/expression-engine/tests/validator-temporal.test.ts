// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Validator-level temporal type-checking (ADR-0122 Phase C).
 * Proves `validateExpression` enforces the algebra end-to-end, including
 * navigation-path type resolution through references.
 */
import { validateExpression } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const bookings: ValidatableEntity = {
    name: 'bookings',
    fields: [
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
        { name: 'min_duration', type: 'duration' },
        { name: 'grace_period', type: 'duration' },
        { name: 'qty', type: 'number' },
    ],
};

const lineItems: ValidatableEntity = {
    name: 'line_items',
    fields: [
        { name: 'booking', type: 'reference', references: 'bookings' },
        { name: 'label', type: 'string' },
    ],
};

const ALL = [bookings, lineItems];

function validate(entity: string, expr: string): ReturnType<typeof validateExpression> {
    return validateExpression(expr, entity, '_computed', ALL, {});
}

describe('validateExpression temporal algebra (ADR-0122 Phase C)', () => {
    it('accepts date − date (→ duration)', () => {
        expect(validate('bookings', 'end_date - start_date').valid).toBe(true);
    });

    it('accepts date + duration and duration ⋛ duration', () => {
        expect(validate('bookings', 'start_date + grace_period').valid).toBe(true);
        expect(validate('bookings', 'min_duration <= grace_period').valid).toBe(true);
    });

    it('rejects date + date with a temporal type error', () => {
        const r = validate('bookings', 'start_date + end_date');
        expect(r.valid).toBe(false);
        expect(r.errors.join(' ')).toMatch(/illegal temporal operation: date \+ date/);
    });

    it('rejects duration compared to date', () => {
        expect(validate('bookings', 'min_duration > end_date').valid).toBe(false);
    });

    it('rejects date scaled by a number', () => {
        expect(validate('bookings', 'start_date * qty').valid).toBe(false);
    });

    it('resolves navigation types through a reference (date − date over a referenced record)', () => {
        expect(validate('line_items', 'booking.end_date - booking.start_date').valid).toBe(true);
    });

    it('rejects an illegal temporal op across a navigation path', () => {
        expect(validate('line_items', 'booking.start_date + booking.end_date').valid).toBe(false);
    });

    it('does not flag a non-temporal or null-guarded expression (non-regression)', () => {
        expect(validate('bookings', 'qty * 2').valid).toBe(true);
        expect(validate('bookings', 'end_date == null or end_date > start_date').valid).toBe(true);
    });
});
