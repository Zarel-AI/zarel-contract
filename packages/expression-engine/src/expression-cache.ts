// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import type { CompiledExpression, EvaluationMode } from '@zarel-ai/expression-core';

/**
 * The scope half of a cache key.
 *
 * Computed fields and checks are per FIELD; rule sites are per RULE, and the previous
 * `<tenant>:<entity>:<field>` shape could not express a rule identity — rule sites had no cache at
 * all before the unified expression grammar, interpreting on every call.
 */
export type ExpressionScope =
    | { readonly kind: 'field'; readonly tenant: string; readonly entity: string; readonly field: string }
    | { readonly kind: 'rule'; readonly tenant: string; readonly entity: string; readonly ruleId: string };

/**
 * Cache of compiled expressions, keyed **mode-first**.
 *
 * ```
 * key := <mode> ':' <kind> ':' <scope>
 *   scope := <tenant>:<entity>:<field>     // computed fields, checks
 *          | <tenant>:<entity>:<rule-id>   // rule sites
 * ```
 *
 * A compiled expression bakes its evaluation mode in at compile time, so reusing one across modes
 * would silently give a rule site engine semantics — `null != 5` becoming `true`, which is
 * fail-open. The mode LEADS the key so a mode-blind lookup is not merely wrong but
 * **unconstructible**: no method here can be called without a mode, and key derivation is total
 * over it, so a third mode added later cannot alias onto an existing entry.
 */
export class ExpressionCache {
    private readonly cache = new Map<string, CompiledExpression>();

    private key(mode: EvaluationMode, scope: ExpressionScope): string {
        const tail = scope.kind === 'field'
            ? `${scope.tenant}:${scope.entity}:${scope.field}`
            : `${scope.tenant}:${scope.entity}:${scope.ruleId}`;
        // `kind` follows the mode so a field and a rule that happen to share a name within one
        // tenant cannot collide either.
        return `${mode}:${scope.kind}:${tail}`;
    }

    get(mode: EvaluationMode, scope: ExpressionScope): CompiledExpression | undefined {
        return this.cache.get(this.key(mode, scope));
    }

    set(mode: EvaluationMode, scope: ExpressionScope, compiled: CompiledExpression): void {
        this.cache.set(this.key(mode, scope), compiled);
    }

    /**
     * Compile-once memoisation: compile on FIRST USE and reuse.
     * Rule sites interpreted on every call before this; now compilation happens once per
     * (mode, scope) and never again on the write hot path.
     */
    getOrCompile(
        mode: EvaluationMode,
        scope: ExpressionScope,
        compile: () => CompiledExpression,
    ): CompiledExpression {
        const existing = this.get(mode, scope);
        if (existing) return existing;
        const compiled = compile();
        this.set(mode, scope, compiled);
        return compiled;
    }

    /**
     * Invalidate every entry for a tenant, across ALL modes and both scope kinds.
     *
     * The tenant is no longer the key prefix — the mode is — so this scans rather than
     * prefix-matching. Correctness over the micro-optimisation: invalidation is rare, and a missed
     * RULE entry would serve a stale compiled rule after a contract change, which is precisely the
     * class of bug that extending invalidation to rule entries exists to prevent.
     */
    invalidateTenant(tenant: string): void {
        for (const key of [...this.cache.keys()]) {
            // key := <mode>:<kind>:<tenant>:…
            if (key.split(':')[2] === tenant) this.cache.delete(key);
        }
    }

    invalidateAll(): void {
        this.cache.clear();
    }

    get size(): number {
        return this.cache.size;
    }
}
