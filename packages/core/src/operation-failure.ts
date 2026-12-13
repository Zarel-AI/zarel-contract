// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { DomainError, type DomainErrorContext } from './domain-error.js';
import { declared } from './error-context.js';
import { failureTextOf } from './loggable-error.js';

/**
 * A caught failure that is not one of ours, as the `INFRASTRUCTURE_ERROR` of the operation that met it.
 * The message is fixed: the `operation` and the `failure`, named as {@link failureTextOf} writes
 * it (a `DomainError` by its fixed message and declared parts, any other by its class and code), are declared parts of the context, beside what `context` adds (whose
 * entity, which tenant), and what the failure said stays on `cause`, which no log record writes. The
 * one shape every adapter that wraps a driver's or a library's throw builds, so no adapter spells its
 * own message.
 */
export function operationFailureOf(cause: unknown, operation: string, context: DomainErrorContext = {}): DomainError {
    return new DomainError(
        'INFRASTRUCTURE_ERROR',
        'the operation failed',
        { ...context, operation: declared(operation), failure: declared(failureTextOf(cause)) },
        { cause },
    );
}
