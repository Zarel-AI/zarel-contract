// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    ApproveWithoutReadError,
    AssignmentRoleNotFoundError,
    AuditTrailOverrideNotInForceError,
    AssignmentUserNotFoundError,
    DeclarationHasLiveDependentsError,
    DomainError,
    IdentityLinkFieldBrokenError,
    OwnerRoleProtectedError,
    LentLlmServiceUnavailableError,
    PinnedLlmServiceNotFoundError,
    SecretDeclarationNotFoundError,
    ContributedRoleProtectedError,
    ProducedElsewhereError,
    UniqueDeclarationBlockedError,
} from '../src/domain-error';
import { declaredIfAny, DeclarationName, ROW_VALUE_REDACTED, rowValueIfAny, RowValue } from '../src/error-context';
import { errorTextOf } from '../src/loggable-error';

/**
 * A platform trigger's refusal is an error of ours: its message is the class's own literal,
 * and what the trigger stated travels in its context, each part with the kind its class gives it. A
 * log record (what `JSON.stringify` of the context writes) holds a declared name and withholds a row
 * value; the text its reader is answered with (`errorTextOf`) holds both.
 */
describe('a trigger\'s refusal carries a fixed message and typed parts', () => {
    const cases: ReadonlyArray<readonly [string, (parts: boolean) => DomainError, Record<string, unknown>, readonly string[]]> = [
        ['ZA001 role', (p): OwnerRoleProtectedError => new OwnerRoleProtectedError(p ? { role: 'owner', protects: 'policies' } : {}), { role: 'owner', protects: 'policies' }, []],
        ['ZA001 fail closed', (p): OwnerRoleProtectedError => new OwnerRoleProtectedError(p ? { table: 'contract.roles', missingSetting: 'app.platform_api_user' } : {}),
            { table: 'contract.roles', missing_setting: 'app.platform_api_user' }, []],
        ['ZA002', (p): AssignmentUserNotFoundError => new AssignmentUserNotFoundError(p ? { user: 'ada@acme.test', kind: 'users record', tenant: 'acme' } : {}), { kind: 'users record' }, ['user', 'tenant']],
        ['ZA007', (p): AssignmentRoleNotFoundError => new AssignmentRoleNotFoundError(p ? { role: 'auditr', tenant: 'acme' } : {}), {}, ['role', 'tenant']],
        ['ZA004', (p): DeclarationHasLiveDependentsError => new DeclarationHasLiveDependentsError(p ? { kind: 'role', name: 'courier', dependents: 2, fix: 'revoke the assignments first' } : {}),
            { kind: 'role', name: 'courier', fix: 'revoke the assignments first' }, ['dependents']],
        ['ZA004 runtime row', (p): DeclarationHasLiveDependentsError => new DeclarationHasLiveDependentsError(p ? { kind: 'mcp connection', id: '42', dependents: 1 } : {}), { kind: 'mcp connection' }, ['id', 'dependents']],
        ['ZA006', (p): SecretDeclarationNotFoundError => new SecretDeclarationNotFoundError(p ? { kind: 'llm_service', name: 'primry', tenant: 'acme' } : {}), { kind: 'llm_service' }, ['name', 'tenant']],
        ['ZA008', (p): UniqueDeclarationBlockedError => new UniqueDeclarationBlockedError(p ? { entity: 'orders', field: 'ref', records: 3, values: 1 } : undefined), { entity: 'orders', field: 'ref' }, ['records', 'values']],
        ['ZA009', (p): IdentityLinkFieldBrokenError => new IdentityLinkFieldBrokenError(p ? { upstream: 'okta', field: 'email' } : {}), { upstream: 'okta', field: 'email' }, []],
        ['ZA012', (p): ApproveWithoutReadError => new ApproveWithoutReadError(p ? { role: 'reviewer', section: 'roles' } : {}), { role: 'reviewer', section: 'roles' }, []],
        ['ZA014', (p): AuditTrailOverrideNotInForceError => new AuditTrailOverrideNotInForceError(p ? { tenant: 'acme' } : {}), {}, ['tenant']],
        ['ZA015', (p): ContributedRoleProtectedError => new ContributedRoleProtectedError(p ? { role: 'payments' } : {}), { role: 'payments' }, []],
        ['ZA017', (p): ProducedElsewhereError => new ProducedElsewhereError(p ? { table: 'contract.channels', producer: 'capability', name: 'desk' } : {}), { table: 'contract.channels', producer: 'capability', name: 'desk' }, []],
        ['ZA019', (p): PinnedLlmServiceNotFoundError => new PinnedLlmServiceNotFoundError(p ? { name: 'primary', tenant: 'acme' } : {}), {}, ['name', 'tenant']],
        ['ZA020', (p): LentLlmServiceUnavailableError => new LentLlmServiceUnavailableError(p ? { name: 'trial', provider: 'gemini', tenant: 'acme', lacks: 'credential' } : {}), { lacks: 'credential' }, ['name', 'provider', 'tenant']],
    ];

    it.each(cases)('%s: the message is the class\'s own whatever the parts, and the log withholds every row value', (_name, make, logged, withheld) => {
        const bare = make(false);
        const full = make(true);
        expect(full.message).toBe(bare.message);
        expect(Object.values(bare.context).filter((v) => v !== undefined)).toEqual([]);
        expect(errorTextOf(bare)).toBe(bare.message);

        const logRecord = JSON.parse(JSON.stringify(full.context)) as Record<string, unknown>;
        expect(logRecord).toEqual({ ...logged, ...Object.fromEntries(withheld.map((k) => [k, ROW_VALUE_REDACTED])) });
        expect(errorTextOf(full)).not.toContain(ROW_VALUE_REDACTED);
        for (const name of Object.values(logged)) expect(errorTextOf(full)).toContain(String(name));
    });

    it('keeps the driver error on cause', () => {
        const raw = new Error('driver');
        expect(new OwnerRoleProtectedError({}, raw).cause).toBe(raw);
        expect(new UniqueDeclarationBlockedError(undefined, raw).cause).toBe(raw);
    });

    it('declaredIfAny / rowValueIfAny type a part that is there and leave an absent one absent', () => {
        expect(declaredIfAny(undefined)).toBeUndefined();
        expect(rowValueIfAny(undefined)).toBeUndefined();
        expect(declaredIfAny('orders')).toBeInstanceOf(DeclarationName);
        expect(rowValueIfAny(0)).toBeInstanceOf(RowValue);
        expect(rowValueIfAny('')).toBeInstanceOf(RowValue);
    });
});
