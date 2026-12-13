// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Record domain types
 *
 * Types for the universal table (schema-less multitenant data storage).
 */

import { z } from 'zod';
import type { OwnerFilter } from '@zarel-ai/core';
import type { LoweredRecordPredicate } from './authorization-conditions.js';

// ============================================================================
// RECORD ENTITY (Universal Table)
// ============================================================================

export const RecordEntitySchema = z.object({
    tenant_name: z.string(),
    entity_name: z.string(),
    id: z.number().int(),
    owner_name: z.string().optional(),
    data: z.record(z.string(), z.any()), // JSONB data
    created_at: z.date(),
    updated_at: z.date(),
});

export type RecordEntity = z.infer<typeof RecordEntitySchema>;

export type CreateRecordInput = Omit<RecordEntity, 'id' | 'created_at' | 'updated_at'>;
export type UpdateRecordInput = Partial<Omit<RecordEntity, 'id' | 'tenant_name' | 'created_at'>>;

// ============================================================================
// QUERY TYPES
// ============================================================================

export const SortSpecSchema = z.object({
    field: z.string().min(1),
    dir: z.enum(['asc', 'desc']),
});

export type SortSpec = z.infer<typeof SortSpecSchema>;

/**
 * The operators a list filter takes, on every door: a filter is a value (an equality), an `{op,
 * value}`, or a list of those that must all hold. The wire vocabulary, like {@link SortSpecSchema};
 * record-service parses and translates it, and the MCP list tool states it in its schema.
 */
export const FILTER_OPS = [
    'eq', 'neq',
    'contains', 'startsWith', 'endsWith',
    'gt', 'gte', 'lt', 'lte',
    'between',
    'in', 'not_in',
    'before', 'after',
    'is_empty', 'is_not_empty',
] as const;

export type FilterOp = (typeof FILTER_OPS)[number];

/** One `{op, value}` of a list filter. */
export const FilterExprSchema = z.object({ op: z.enum(FILTER_OPS), value: z.unknown().optional() }).strict();

/** One field's filter: a scalar equality, an `{op, value}`, or a list of them, all of which must hold. */
export const FilterValueSchema = z.union([z.string(), z.number(), z.boolean(), FilterExprSchema, z.array(FilterExprSchema)]);

function isOwnerFilter(value: unknown): value is OwnerFilter {
    if (typeof value !== 'object' || value === null) return false;
    const kind = (value as { kind?: unknown }).kind;
    if (kind === 'nobody') return true;
    return kind === 'owned_by' && typeof (value as { owner?: unknown }).owner === 'string';
}

export const QueryFilterSchema = z.object({
    tenant_name: z.string(),
    entity_name: z.string().optional(),
    /**
     * An owner-only read. Absent means EVERY owner, so an actor whose identity did not
     * derive is `{ kind: 'nobody' }` — never an absent key. Built by `ownerFilterOf`.
     */
    owner: z.custom<OwnerFilter>(isOwnerFilter).optional(),
    /**
     * The `when: <field>` grants the read also reaches rows by. Present, the rows are the `owner`'s own (when `owner` is
     * given) OR the rows any grant holds for; absent, `owner` alone decides. A read with neither reaches every row.
     */
    grants: z.custom<ReadonlyArray<LoweredRecordPredicate>>(Array.isArray).optional(),
    data_filters: z.record(z.string(), z.any()).optional(), // JSONB filters
    limit: z.number().int().positive().optional(),
    offset: z.number().int().nonnegative().optional(),
    /**
     * Multi-field sort. Empty array (or absent) is treated as "no sort applied"
     * and the query layer falls back to its default (`created_at desc`).
     */
    sort: z.array(SortSpecSchema).optional(),
});

export type QueryFilter = z.infer<typeof QueryFilterSchema>;

// ============================================================================
// API RESPONSE TYPES
// ============================================================================

export interface RecordListResponse {
    records: RecordEntity[];
    total_count: number;
    has_more: boolean;
}
