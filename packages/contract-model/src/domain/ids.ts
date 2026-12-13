// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Branded ID types and constructors
 *
 * Each ID type is a branded string with a `from(s)` constructor that validates the
 * format on construction and throws a typed error on miss. Generators (`generate()`)
 * are exported only where stable callers exist (currently `TraceId.generate` for
 * `runtime-api / contract-api` middleware and `ReportId.generate` for the dry-run job orchestrator).
 */

import { InfrastructureError, rowValue } from '@zarel-ai/core';
import { ulid } from 'ulid';

// ============================================================================
// TRACE ID — `trc_<26-char Crockford ULID>`
// ============================================================================

export type TraceId = string & { readonly __brand: 'TraceId' };

export class InvalidTraceIdError extends InfrastructureError {
    public constructor(public readonly value: string) {
        super('invalid trace_id', { value: rowValue(value) });
        this.name = 'InvalidTraceIdError';
    }
}

const TRACE_ID_PATTERN = /^trc_[0-9A-HJKMNP-TV-Z]{26}$/;

export const TraceId = {
    from(s: string): TraceId {
        if (!TRACE_ID_PATTERN.test(s)) {
            throw new InvalidTraceIdError(s);
        }
        return s as TraceId;
    },
    generate(): TraceId {
        return `trc_${ulid()}` as TraceId;
    },
    isValid(s: string): boolean {
        return TRACE_ID_PATTERN.test(s);
    },
};

// ============================================================================
// REPORT ID — `rep_<26-char Crockford ULID>` (dry-run jobs)
// ============================================================================

export type ReportId = string & { readonly __brand: 'ReportId' };

export class InvalidReportIdError extends InfrastructureError {
    public constructor(public readonly value: string) {
        super('invalid report_id', { value: rowValue(value) });
        this.name = 'InvalidReportIdError';
    }
}

const REPORT_ID_PATTERN = /^rep_[0-9A-HJKMNP-TV-Z]{26}$/;

export const ReportId = {
    from(s: string): ReportId {
        if (!REPORT_ID_PATTERN.test(s)) {
            throw new InvalidReportIdError(s);
        }
        return s as ReportId;
    },
    generate(): ReportId {
        return `rep_${ulid()}` as ReportId;
    },
    isValid(s: string): boolean {
        return REPORT_ID_PATTERN.test(s);
    },
};

// ============================================================================
// KID — opaque bundle-signing key identifier
// ============================================================================
//
// Format is operator-chosen; the convention is `k<N>` integer suffix. The brand
// only validates non-empty + reasonable length; further structure is operator
// concern.

export type Kid = string & { readonly __brand: 'Kid' };

export class InvalidKidError extends InfrastructureError {
    public constructor(public readonly value: string) {
        super('invalid kid', { value: rowValue(value) });
        this.name = 'InvalidKidError';
    }
}

const KID_MAX_LEN = 64;

export const Kid = {
    from(s: string): Kid {
        if (s.length === 0 || s.length > KID_MAX_LEN) {
            throw new InvalidKidError(s);
        }
        return s as Kid;
    },
    isValid(s: string): boolean {
        return s.length > 0 && s.length <= KID_MAX_LEN;
    },
};

// ============================================================================
// SPEC HASH — sha256 hex (64 chars)
// ============================================================================

export type SpecHash = string & { readonly __brand: 'SpecHash' };

export class InvalidSpecHashError extends InfrastructureError {
    public constructor(public readonly value: string) {
        super('invalid spec_hash', { value: rowValue(value) });
        this.name = 'InvalidSpecHashError';
    }
}

const SPEC_HASH_PATTERN = /^[0-9a-f]{64}$/;

export const SpecHash = {
    from(s: string): SpecHash {
        if (!SPEC_HASH_PATTERN.test(s)) {
            throw new InvalidSpecHashError(s);
        }
        return s as SpecHash;
    },
    isValid(s: string): boolean {
        return SPEC_HASH_PATTERN.test(s);
    },
};
