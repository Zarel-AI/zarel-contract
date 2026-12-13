// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An error class of this package carries a fixed message, and a value a request, a record or the
 * model supplied travels in its context as a row value. So the value reaches no log record and no text
 * written for anywhere (`failureTextOf`), and its reader, who supplied it, still reads it (`errorTextOf`).
 */
import { errorTextOf, failureTextOf, loggableErrorOf } from '@zarel-ai/core';
import {
    EntityNotFoundError,
    PreconditionFailedError,
    RecordValidationError,
    UniqueViolationError,
} from '../../src/domain/errors';
import { InvalidTraceIdError, TraceId } from '../../src/domain/ids';
import { BindingViolationError } from '../../src/domain/types/binding';
import { UnsupportedConditionKeysError } from '../../src/domain/types/authorization-conditions';
import { UnsupportedLocaleError } from '../../src/parser/locale';

const VALUE = 'ana.perez-4711';

const refusals: ReadonlyArray<readonly [string, () => Error]> = [
    ['RecordValidationError', (): Error => new RecordValidationError(`'${VALUE}' cannot be a user name`, 'name')],
    ['UniqueViolationError', (): Error => new UniqueViolationError(`'${VALUE}' is taken`, 'name')],
    ['EntityNotFoundError', (): Error => new EntityNotFoundError(VALUE, 'acme', ['tickets'])],
    ['PreconditionFailedError', (): Error => new PreconditionFailedError('close', [], `proposed ${VALUE}`)],
    ['BindingViolationError', (): Error => new BindingViolationError([{ field: 'amount', reason: `not ${VALUE}` }], 'tickets.create')],
    ['UnsupportedConditionKeysError', (): Error => new UnsupportedConditionKeysError([VALUE], 'policy create')],
    ['UnsupportedLocaleError', (): Error => new UnsupportedLocaleError(VALUE)],
    ['InvalidTraceIdError', (): Error => new InvalidTraceIdError(VALUE)],
];

describe('a refusal of the contract package', () => {
    it.each(refusals)('%s writes no row value to a log record or a failure text, and its reader reads it', (_name, build) => {
        const refused = build();
        expect(refused.message).not.toContain(VALUE);
        expect(JSON.stringify(loggableErrorOf(refused))).not.toContain(VALUE);
        expect(failureTextOf(refused)).not.toContain(VALUE);
        expect(errorTextOf(refused)).toContain(VALUE);
    });

    it('a log record still says which declared parts refused', () => {
        const logged = loggableErrorOf(new BindingViolationError([{ field: 'amount', reason: 'r' }], 'tickets.create'));
        expect(logged.domainContext).toMatchObject({ where: 'tickets.create', fields: ['amount'], violations: ['[row value]'] });
    });

    it('an invalid id is thrown by its type', () => {
        expect(() => TraceId.from(VALUE)).toThrow(InvalidTraceIdError);
    });
});
