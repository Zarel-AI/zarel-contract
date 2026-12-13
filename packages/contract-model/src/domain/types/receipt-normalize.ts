// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Pure normalization: audit row DTOs → the end-user `Receipt`.
 *
 * No I/O. Each mapper projects ONLY non-reversible/metadata fields — it never
 * copies a raw value (none is stored) and never copies `tenant_name` (gated
 * by a unit test). The composite id (`<signal>:<uuid>`) makes receipts
 * union-unique across the three source tables and is the key the receipts
 * pagination resumes per stream.
 */

import type { Receipt, ReceiptSignal } from './receipt.js';
import type {
    TopicRefusalAuditRow,
    BindingViolationAuditRow,
    ValidationViolationAuditRow,
} from './audit.js';

const SIGNALS: ReadonlySet<string> = new Set<ReceiptSignal>([
    'refusal',
    'binding_violation',
    'validation_violation',
]);

export function compositeReceiptId(signal: ReceiptSignal, uuid: string): string {
    return `${signal}:${uuid}`;
}

export function parseCompositeReceiptId(id: string): { signal: ReceiptSignal; uuid: string } | null {
    const idx = id.indexOf(':');
    if (idx <= 0) return null;
    const signal = id.slice(0, idx);
    const uuid = id.slice(idx + 1);
    if (!uuid || !SIGNALS.has(signal)) return null;
    return { signal: signal as ReceiptSignal, uuid };
}

export function toRefusalReceipt(row: TopicRefusalAuditRow): Receipt {
    return {
        id: compositeReceiptId('refusal', row.id),
        signal: 'refusal',
        created_at: row.created_at,
        trace_id: row.trace_id,
        proof: {
            // What the message said leaves at the tenant's turn period, and its digest with it.
            ...(row.input_digest === null ? {} : { input_digest: row.input_digest }),
            input_masked: row.input_masked,
            contract_version: row.contract_version,
        },
        detail: {
            kind: 'refusal',
            category: row.category,
            reason: row.reason,
            verdict: row.verdict,
            confidence: row.confidence,
            channel_name: row.channel_name,
            fallback_used: row.fallback_used,
        },
    };
}

export function toBindingReceipt(row: BindingViolationAuditRow): Receipt {
    return {
        id: compositeReceiptId('binding_violation', row.id),
        signal: 'binding_violation',
        created_at: row.created_at,
        trace_id: row.trace_id,
        proof: {
            // A `personal` field's refused value leaves no digest (ADR-0153 Amendment 6).
            ...(row.input_digest === null ? {} : { input_digest: row.input_digest }),
            input_masked: row.input_masked,
        },
        detail: {
            kind: 'binding',
            entity: row.entity,
            field: row.field,
            binding_mode: row.binding_mode,
            reason: row.reason,
            path_context: row.path_context,
        },
    };
}

export function toValidationReceipt(row: ValidationViolationAuditRow): Receipt {
    return {
        id: compositeReceiptId('validation_violation', row.id),
        signal: 'validation_violation',
        created_at: row.created_at,
        trace_id: row.trace_id,
        proof: {},
        detail: {
            kind: 'validation',
            entity: row.entity,
            rule_name: row.rule_name,
            op: row.op,
            message_key: row.message_key,
            details: row.details,
        },
    };
}
