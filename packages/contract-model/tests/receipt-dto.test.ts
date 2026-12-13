// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// Desk Spec 3 — Receipt DTO + normalization (T010 parse round-trips; T012 QI-003
// projection gate: the normalizer must NEVER surface a raw value or tenant_name).

import {
    ReceiptSchema,
    ReceiptSignalSchema,
    ValidationViolationAuditRowSchema,
    toRefusalReceipt,
    toBindingReceipt,
    toValidationReceipt,
    compositeReceiptId,
    parseCompositeReceiptId,
    type TopicRefusalAuditRow,
    type BindingViolationAuditRow,
    type ValidationViolationAuditRow,
} from '../src/authoring/schemas/index';

const refusalRow: TopicRefusalAuditRow = {
    id: '22222222-2222-4222-8222-222222222222',
    channel_name: 'desk',
    verdict: 'hard_refusal',
    category: 'investment_advice',
    reason: 'matched',
    confidence: 0.91,
    strategy: 'classifier',
    fallback_used: false,
    contract_version: 7,
    input_digest: 'b'.repeat(64),
    input_masked: 'sho***',
    latency_ms: 42,
    trace_id: 'trc_def',
    created_by: 'user1',
    created_at: '2026-06-23T12:00:00.000Z',
};

const bindingRow: BindingViolationAuditRow = {
    id: '11111111-1111-4111-8111-111111111111',
    entity: 'Account',
    field: 'owner_id',
    binding_mode: 'immutable',
    reason: 'parameter injection blocked',
    input_digest: 'a'.repeat(64),
    input_masked: 'ow***',
    path_context: 'patch.owner_id',
    trace_id: 'trc_abc',
    created_by: 'user1',
    created_at: '2026-06-23T11:00:00.000Z',
};

const validationRow: ValidationViolationAuditRow = {
    id: '33333333-3333-4333-8333-333333333333',
    entity: 'appointment',
    rule_name: 'no_double_book',
    op: 'create',
    message_key: 'appointment.double_book',
    details: { cap: 1, current: 1 },
    trace_id: '',
    created_by: 'user1',
    created_at: '2026-06-23T10:00:00.000Z',
};

describe('ValidationViolationAuditRowSchema', () => {
    it('round-trips a valid validation row', () => {
        expect(ValidationViolationAuditRowSchema.parse(validationRow)).toEqual(validationRow);
    });
    it('accepts `delete` — a check may guard a delete (US2)', () => {
        expect(ValidationViolationAuditRowSchema.safeParse({ ...validationRow, op: 'delete' }).success).toBe(true);
    });
    it('rejects an out-of-range op', () => {
        expect(ValidationViolationAuditRowSchema.safeParse({ ...validationRow, op: 'read' }).success).toBe(false);
    });
});

describe('composite receipt id', () => {
    it('builds and parses round-trip', () => {
        const id = compositeReceiptId('refusal', refusalRow.id);
        expect(id).toBe(`refusal:${refusalRow.id}`);
        expect(parseCompositeReceiptId(id)).toEqual({ signal: 'refusal', uuid: refusalRow.id });
    });
    it('rejects malformed ids', () => {
        expect(parseCompositeReceiptId('nope')).toBeNull();
        expect(parseCompositeReceiptId(':abc')).toBeNull();
        expect(parseCompositeReceiptId('refusal:')).toBeNull();
        expect(parseCompositeReceiptId('bogus:abc')).toBeNull();
    });
});

describe('normalization → Receipt (parses against ReceiptSchema)', () => {
    it('refusal receipt carries the proof triple + refusal detail', () => {
        const r = toRefusalReceipt(refusalRow);
        expect(ReceiptSchema.parse(r)).toEqual(r);
        expect(r.signal).toBe('refusal');
        expect(r.id).toBe(`refusal:${refusalRow.id}`);
        expect(r.proof).toEqual({ input_digest: 'b'.repeat(64), input_masked: 'sho***', contract_version: 7 });
    });
    // The turn period took what was said, and the refusal stays as evidence that it happened.
    it('a refusal whose text has left carries the redaction and its contract version, and no digest', () => {
        const r = toRefusalReceipt({ ...refusalRow, input_digest: null, input_masked: '[redacted]' });
        expect(ReceiptSchema.parse(r)).toEqual(r);
        expect(r.proof).toEqual({ input_masked: '[redacted]', contract_version: 7 });
    });
    it('binding receipt carries hash+masked (no contract_version)', () => {
        const r = toBindingReceipt(bindingRow);
        expect(ReceiptSchema.parse(r)).toEqual(r);
        expect(r.signal).toBe('binding_violation');
        expect(r.proof).toEqual({ input_digest: 'a'.repeat(64), input_masked: 'ow***' });
    });
    it('validation receipt carries no proof hash (proof = {})', () => {
        const r = toValidationReceipt(validationRow);
        expect(ReceiptSchema.parse(r)).toEqual(r);
        expect(r.signal).toBe('validation_violation');
        expect(r.proof).toEqual({});
    });
    it('ReceiptSignalSchema enumerates the three signals', () => {
        expect(ReceiptSignalSchema.options).toEqual(['refusal', 'binding_violation', 'validation_violation']);
    });
});

// QI-003 gate: the projection is non-reversible and tenant-blind. For every
// signal, the produced Receipt (deep-scanned) must contain NO `tenant_name` key
// and NO raw value. The audit rows never store a raw value, so we assert the
// stronger structural property: no `tenant_name` anywhere, and only the
// whitelisted proof/detail keys leave the boundary.
describe('QI-003 — receipts never leak tenant_name or raw values', () => {
    const deepKeys = (v: unknown, acc: string[] = []): string[] => {
        if (Array.isArray(v)) { v.forEach((x) => deepKeys(x, acc)); return acc; }
        if (v && typeof v === 'object') {
            for (const [k, val] of Object.entries(v)) { acc.push(k); deepKeys(val, acc); }
        }
        return acc;
    };

    it('no receipt contains a tenant_name key (any depth, any signal)', () => {
        for (const r of [toRefusalReceipt(refusalRow), toBindingReceipt(bindingRow), toValidationReceipt(validationRow)]) {
            expect(deepKeys(r)).not.toContain('tenant_name');
        }
    });

    it('receipt top-level keys are exactly the whitelisted shape', () => {
        for (const r of [toRefusalReceipt(refusalRow), toBindingReceipt(bindingRow), toValidationReceipt(validationRow)]) {
            expect(Object.keys(r).sort()).toEqual(['created_at', 'detail', 'id', 'proof', 'signal', 'trace_id']);
        }
    });
});
