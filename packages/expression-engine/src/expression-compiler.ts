// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The engine's composition of the L0 compiler.
 *
 * The compiler itself lives in `@zarel-ai/expression-core`, which owns the *shape* of the
 * language and nothing else. This file is the one place that binds it to the *data* the engine
 * owns — the function registry (`function-registry.ts`) and the field-type temporal
 * classification (`@zarel-ai/contract-model/field-types`) — and re-exports the result as the engine's
 * historical `compileExpression(ast)` surface, so no consumer sees the seam.
 *
 * Keeping the wiring here rather than in L0 is what makes the graph edge point upward: `expression-core`
 * never imports a registry, and a second composition (a different registry, a test double) is a
 * `createCompiler` call away rather than a fork.
 */

import { get, codedMagnitudeHandler } from '@zarel-ai/contract-model/field-types';
import {
    createCompiler,
    type CalendarAnchorKind,
    type CalendarOpNode,
    type CompiledExpression,
    type CompilerPorts,
    type ExpressionAST,
} from '@zarel-ai/expression-core';
import { resolveRuntimeSignature } from './function-registry.js';

export { ExpressionCache } from './expression-cache.js';
export type { CompiledExpression, ExecutionContext } from '@zarel-ai/expression-core';

/**
 * Classify a `CalendarOp` anchor by consulting the field-type registry — never by re-enumerating
 * type names. The `dimension` separates the calendar-span
 * (`period`) case; the anchor's comparison `storedForm` splits the two instant anchors
 * (date=plain→epoch, datetime=zoned→raw wall-clock).
 */
function classifyCalendarAnchor(leftKind: CalendarOpNode['leftKind']): CalendarAnchorKind {
    const anchor = get(leftKind); // date/datetime/period — all registered temporal modules
    if (anchor.TemporalArithmetic?.dimension === 'calendar-span') return 'calendar-span';
    if (anchor.SqlComparable?.storedForm === 'plain') return 'plain-instant';
    return 'zoned-instant';
}

/** The engine's ports: its own registry data, supplied to the pure L0 compiler. */
export const ENGINE_COMPILER_PORTS: CompilerPorts = {
    resolveFunction: resolveRuntimeSignature,
    classifyCalendarAnchor,
    // The coded-magnitude handler comes from the field-type registry, not from a
    // shape this layer knows. Required on the port so "there are none" is a decision.
    codedMagnitude: codedMagnitudeHandler(),
};

const compile = createCompiler(ENGINE_COMPILER_PORTS);

/**
 * Compile an AST node into an executable closure.
 * The closure captures the structure at compile time; only data lookup happens at runtime.
 */
export function compileExpression(ast: ExpressionAST): CompiledExpression {
    return compile(ast);
}
