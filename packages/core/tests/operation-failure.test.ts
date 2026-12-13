// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { DomainError } from '../src/domain-error';
import { declared, rowValue } from '../src/error-context';
import { errorTextOf, loggableErrorOf } from '../src/loggable-error';
import { operationFailureOf } from '../src/operation-failure';

describe('operationFailureOf — a caught failure as the INFRASTRUCTURE_ERROR of its operation', () => {
    const driver = Object.assign(new Error('update "contract"."roles" set "name" = \'alice@example.com\' - deadlock'), { code: '40P01' });

    it('carries a fixed message, the operation and the failure by class and code, and the failure on cause', () => {
        const e = operationFailureOf(driver, 'tenant_signer.revoke');
        expect(e).toBeInstanceOf(DomainError);
        expect(e.code).toBe('INFRASTRUCTURE_ERROR');
        expect(e.message).toBe('the operation failed');
        expect(e.context).toEqual({ operation: declared('tenant_signer.revoke'), failure: declared('Error 40P01') });
        expect(e.cause).toBe(driver);
    });

    it('writes nothing the failure said, to a log record or to the reader', () => {
        const e = operationFailureOf(driver, 'tenant_signer.revoke');
        expect(JSON.stringify(loggableErrorOf(e))).not.toContain('alice');
        expect(errorTextOf(e)).toBe('the operation failed (operation tenant_signer.revoke; failure Error 40P01)');
    });

    it('adds what its caller states beside the operation, and the operation and failure are its own', () => {
        const e = operationFailureOf(driver, 'contract publish', { tenant: rowValue('acme-corp'), operation: declared('spoofed') });
        expect(e.context).toEqual({ tenant: rowValue('acme-corp'), operation: declared('contract publish'), failure: declared('Error 40P01') });
    });

    it('names a thrown value that is not an error by its type', () => {
        expect(operationFailureOf('boom', 'x.y').context.failure).toEqual(declared('string'));
    });
});
