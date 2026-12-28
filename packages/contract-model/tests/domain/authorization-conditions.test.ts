// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    type ConditionEvaluationContext,
    type ConditionPredicate,
    SUPPORTED_CONDITION_KEYS,
    evaluatePolicyConditions,
    unsupportedConditionKeys,
} from '@zarel-ai/contract-model/authoring/schemas';

const ctx: ConditionEvaluationContext = { tenant_name: 'acme', user_name: 'admin@zarel.ai' };

describe('evaluatePolicyConditions (ADR-0102 S5a, FR-001)', () => {
    it('treats absent conditions as unconstrained', () => {
        expect(evaluatePolicyConditions(undefined, ctx)).toBe(true);
        expect(evaluatePolicyConditions(null, ctx)).toBe(true);
    });

    it('treats an empty conditions object as unconstrained', () => {
        expect(evaluatePolicyConditions({}, ctx)).toBe(true);
    });

    it('fails closed on any unknown key', () => {
        expect(evaluatePolicyConditions({ not_a_thing: true }, ctx)).toBe(false);
        expect(evaluatePolicyConditions({ providers: ['anthropic'] }, ctx)).toBe(false);
    });

    it('ships the two keys a records grant is stored with as the closed vocabulary', () => {
        expect(Object.keys(SUPPORTED_CONDITION_KEYS).sort()).toEqual(['field', 'transition_fields']);
        expect(Object.isFrozen(SUPPORTED_CONDITION_KEYS)).toBe(true);
    });

    it('holds no provider key: a provider bound is a runtime grant\'s `providers`, and a stored list here is an unknown key', () => {
        for (const key of ['llm_providers', 'embedding_providers', 'providers']) {
            expect(evaluatePolicyConditions({ [key]: ['gemini'] }, ctx)).toBe(false);
            expect(unsupportedConditionKeys({ [key]: ['gemini'] })).toEqual([key]);
            for (const shape of ['section', 'entity', 'flow'] as const) expect(unsupportedConditionKeys({ [key]: ['gemini'] }, shape)).toEqual([key]);
        }
    });

    it('normalizes JSONB-string conditions and evaluates them identically', () => {
        expect(evaluatePolicyConditions('{}', ctx)).toBe(true);
        expect(evaluatePolicyConditions('{"not_a_thing":true}', ctx)).toBe(false);
    });

    it('fails closed on malformed persisted values (junk written outside the seams)', () => {
        expect(evaluatePolicyConditions('not json at all', ctx)).toBe(false);
        expect(evaluatePolicyConditions('"a bare string"', ctx)).toBe(false);
        expect(evaluatePolicyConditions(['an', 'array'], ctx)).toBe(false);
        expect(evaluatePolicyConditions(42, ctx)).toBe(false);
    });

    it('never grants via prototype-inherited registry members', () => {
        // 'toString' exists on Object.prototype; a naive `key in registry`
        // lookup would resolve it. The registry must only honor own entries.
        expect(evaluatePolicyConditions({ toString: true }, ctx)).toBe(false);
        expect(evaluatePolicyConditions({ constructor: true }, ctx)).toBe(false);
    });

    describe('extension seam (US3 — synthetic registry via the `registry` parameter)', () => {
        const syntheticRegistry: Readonly<Record<string, ConditionPredicate>> = Object.freeze({
            test_tenant_is: (value: unknown, evalCtx: ConditionEvaluationContext) => value === evalCtx.tenant_name,
        });

        it('grants when every key is supported and satisfied', () => {
            expect(evaluatePolicyConditions({ test_tenant_is: 'acme' }, ctx, syntheticRegistry)).toBe(true);
        });

        it('does not grant when a supported key is unsatisfied', () => {
            expect(evaluatePolicyConditions({ test_tenant_is: 'other' }, ctx, syntheticRegistry)).toBe(false);
        });

        it('does not grant on mixed supported-satisfied + unknown keys (conjunction)', () => {
            expect(evaluatePolicyConditions({ test_tenant_is: 'acme', not_a_thing: 1 }, ctx, syntheticRegistry)).toBe(false);
        });
    });
});

describe('unsupportedConditionKeys (FR-007 write-time primitive)', () => {
    it('returns [] for absent or empty conditions', () => {
        expect(unsupportedConditionKeys(undefined)).toEqual([]);
        expect(unsupportedConditionKeys(null)).toEqual([]);
        expect(unsupportedConditionKeys({})).toEqual([]);
    });

    it('names every unknown key, sorted', () => {
        expect(unsupportedConditionKeys({ zeta: 1, alpha: 2 })).toEqual(['alpha', 'zeta']);
    });

    it('honors a custom registry and reports only the unknown keys', () => {
        const registry: Readonly<Record<string, ConditionPredicate>> = { known: () => true };
        expect(unsupportedConditionKeys({ known: 1, unknown: 2 }, undefined, registry)).toEqual(['unknown']);
    });

    it('does not treat prototype members as supported', () => {
        expect(unsupportedConditionKeys({ toString: 1 })).toEqual(['toString']);
    });

    describe('shape scoping', () => {
        const stored = { field: 'is_mine', transition_fields: { 'status.a->b': 'within_policy' } };

        it('accepts the keys of a records grant on the entity shape', () => {
            expect(unsupportedConditionKeys(stored, 'entity')).toEqual([]);
        });

        it('rejects them on every other shape', () => {
            for (const shape of ['section', 'flow'] as const) {
                expect(unsupportedConditionKeys(stored, shape)).toEqual(['field', 'transition_fields']);
            }
        });

        it('without a shape, vocabulary membership alone decides', () => {
            expect(unsupportedConditionKeys(stored)).toEqual([]);
        });

        it('keys without a declared shape restriction are applicable everywhere (test-seam default)', () => {
            const registry: Readonly<Record<string, ConditionPredicate>> = { synthetic: () => true };
            expect(unsupportedConditionKeys({ synthetic: 1 }, 'entity', registry)).toEqual([]);
        });
    });
});
