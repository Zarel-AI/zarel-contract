// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Shared test helper (spec 20260723 T003) — a minimal entity catalog plus an INSTRUMENTED
 * {@link ExecutionContext} that records every reference read in the order the compiled expression
 * performs it.
 *
 * Two consumers, two reasons:
 *
 *  - **QI-002's mode-equivalence gate** (`mode-control-flow-equivalence.test.ts`) compiles one
 *    corpus in `engine` and `fail-closed` and asserts the two produce the SAME *sequence* of reads.
 *    A result-only comparison would absorb a future control-flow divergence as an ordinary verdict
 *    difference (R6); comparing the recorded sequence is what makes the gate non-vacuous. So the
 *    recorder is the load-bearing artefact here, and it lives in exactly one place.
 *  - **US1's per-site reference tests** (`expression-validator-sites.test.ts`, in the engine package)
 *    assert against a small declared entity catalog. `catalog()` builds that shape without importing
 *    the L1 `ValidatableEntity` type into an L0 test — the shape is structural, so a plain object
 *    that names its fields and their types is all the validator consumes.
 */

import { hasKey } from '@zarel-ai/core';
import type { ExecutionContext } from '../../src/index.js';

/**
 * A recording context. `reads` is the append-only log of reference reads in evaluation order:
 * `field(name)` → `field:<name>`, `resolve(entity)` → `resolve:<entity>`, `collection(entity)` →
 * `collection:<entity>`. Comparing two `reads` arrays compares control flow independently of the
 * values that flowed through it.
 */
export interface RecordingContext {
    readonly ctx: ExecutionContext;
    readonly reads: string[];
}

/**
 * Build a recording {@link ExecutionContext} over a flat record. A field absent from `record`
 * reads as `null` (the record-service context's own convention), so an absent reference is a
 * resolvable-but-null read in `engine` and a fatal one in `fail-closed` — which is exactly the
 * resolution-strictness axis QI-002 permits the two modes to differ on.
 *
 * Reads are logged BEFORE the value is returned, so the sequence reflects the order the compiled
 * expression touched each reference, short-circuits included.
 */
export function recordingContext(record: Readonly<Record<string, unknown>> = {}): RecordingContext {
    const reads: string[] = [];
    const related = new Map<string, Record<string, unknown> | null>();
    const ctx: ExecutionContext = {
        field(name: string): unknown {
            reads.push(`field:${name}`);
            return hasKey(record, name) ? record[name] : null;
        },
        resolve(entity: string): Record<string, unknown> | null {
            reads.push(`resolve:${entity}`);
            return related.get(entity) ?? null;
        },
        collection(entity: string): ReadonlyArray<Record<string, unknown>> {
            reads.push(`collection:${entity}`);
            return [];
        },
    };
    return { ctx, reads };
}

/** A field in the {@link catalog} — structurally the shape `validateExpression` consumes. */
export interface CatalogField {
    readonly name: string;
    readonly type: string;
    readonly references?: string;
    readonly compute?: { expression: string };
}

/** An entity in the {@link catalog}. */
export interface CatalogEntity {
    readonly name: string;
    readonly fields: ReadonlyArray<CatalogField>;
}

/**
 * Build an entity catalog from a terse `{ entityName: { fieldName: type } }` map, so a per-site test
 * declares only the fields the reference under test resolves against. `type` defaults may be given
 * as `'name references OtherEntity'` shorthand for a reference field.
 */
export function catalog(spec: Readonly<Record<string, Readonly<Record<string, string>>>>): CatalogEntity[] {
    return Object.entries(spec).map(([name, fields]) => ({
        name,
        fields: Object.entries(fields).map(([fieldName, type]) => {
            const [baseType, , refTarget] = type.split(/\s+/);
            return refTarget
                ? { name: fieldName, type: baseType, references: refTarget }
                : { name: fieldName, type: baseType };
        }),
    }));
}
