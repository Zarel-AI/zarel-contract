// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Branded types for domain identifiers
 *
 * Prevents accidental parameter swapping by making IDs nominally typed.
 * Example: a function expecting TenantId will not accept a plain string or UserId.
 */

import { ValidationError } from './domain-error.js';

declare const __brand: unique symbol;

export type Brand<T, B extends string> = T & { readonly [__brand]: B };

// ============================================================================
// Identity Types
// ============================================================================

export type TenantId = Brand<string, 'TenantId'>;
export type UserId = Brand<string, 'UserId'>;
export type EntityId = Brand<string, 'EntityId'>;
export type IntentId = Brand<string, 'IntentId'>;
export type SessionId = Brand<string, 'SessionId'>;
export type EntityName = Brand<string, 'EntityName'>;

// ============================================================================
// Factory Functions (with validation)
// ============================================================================

export function createTenantId(raw: string): TenantId {
    if (!raw || raw.trim().length === 0) {
        throw new ValidationError(['TenantId cannot be empty']);
    }
    return raw as TenantId;
}

export function createUserId(raw: string): UserId {
    if (!raw || raw.trim().length === 0) {
        throw new ValidationError(['UserId cannot be empty']);
    }
    return raw as UserId;
}

export function createEntityId(raw: string): EntityId {
    if (!raw || raw.trim().length === 0) {
        throw new ValidationError(['EntityId cannot be empty']);
    }
    return raw as EntityId;
}

export function createIntentId(raw: string): IntentId {
    if (!raw || raw.trim().length === 0) {
        throw new ValidationError(['IntentId cannot be empty']);
    }
    return raw as IntentId;
}

export function createSessionId(raw: string): SessionId {
    if (!raw || raw.trim().length === 0) {
        throw new ValidationError(['SessionId cannot be empty']);
    }
    return raw as SessionId;
}

export function createEntityName(raw: string): EntityName {
    if (!raw || raw.trim().length === 0) {
        throw new ValidationError(['EntityName cannot be empty']);
    }
    return raw as EntityName;
}
