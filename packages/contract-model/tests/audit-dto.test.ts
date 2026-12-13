// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// GTM Phase 0 M1 — Audit log read-surface DTOs (ADR-0106 A1 / ADR-0107).
// Read-only DTOs projecting the two frozen audit row-tables + their filter
// schemas. T003.

import {
    AuditLogNameSchema,
    BindingViolationAuditRowSchema,
    TopicRefusalAuditRowSchema,
    BindingViolationAuditFilterSchema,
    TopicRefusalAuditFilterSchema,
} from '../src/authoring/schemas/index';

describe('audit DTOs', () => {
    describe('AuditLogNameSchema', () => {
        it('accepts the two row-table log names', () => {
            expect(AuditLogNameSchema.parse('binding_violations')).toBe('binding_violations');
            expect(AuditLogNameSchema.parse('topic_refusals')).toBe('topic_refusals');
        });

        it('rejects the evidence-only log names and anything else', () => {
            expect(AuditLogNameSchema.safeParse('state_machine').success).toBe(false);
            expect(AuditLogNameSchema.safeParse('flows').success).toBe(false);
            expect(AuditLogNameSchema.safeParse('nope').success).toBe(false);
        });
    });

    describe('BindingViolationAuditRowSchema', () => {
        const valid = {
            id: '11111111-1111-4111-8111-111111111111',
            entity: 'Account',
            field: 'owner_id',
            binding_mode: 'immutable',
            reason: 'parameter injection blocked',
            input_digest: 'a'.repeat(64),
            input_masked: 'ow***',
            path_context: 'patch.owner_id',
            trace_id: 'trc_abc',
            created_by: 'attacker',
            created_at: '2026-06-18T12:00:00.000Z',
        };

        it('round-trips a valid row (incl. null path_context)', () => {
            expect(BindingViolationAuditRowSchema.parse(valid)).toEqual(valid);
            expect(BindingViolationAuditRowSchema.parse({ ...valid, path_context: null }).path_context).toBeNull();
        });

        it('rejects an out-of-range binding_mode', () => {
            expect(BindingViolationAuditRowSchema.safeParse({ ...valid, binding_mode: 'nope' }).success).toBe(false);
        });
    });

    describe('TopicRefusalAuditRowSchema', () => {
        const valid = {
            id: '22222222-2222-4222-8222-222222222222',
            channel_name: null,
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
            created_at: '2026-06-18T12:00:00.000Z',
        };

        it('round-trips a valid row (incl. nullable confidence/strategy/latency)', () => {
            expect(TopicRefusalAuditRowSchema.parse(valid)).toEqual(valid);
            const nulls = { ...valid, confidence: null, strategy: null, latency_ms: null };
            expect(TopicRefusalAuditRowSchema.parse(nulls)).toEqual(nulls);
        });

        it('rejects an out-of-range reason', () => {
            expect(TopicRefusalAuditRowSchema.safeParse({ ...valid, reason: 'nope' }).success).toBe(false);
        });
    });

    describe('filter schemas', () => {
        it('binding filter defaults limit to 50 and accepts per-log fields', () => {
            const parsed = BindingViolationAuditFilterSchema.parse({ entity: 'Account', binding_mode: 'bind' });
            expect(parsed.limit).toBe(50);
            expect(parsed.entity).toBe('Account');
            expect(parsed.binding_mode).toBe('bind');
        });

        it('topic filter accepts category/reason/verdict + shared from/to', () => {
            const parsed = TopicRefusalAuditFilterSchema.parse({
                category: 'investment_advice',
                reason: 'matched',
                verdict: 'hard_refusal',
                from: '2026-06-01T00:00:00.000Z',
                to: '2026-06-18T00:00:00.000Z',
                limit: 100,
            });
            expect(parsed.reason).toBe('matched');
            expect(parsed.limit).toBe(100);
        });

        it('rejects limit out of range, bad binding_mode, bad reason, and non-datetime from', () => {
            expect(BindingViolationAuditFilterSchema.safeParse({ limit: 9999 }).success).toBe(false);
            expect(BindingViolationAuditFilterSchema.safeParse({ limit: 0 }).success).toBe(false);
            expect(BindingViolationAuditFilterSchema.safeParse({ binding_mode: 'nope' }).success).toBe(false);
            expect(TopicRefusalAuditFilterSchema.safeParse({ reason: 'nope' }).success).toBe(false);
            expect(BindingViolationAuditFilterSchema.safeParse({ from: 'not-a-date' }).success).toBe(false);
        });

        it('ignores unknown / cross-log keys (Zod strips by default)', () => {
            // a topic key sent to the binding filter is silently dropped, not an error
            const parsed = BindingViolationAuditFilterSchema.parse({ category: 'x', entity: 'Account' }) as Record<string, unknown>;
            expect(parsed.category).toBeUndefined();
            expect(parsed.entity).toBe('Account');
        });
    });
});
