// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-006 — a compiled expression is never reused across evaluation modes (spec task T028).
 *
 * A compiled expression bakes its mode in at COMPILE time. Handing a rule site an expression that
 * was compiled in `engine` mode would give it engine null semantics — where `null != 5` is simply
 * `true` — which is fail-open on the write path, and would look completely normal in a cache hit.
 *
 * Two assertions, per the task:
 *  (a) compile one expression text through the `checks`/engine path, ask for it through the RULE
 *      path with a null operand, and assert the FAIL-CLOSED result;
 *  (b) key derivation is TOTAL over the mode, so a third mode added later cannot alias.
 */

import { createCompiler, type CompilerPorts, type EvaluationMode, type ExecutionContext } from '@zarel-ai/expression-core';
import { parseExpression } from '@zarel-ai/expression-core';
import { ExpressionCache, type ExpressionScope } from '../../src/expression-cache.js';

const PORTS: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('unreachable in this fixture'); },
    // No coded-magnitude values in this suite; the port is required so that is stated.
    codedMagnitude: null,
};

const compileEngine = createCompiler(PORTS, 'engine');
const compileFailClosed = createCompiler(PORTS, 'fail-closed');

const ctxWith = (record: Record<string, unknown>): ExecutionContext => ({
    field: (name) => record[name],
    resolve: () => null,
    collection: () => [],
});

const FIELD_SCOPE: ExpressionScope = { kind: 'field', tenant: 't1', entity: 'orders', field: 'amount' };
const RULE_SCOPE: ExpressionScope = { kind: 'rule', tenant: 't1', entity: 'orders', ruleId: 'r1' };

describe('QI-006 evaluation-mode cache isolation', () => {
    it('(a) a rule-path lookup never returns the engine-compiled artefact', () => {
        const cache = new ExpressionCache();
        const text = 'amount != 5';
        const ast = parseExpression(text);
        const nullOperand = ctxWith({ amount: null });

        // Populate the cache through the CHECKS path (engine mode).
        cache.set('engine', FIELD_SCOPE, compileEngine(ast));

        // Engine mode is fail-OPEN on this input, by design: null propagates and `!==` is true.
        expect(cache.get('engine', FIELD_SCOPE)?.(nullOperand)).toBe(true);

        // The rule path asks in fail-closed mode. It must MISS — not silently reuse the artefact
        // above — and the freshly compiled one must fail closed.
        expect(cache.get('fail-closed', FIELD_SCOPE)).toBeUndefined();
        expect(cache.get('fail-closed', RULE_SCOPE)).toBeUndefined();

        const ruleCompiled = cache.getOrCompile('fail-closed', RULE_SCOPE, () => compileFailClosed(ast));
        expect(() => ruleCompiled(nullOperand)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/null operand/)]) }));
    });

    it('(a2) the same text in the same scope yields DIFFERENT artefacts per mode', () => {
        const cache = new ExpressionCache();
        const ast = parseExpression('amount != 5');

        const engine = cache.getOrCompile('engine', FIELD_SCOPE, () => compileEngine(ast));
        const failClosed = cache.getOrCompile('fail-closed', FIELD_SCOPE, () => compileFailClosed(ast));

        expect(engine).not.toBe(failClosed);
        expect(cache.size).toBe(2); // one entry per mode — not one shared entry
    });

    it('(b) key derivation is TOTAL over the mode — no method can be called without one', () => {
        const cache = new ExpressionCache();
        const ast = parseExpression('amount != 5');
        const modes: readonly EvaluationMode[] = ['engine', 'fail-closed'];

        for (const mode of modes) {
            cache.set(mode, FIELD_SCOPE, compileEngine(ast));
        }
        expect(cache.size).toBe(modes.length);

        // Every mode produces a DISTINCT key for one scope. A third mode added later therefore
        // gets its own entry structurally, rather than needing someone to remember to isolate it.
        const seen = new Set<string>();
        for (const mode of [...modes, 'hypothetical-third-mode' as EvaluationMode]) {
            const probe = new ExpressionCache();
            probe.set(mode, FIELD_SCOPE, compileEngine(ast));
            const key = [...(probe as unknown as { cache: Map<string, unknown> }).cache.keys()][0];
            expect(key.startsWith(`${mode}:`)).toBe(true); // the mode LEADS
            expect(seen.has(key)).toBe(false);
            seen.add(key);
        }
    });

    it('(b2) field and rule scopes cannot collide within one tenant and mode', () => {
        const cache = new ExpressionCache();
        const ast = parseExpression('amount != 5');
        cache.set('fail-closed', { kind: 'field', tenant: 't', entity: 'e', field: 'x' }, compileFailClosed(ast));
        cache.set('fail-closed', { kind: 'rule', tenant: 't', entity: 'e', ruleId: 'x' }, compileFailClosed(ast));
        expect(cache.size).toBe(2);
    });

    it('invalidateTenant clears RULE entries too, across every mode (T029)', () => {
        const cache = new ExpressionCache();
        const ast = parseExpression('amount != 5');
        cache.set('engine', { kind: 'field', tenant: 't1', entity: 'e', field: 'f' }, compileEngine(ast));
        cache.set('fail-closed', { kind: 'rule', tenant: 't1', entity: 'e', ruleId: 'r' }, compileFailClosed(ast));
        cache.set('fail-closed', { kind: 'rule', tenant: 't2', entity: 'e', ruleId: 'r' }, compileFailClosed(ast));
        expect(cache.size).toBe(3);

        cache.invalidateTenant('t1');

        // A rule entry surviving a contract change would serve a stale compiled rule — which is
        // exactly what extending invalidation past the old tenant-prefixed key had to prevent.
        expect(cache.size).toBe(1);
        expect(cache.get('fail-closed', { kind: 'rule', tenant: 't2', entity: 'e', ruleId: 'r' })).toBeDefined();
    });

    it('compiles ONCE per (mode, scope) — no compilation on the hot path (T031)', () => {
        const cache = new ExpressionCache();
        const ast = parseExpression('amount != 5');
        let compilations = 0;
        const compile = (): ReturnType<typeof compileFailClosed> => {
            compilations++;
            return compileFailClosed(ast);
        };

        for (let i = 0; i < 25; i++) {
            cache.getOrCompile('fail-closed', RULE_SCOPE, compile);
        }
        expect(compilations).toBe(1);
    });
});
