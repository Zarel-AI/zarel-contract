// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-007 — evaluation is synchronous end to end (spec task T018).
 *
 * Asynchrony belongs in the CONSTRUCTION of an `ExecutionContext` — fetching the record, resolving
 * references, loading a collection — never in reading through one. A compiled expression is a
 * synchronous closure over eager data, and the compiler bakes null-propagation into it precisely
 * because there is no await point to hide latency behind.
 *
 * These are compile-time assertions: making any port lazy (returning a `Promise`, or a
 * `PromiseLike`) turns this file into a **type error**, so `npm run typecheck:all` fails. That is
 * the point — it forces the change to be a deliberate, visible decision rather than a quiet one.
 * The `describe` block below exists so the same facts also surface in a jest run.
 */

import { createCompiler } from '../../src/compiler.js';
import { parseExpression } from '../../src/parser.js';
import type { CompiledExpression, CompilerPorts, ExecutionContext } from '../../src/ports.js';

// ============================================================================
// TYPE-LEVEL MACHINERY
// ============================================================================

/** Compile error unless `T` is exactly `true`. */
type Assert<T extends true> = T;

/** `true` iff `T` is not a promise — the property every seam below must have. */
type IsSync<T> = [T] extends [Promise<unknown>] ? false : [T] extends [PromiseLike<unknown>] ? false : true;

// ============================================================================
// THE COMPILED-EXPRESSION CONTRACT
// ============================================================================

/** A compiled expression returns a value, not a promise of one. */
type _CompiledIsSync = Assert<IsSync<ReturnType<CompiledExpression>>>;

/** It takes the context directly — there is no async factory in the call path. */
type _CompiledTakesContext = Assert<Parameters<CompiledExpression> extends [ExecutionContext] ? true : false>;

/** `createCompiler` itself is synchronous: ports in, compiler out, no await. */
type _CreateCompilerIsSync = Assert<IsSync<ReturnType<typeof createCompiler>>>;
type _CompileIsSync = Assert<IsSync<ReturnType<ReturnType<typeof createCompiler>>>>;

/** Parsing is synchronous too — publish-time errors surface at publish, not on a microtask. */
type _ParseIsSync = Assert<IsSync<ReturnType<typeof parseExpression>>>;

// ============================================================================
// THE THREE EXECUTION-CONTEXT PORTS
// ============================================================================

type _FieldIsSync = Assert<IsSync<ReturnType<ExecutionContext['field']>>>;
type _ResolveIsSync = Assert<IsSync<ReturnType<ExecutionContext['resolve']>>>;
type _CollectionIsSync = Assert<IsSync<ReturnType<ExecutionContext['collection']>>>;

/** The optional seams are held to the same rule — an async one would await inside a closure. */
type _ResolveDatetimeIsSync = Assert<IsSync<ReturnType<NonNullable<ExecutionContext['resolveDatetime']>>>>;
type _RawDatetimeIsSync = Assert<IsSync<ReturnType<NonNullable<ExecutionContext['rawDatetime']>>>>;
type _ResolvePeriodIsSync = Assert<IsSync<ReturnType<NonNullable<ExecutionContext['resolvePeriod']>>>>;
type _ClockIsSync = Assert<IsSync<ReturnType<NonNullable<ExecutionContext['clock']>>>>;
type _TenantZoneIsSync = Assert<IsSync<ReturnType<NonNullable<ExecutionContext['tenantZone']>>>>;
type _InstantToWallClockIsSync = Assert<IsSync<ReturnType<NonNullable<ExecutionContext['instantToWallClock']>>>>;

/** The compilation ports are consulted at COMPILE time and are likewise synchronous. */
type _ResolveFunctionIsSync = Assert<IsSync<ReturnType<CompilerPorts['resolveFunction']>>>;
type _ClassifyAnchorIsSync = Assert<IsSync<ReturnType<CompilerPorts['classifyCalendarAnchor']>>>;

// Keep the aliases referenced so `noUnusedLocals` cannot quietly delete the gate.
export type SyncContract = [
    _CompiledIsSync, _CompiledTakesContext, _CreateCompilerIsSync, _CompileIsSync, _ParseIsSync,
    _FieldIsSync, _ResolveIsSync, _CollectionIsSync,
    _ResolveDatetimeIsSync, _RawDatetimeIsSync, _ResolvePeriodIsSync,
    _ClockIsSync, _TenantZoneIsSync, _InstantToWallClockIsSync,
    _ResolveFunctionIsSync, _ClassifyAnchorIsSync,
];

// ============================================================================
// THE SAME FACTS, VISIBLE IN A TEST RUN
// ============================================================================

describe('QI-007 synchronous evaluation contract', () => {
    it('compiles and evaluates without ever returning a thenable', () => {
        const compile = createCompiler({
            resolveFunction: () => undefined,
            classifyCalendarAnchor: () => { throw new Error('unreachable in this fixture'); },
            // No coded-magnitude values in this fixture; the port is required so that is stated.
            codedMagnitude: null,
        });

        const compiled = compile(parseExpression('quantity * unit_price'));
        expect(typeof compiled).toBe('function');

        const result = compiled({
            field: (name) => ({ quantity: 3, unit_price: 5 } as Record<string, unknown>)[name] ?? null,
            resolve: () => null,
            collection: () => [],
        });

        expect(result).toBe(15);
        expect(result).not.toHaveProperty('then');
    });
});
