// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Composite Mutation Error Classes
 *
 * Structured errors with entity path for debugging and telemetry.
 * All extend the core DomainError hierarchy.
 */

import {
    declared,
    ValidationError as CoreValidationError,
    PermissionDeniedError as CorePermissionDeniedError,
    InfrastructureError,
    type DomainErrorContext,
} from '@zarel-ai/core';

export class CompositeValidationError extends CoreValidationError {
    constructor(message: string, public readonly path: string) {
        super([message], { detail: declared(path) });
        this.name = 'CompositeValidationError';
    }
}

export class DepthLimitError extends CompositeValidationError {
    constructor(depth: number, maxDepth: number, path: string) {
        super(`Composite depth ${depth} exceeds limit ${maxDepth}`, path);
        this.name = 'DepthLimitError';
    }
}

export class CompositeTooLargeError extends CompositeValidationError {
    constructor(count: number, maxRecords: number, path: string) {
        super(`Composite record count ${count} exceeds limit ${maxRecords}`, path);
        this.name = 'CompositeTooLargeError';
    }
}

export class CycleError extends CompositeValidationError {
    constructor(cyclePath: string[], path: string) {
        super(`Cycle detected: ${cyclePath.join(' → ')}`, path);
        this.name = 'CycleError';
    }
}

/**
 * A composite write reaches an entity the actor may not `operation`. The entity, the operation and the
 * composite's `path` are declared names; why travels in `context`.
 */
export class CompositePermissionError extends CorePermissionDeniedError {
    constructor(
        entity: string,
        operation: string,
        public readonly path: string,
        context: DomainErrorContext = {},
    ) {
        super({ entity: declared(entity), action: declared(operation), detail: declared(path), ...context });
        this.name = 'CompositePermissionError';
    }
}

export class TransactionTimeoutError extends InfrastructureError {
    constructor(elapsedMs: number, limitMs: number) {
        super('Transaction timeout', { elapsedMs: declared(String(elapsedMs)), limitMs: declared(String(limitMs)) });
        this.name = 'TransactionTimeoutError';
    }
}
