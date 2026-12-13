// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    ConflictError,
    ConstraintViolationError,
    DomainError,
    InfrastructureError,
    NotFoundError,
    PermissionDeniedError,
    TenantIsolationError,
    ToolNameCollisionError,
    ValidationError,
} from '../src/domain-error';
import { declared, rowValue } from '../src/error-context';
import { errorTextOf } from '../src/loggable-error';

describe('DomainError hierarchy', () => {
    it('creates a base domain error with context', () => {
        const error = new DomainError('CONFLICT', 'duplicate entity', { entity: declared('users') });

        expect(error.code).toBe('CONFLICT');
        expect(error.message).toBe('duplicate entity');
        expect(error.context).toEqual({ entity: declared('users') });
    });

    it('creates ValidationError with a fixed message and its errors in the context', () => {
        const validationError = new ValidationError(['name is required', 'age must be positive'], { field: declared('name') });

        expect(validationError.code).toBe('VALIDATION_ERROR');
        expect(validationError.message).toBe('Validation failed');
        expect(validationError.errors).toEqual(['name is required', 'age must be positive']);
        expect(validationError.context).toEqual({ errors: [rowValue('name is required'), rowValue('age must be positive')], field: declared('name') });
    });

    it('creates NotFoundError with a fixed message and the entity and id in its context', () => {
        const notFound = new NotFoundError('tickets', 'TCK-123');

        expect(notFound.code).toBe('NOT_FOUND');
        expect(notFound.message).toBe('not found');
        expect(notFound.context).toEqual({ entity: declared('tickets'), id: rowValue('TCK-123') });
        expect(errorTextOf(notFound)).toBe('not found (entity tickets; id TCK-123)');
    });

    it('creates PermissionDenied and Conflict errors', () => {
        const denied = new PermissionDeniedError({ userId: rowValue('u-1') });
        const conflict = new ConflictError({ entity: declared('users') });

        // The message is fixed: what varies is the context, which a log writes by its kind.
        expect(denied.message).toBe('permission denied');
        expect(conflict.message).toBe('the request conflicts with the current state');
        expect(errorTextOf(denied)).toBe('permission denied (userId u-1)');

        expect(denied.code).toBe('PERMISSION_DENIED');
        expect(denied.context).toEqual({ userId: rowValue('u-1') });
        expect(conflict.code).toBe('CONFLICT');
        expect(conflict.context).toEqual({ entity: declared('users') });
    });

    it('creates InfrastructureError and keeps cause reference', () => {
        const cause = new Error('db down');
        const infra = new InfrastructureError('failed to connect', {}, cause);

        expect(infra.code).toBe('INFRASTRUCTURE_ERROR');
        expect(infra.message).toBe('failed to connect');
        // The cause's message is not copied anywhere it could be logged from: it stays on `cause`.
        expect(infra.context).toEqual({});
        expect(infra.cause).toBe(cause);
    });

    it('creates ConstraintViolationError carrying kind, constraint name and cause', () => {
        const cause = new Error('insert or update on table "fields" violates foreign key constraint');
        const err = new ConstraintViolationError('foreign_key', {
            constraint: 'fields_entity_fk',
            cause,
        });

        expect(err.code).toBe('CONSTRAINT_VIOLATION');
        expect(err.name).toBe('ConstraintViolationError');
        expect(err.constraintKind).toBe('foreign_key');
        expect(err.constraint).toBe('fields_entity_fk');
        expect(err.cause).toBe(cause);
        // The message is fixed, and what varies is declared in the context.
        expect(errorTextOf(err)).toBe('a database constraint refused the write (kind foreign_key; constraint fields_entity_fk)');
        expect(err).toBeInstanceOf(DomainError);
    });

    it('creates TenantIsolationError with tenant context', () => {
        const error = new TenantIsolationError({ tenant: rowValue('food_delivery') });

        expect(error.code).toBe('TENANT_ISOLATION');
        expect(error.message).toBe('not found or access denied in this tenant');
        expect(error.context).toEqual({ tenant: rowValue('food_delivery') });
        expect(error.name).toBe('TenantIsolationError');
    });

    it('all DomainError subclasses are instanceof Error', () => {
        expect(new DomainError('CONFLICT', 'test')).toBeInstanceOf(Error);
        expect(new ValidationError(['err'])).toBeInstanceOf(Error);
        expect(new NotFoundError('x', 'y')).toBeInstanceOf(Error);
        expect(new PermissionDeniedError()).toBeInstanceOf(Error);
        expect(new ConflictError()).toBeInstanceOf(Error);
        expect(new InfrastructureError('fail')).toBeInstanceOf(Error);
        expect(new TenantIsolationError()).toBeInstanceOf(Error);
        expect(new ToolNameCollisionError([{ name: 'x', sources: ['a', 'b'] }])).toBeInstanceOf(Error);
    });

    it('sets correct name on each subclass', () => {
        expect(new DomainError('CONFLICT', 'test').name).toBe('DomainError');
        expect(new ValidationError(['err']).name).toBe('ValidationError');
        expect(new NotFoundError('x', 'y').name).toBe('NotFoundError');
        expect(new PermissionDeniedError().name).toBe('PermissionDeniedError');
        expect(new ConflictError().name).toBe('ConflictError');
        expect(new InfrastructureError('fail').name).toBe('InfrastructureError');
        expect(new TenantIsolationError().name).toBe('TenantIsolationError');
        expect(new ToolNameCollisionError([]).name).toBe('ToolNameCollisionError');
    });

    describe('ToolNameCollisionError', () => {
        it('enumerates every colliding pair in its context, under a fixed message', () => {
            const err = new ToolNameCollisionError([
                { name: 'list_tickets', sources: ['entity:tickets', 'state-machine:tickets.status'] },
                { name: 'request_orders_status_transition', sources: ['state-machine:orders.status', 'entity:request_orders_status_transition'] },
            ]);

            expect(err.code).toBe('TOOL_NAME_COLLISION');
            expect(err.message).toBe('more than one source emits the same tool name');
            expect(err.context.collisions).toEqual([
                declared('list_tickets (entity:tickets vs state-machine:tickets.status)'),
                declared('request_orders_status_transition (state-machine:orders.status vs entity:request_orders_status_transition)'),
            ]);
            expect(err.collisions).toHaveLength(2);
        });

        it('carries the collision list as a readonly array', () => {
            const collisions = [{ name: 'a', sources: ['x', 'y'] }];
            const err = new ToolNameCollisionError(collisions);
            expect(err.collisions).toEqual(collisions);
        });
    });
});
