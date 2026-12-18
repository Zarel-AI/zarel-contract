/**
 * QI-002 (spec 20261216-200929-contract-provenance, T010): every producer value states every behaviour of its rule.
 *
 * The rule is a record keyed by `Producer`, held exhaustive by `satisfies`: a producer with no rule, or a rule
 * missing a behaviour, fails the typecheck where the record is declared. That half is a compile-time fact, and a
 * fitness test whose only census is a `@ts-expect-error` cannot be measured (a mutant makes the suite fail to
 * load, `docs/measured/gates/1435-*`), so this file states the same census at run time too, over the values the
 * module exports: every producer, every behaviour, each answered by a value its behaviour admits.
 */

import {
    PRODUCERS,
    PRODUCER_BEHAVIOURS,
    PRODUCER_RULES,
    type Producer,
    type ProducerRule,
} from '../../src/domain/provenance/producer-rule';

describe('QI-002 — every producer states every behaviour of its rule', () => {
    it('the rule names exactly the producers, no more and no fewer', () => {
        expect(Object.keys(PRODUCER_RULES).sort()).toEqual([...PRODUCERS].sort());
        expect([...PRODUCERS].sort()).toEqual(['capability', 'derived', 'parent', 'platform', 'tenant']);
    });

    it.each([...PRODUCERS])('producer `%s` answers every behaviour, each with a value it admits', (producer) => {
        const rule: ProducerRule = PRODUCER_RULES[producer];
        expect(Object.keys(rule).sort()).toEqual(Object.keys(PRODUCER_BEHAVIOURS).sort());
        for (const [behaviour, admitted] of Object.entries(PRODUCER_BEHAVIOURS)) {
            const answer = (rule as unknown as Record<string, unknown>)[behaviour];
            expect({ producer, behaviour, admitted: (admitted as readonly unknown[]).includes(answer) })
                .toEqual({ producer, behaviour, admitted: true });
        }
    });

    it('a rule with a behaviour missing, or a producer missing, does not type-check', () => {
        const tenant = PRODUCER_RULES.tenant;
        const { exported: _dropped, ...partial } = tenant;
        // @ts-expect-error — a rule without `exported` is not a `ProducerRule`.
        const missingBehaviour: ProducerRule = partial;
        const { derived: _gone, ...fewer } = PRODUCER_RULES;
        // @ts-expect-error — a record without `derived` is not a rule for every producer.
        const missingProducer: { readonly [P in Producer]: ProducerRule } = fewer;
        expect([missingBehaviour, missingProducer]).toHaveLength(2);
    });
});
