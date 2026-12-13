// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    type ConditionEvaluationContext,
    type ConditionPredicate,
    SUPPORTED_CONDITION_KEYS,
    LLM_PROVIDER_ATTRIBUTE,
    EMBEDDING_PROVIDER_ATTRIBUTE,
    evaluatePolicyConditions,
    unsupportedConditionKeys,
    conditionsWithinBounds,
    conditionsEquivalent,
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

    it('ships the Cat-2 provider keys as the S5b-a closed vocabulary', () => {
        expect(Object.keys(SUPPORTED_CONDITION_KEYS).sort()).toEqual(['embedding_providers', 'field', 'llm_providers', 'transition_fields']);
        expect(Object.isFrozen(SUPPORTED_CONDITION_KEYS)).toBe(true);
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

describe('provider keys (ADR-0102 S5b-a, Cat-2 — FR-005/FR-006/FR-007)', () => {
    const attributed = (attrs: Record<string, string>): ConditionEvaluationContext =>
        ({ ...ctx, attributes: attrs });

    it('satisfies an UNattributed evaluation (constrains only provider-attributed ops)', () => {
        expect(evaluatePolicyConditions({ llm_providers: ['gemini'] }, ctx)).toBe(true);
        expect(evaluatePolicyConditions({ embedding_providers: [] }, ctx)).toBe(true);
    });

    it('grants when the requested provider is in the allow-list', () => {
        expect(evaluatePolicyConditions(
            { llm_providers: ['anthropic', 'gemini'] },
            attributed({ [LLM_PROVIDER_ATTRIBUTE]: 'gemini' }),
        )).toBe(true);
        expect(evaluatePolicyConditions(
            { embedding_providers: ['openai'] },
            attributed({ [EMBEDDING_PROVIDER_ATTRIBUTE]: 'openai' }),
        )).toBe(true);
    });

    it('denies when the requested provider is outside the allow-list', () => {
        expect(evaluatePolicyConditions(
            { llm_providers: ['anthropic', 'gemini'] },
            attributed({ [LLM_PROVIDER_ATTRIBUTE]: 'bedrock' }),
        )).toBe(false);
        expect(evaluatePolicyConditions(
            { embedding_providers: [] },
            attributed({ [EMBEDDING_PROVIDER_ATTRIBUTE]: 'gemini' }),
        )).toBe(false);
    });

    it('the two families are independent attributes', () => {
        // An LLM-attributed evaluation leaves the embedding key unattributed
        // (satisfied), and vice versa — each family constrains its own ops.
        const both = { llm_providers: ['gemini'], embedding_providers: ['openai'] };
        expect(evaluatePolicyConditions(both, attributed({ [LLM_PROVIDER_ATTRIBUTE]: 'gemini' }))).toBe(true);
        expect(evaluatePolicyConditions(both, attributed({ [LLM_PROVIDER_ATTRIBUTE]: 'openai' }))).toBe(false);
        expect(evaluatePolicyConditions(both, attributed({ [EMBEDDING_PROVIDER_ATTRIBUTE]: 'openai' }))).toBe(true);
    });

    it('fails closed on malformed allow-list values, attributed or not', () => {
        for (const bad of ['gemini', { gemini: true }, [1, 2], ['gemini', 7], null, 42]) {
            expect(evaluatePolicyConditions({ llm_providers: bad }, ctx)).toBe(false);
            expect(evaluatePolicyConditions(
                { llm_providers: bad },
                attributed({ [LLM_PROVIDER_ATTRIBUTE]: 'gemini' }),
            )).toBe(false);
        }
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

    describe('shape scoping (S5b-a, FR-009)', () => {
        it('accepts provider keys on the runtime_system shape', () => {
            expect(unsupportedConditionKeys(
                { llm_providers: ['gemini'], embedding_providers: ['openai'] },
                'runtime_system',
            )).toEqual([]);
        });

        it('rejects provider keys on every other shape', () => {
            for (const shape of ['section', 'entity', 'flow'] as const) {
                expect(unsupportedConditionKeys({ llm_providers: ['gemini'] }, shape))
                    .toEqual(['llm_providers']);
                expect(unsupportedConditionKeys({ embedding_providers: ['openai'] }, shape))
                    .toEqual(['embedding_providers']);
            }
        });

        it('without a shape, vocabulary membership alone decides (back-compat)', () => {
            expect(unsupportedConditionKeys({ llm_providers: ['gemini'] })).toEqual([]);
        });

        it('keys without a declared shape restriction are applicable everywhere (test-seam default)', () => {
            const registry: Readonly<Record<string, ConditionPredicate>> = { synthetic: () => true };
            expect(unsupportedConditionKeys({ synthetic: 1 }, 'entity', registry)).toEqual([]);
        });
    });
});

describe('conditionsEquivalent (S5b-a — the converge updated-leg diff)', () => {
    it('absent / null / {} are all equivalent (unconstrained)', () => {
        expect(conditionsEquivalent(undefined, null)).toBe(true);
        expect(conditionsEquivalent({}, null)).toBe(true);
        expect(conditionsEquivalent('{}', undefined)).toBe(true);
    });

    it('jsonb key-order and string/object representation do not matter', () => {
        const a = { llm_providers: ['gemini'], embedding_providers: ['openai'] };
        const b = JSON.stringify({ embedding_providers: ['openai'], llm_providers: ['gemini'] });
        expect(conditionsEquivalent(a, b)).toBe(true);
    });

    it('value differences are detected (array order is significant)', () => {
        expect(conditionsEquivalent({ llm_providers: ['a', 'b'] }, { llm_providers: ['b', 'a'] })).toBe(false);
        expect(conditionsEquivalent({ llm_providers: ['a'] }, { llm_providers: ['a', 'b'] })).toBe(false);
    });

    it('malformed values never equal a valid object (and never read unconstrained)', () => {
        expect(conditionsEquivalent('junk', { llm_providers: ['a'] })).toBe(false);
        expect(conditionsEquivalent('junk', null)).toBe(false);
        expect(conditionsEquivalent('junk', 'junk')).toBe(true);
    });
});

describe('conditionsWithinBounds (ADR-0102 S5b-a, FR-010 — ceiling containment)', () => {
    const bounds = { llm_providers: ['anthropic', 'gemini'], embedding_providers: ['gemini'] };

    it('an unconstrained envelope allows any tenant conditions', () => {
        expect(conditionsWithinBounds(undefined, undefined)).toBe(true);
        expect(conditionsWithinBounds({ llm_providers: ['x'] }, null)).toBe(true);
        expect(conditionsWithinBounds(undefined, {})).toBe(true);
    });

    it('subset values pass', () => {
        expect(conditionsWithinBounds(
            { llm_providers: ['gemini'], embedding_providers: ['gemini'] },
            bounds,
        )).toBe(true);
        expect(conditionsWithinBounds(
            { llm_providers: [], embedding_providers: [] },
            bounds,
        )).toBe(true);
    });

    it('absent tenant conditions exceed a conditioned envelope (the S5b-a bypass)', () => {
        expect(conditionsWithinBounds(undefined, bounds)).toBe(false);
        expect(conditionsWithinBounds(null, bounds)).toBe(false);
        expect(conditionsWithinBounds({}, bounds)).toBe(false);
    });

    it('a missing envelope key in the tenant conditions exceeds', () => {
        expect(conditionsWithinBounds({ llm_providers: ['gemini'] }, bounds)).toBe(false);
    });

    it('superset values exceed', () => {
        expect(conditionsWithinBounds(
            { llm_providers: ['anthropic', 'gemini', 'bedrock'], embedding_providers: ['gemini'] },
            bounds,
        )).toBe(false);
    });

    it('malformed values on either side fail closed', () => {
        expect(conditionsWithinBounds('junk', bounds)).toBe(false);
        expect(conditionsWithinBounds({ llm_providers: 'gemini', embedding_providers: ['gemini'] }, bounds)).toBe(false);
        expect(conditionsWithinBounds({ llm_providers: ['gemini'] }, { llm_providers: 'gemini' })).toBe(false);
        expect(conditionsWithinBounds({ llm_providers: ['gemini'] }, 'junk')).toBe(false);
    });

    it('tenant-only extra keys are further narrowing — allowed', () => {
        expect(conditionsWithinBounds(
            { llm_providers: ['gemini'], embedding_providers: ['gemini'], extra_key: ['x'] },
            bounds,
        )).toBe(true);
    });

    it('normalizes JSONB-string inputs on both sides', () => {
        expect(conditionsWithinBounds(
            JSON.stringify({ llm_providers: ['gemini'], embedding_providers: ['gemini'] }),
            JSON.stringify(bounds),
        )).toBe(true);
        expect(conditionsWithinBounds(
            JSON.stringify({ llm_providers: ['bedrock'], embedding_providers: ['gemini'] }),
            JSON.stringify(bounds),
        )).toBe(false);
    });
});
