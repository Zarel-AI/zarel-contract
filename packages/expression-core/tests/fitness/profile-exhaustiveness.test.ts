// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-004 — every parsing site is scope-profiled across all THREE dimensions (spec task T019).
 *
 * The failure this gate exists to prevent is not "a site has the wrong profile" — it is "a site has
 * NO profile and therefore defaults permissive". A belt that silently admits everything at the one
 * place that is supposed to restrict is worse than no belt, because it reads as protection.
 *
 * So the assertions are: every site has a profile; every profile constrains nodes, operators AND
 * roots (not one dimension standing in for three); and the coupling is fail-loud at MODULE LOAD
 * rather than at first use.
 */

import { parseExpression } from '../../src/parser.js';
import { extractDependencies } from '../../src/expression-ast.js';
import {
    ACTOR_MEMBERS,
    EXPRESSION_SITES,
    OWN_FIELDS,
    assertEverySiteProfiled,
    assertExpressionScope,
    profileFor,
    profileForCheck,
    profileForSkillRule,
    type ExpressionSite,
    type ScopeProfile,
} from '../../src/scope-profile.js';
import { RESERVED_WORDS, reservedWordError } from '../../src/reserved-words.js';

/**
 * The 26 function and aggregation names that must stay USABLE AS FIELD NAMES (grammar §5).
 *
 * Test data, not source: the authority is the L1 function registry, and duplicating it in L0 src
 * would both shadow that registry and read as an inline field-type family enumeration (five of
 * these coincide with field-type names). Here it is simply the expectation being asserted.
 */
const UNRESERVED_FUNCTION_NAMES: ReadonlySet<string> = new Set([
    'sum', 'avg', 'min', 'max', 'count',
    'abs', 'ceil', 'floor', 'round', 'number',
    'date', 'time', 'datetime', 'period', 'duration',
    'now', 'today',
    'year', 'month', 'day', 'hour', 'minute', 'second', 'weekday',
    'contains', 'removes',
]);

const NARROW_SITES: readonly ExpressionSite[] = ['binding.assert', 'events.rule', 'skill.rule', 'mcp_tool.check', 'mcp_tool.input_assert'];

/**
 * `skill.rule`'s root vocabulary is the calling flow step's `input:` keys, so its REGISTRY entry
 * carries an empty one deliberately — a caller that reaches for the bare profile resolves nothing.
 * The parametrised narrow-parity cases below are about the operator and node dimensions, so they
 * need a root that resolves; this supplies the names those cases use and leaves every other site
 * exactly as it was.
 */
const narrowProfile = (site: ExpressionSite): ScopeProfile =>
    (site === 'skill.rule'
        ? profileForSkillRule(new Set(['amount', 'items', 'created_at', 'a', 'b', 'c']))
        : profileFor(site));

describe('QI-004 profile exhaustiveness', () => {
    it('declares a profile for every expression site', () => {
        expect(EXPRESSION_SITES).toEqual(
            ['computed', 'checks', 'binding.assert', 'events.rule', 'skill.rule', 'mcp_tool.check', 'mcp_tool.input_assert'],
        );
        for (const site of EXPRESSION_SITES) {
            expect(profileFor(site)).toBeDefined();
        }
    });

    it.each(EXPRESSION_SITES)('%s constrains all three dimensions plus mode, clock and adapter', (site) => {
        const p = profileFor(site);

        // 1. nodes
        expect(p.nodes.size).toBeGreaterThan(0);
        // 2. operators — a SEPARATE dimension. `%` is a Binary operator, so admitting `Binary`
        //    wholesale would admit it; a profile that only listed nodes could not express that.
        expect(p.operators.size).toBeGreaterThan(0);
        // 3. roots — never left undeclared, even when the answer is "defer to the type scope".
        expect(p.roots.kind === 'type-scope' || p.roots.kind === 'closed').toBe(true);

        expect(typeof p.clock).toBe('boolean');
        expect(['fail-closed', 'engine']).toContain(p.mode);
        expect(['engine-record', 'rule-context']).toContain(p.adapter);
        expect(p.site).toBe(site);
    });

    it('fails at MODULE LOAD when a site has no profile, rather than defaulting permissive', () => {
        // The coupling is a check scope-profile.ts runs at load over its own registry, so an
        // undeclared site cannot reach first use. Run that same function over a doctored registry:
        // a site with no entry, or one whose profile admits nothing, must throw.
        const computed = profileFor('computed');
        const unknown = 'brand_new_site' as ExpressionSite;
        expect(() => assertEverySiteProfiled(['computed'], { computed })).not.toThrow();
        expect(() => assertEverySiteProfiled(['computed', unknown], { computed })).toThrow(/'brand_new_site' has no ScopeProfile entry/);
        expect(() => assertEverySiteProfiled(['computed'], { computed: { nodes: new Set(), operators: computed.operators } }))
            .toThrow(/'computed' declares an empty node or operator set/);

        // And the real module loaded without throwing, which is the actual assertion: importing
        // scope-profile.ts at the top of this file would have crashed the suite otherwise.
    });

    describe('the narrow profiles are parity, not a widening', () => {
        it.each(NARROW_SITES)('%s rejects %% — an operator no rule site has ever supported', (site) => {
            const p = profileFor(site);
            expect(p.operators.has('%')).toBe(false);
            expect(() => assertExpressionScope(parseExpression('a % b'), p, 'e.f'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/operator '%' is not allowed/)]) }));
        });

        it.each(NARROW_SITES)('%s rejects `not` but admits unary `-`', (site) => {
            const p = narrowProfile(site);
            // A root each site actually admits, so this test isolates the OPERATOR dimension
            // rather than tripping over the root dimension.
            const root = site === 'binding.assert' || site === 'mcp_tool.input_assert' ? 'value' : site === 'mcp_tool.check' ? 'args.amount' : 'amount';

            expect(p.operators.has('not')).toBe(false);
            expect(p.operators.has('-')).toBe(true);
            expect(() => assertExpressionScope(parseExpression(`not ${root}`), p, 'e.f'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/operator 'not' is not allowed/)]) }));
            // `-x` parses at rule sites today, so `Unary` stays admitted for `-` (ADR-0137 D6.1).
            expect(() => assertExpressionScope(parseExpression(`${root} > -1`), p, 'e.f')).not.toThrow();
            expect(() => assertExpressionScope(parseExpression(`-${root}`), p, 'e.f')).not.toThrow();
        });

        it.each(NARROW_SITES)('%s rejects Aggregation, Call and Conditional', (site) => {
            const p = narrowProfile(site);
            for (const node of ['Aggregation', 'Call', 'Conditional'] as const) {
                expect(p.nodes.has(node)).toBe(false);
            }
            expect(() => assertExpressionScope(parseExpression('items.count() > 0'), p, 'e.f'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'Aggregation' is not allowed/)]) }));
            expect(() => assertExpressionScope(parseExpression('year(created_at) > 2020'), p, 'e.f'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'Call' is not allowed/)]) }));
            expect(() => assertExpressionScope(parseExpression('a ? b : c'), p, 'e.f'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'Conditional' is not allowed/)]) }));
        });

        // An external tool's guard reads the call's arguments and nothing else.
        it('mcp_tool.check admits `args.<name>` at one hop, and no bare field, entity or deeper chain', () => {
            const p = profileFor('mcp_tool.check');
            expect(() => assertExpressionScope(parseExpression('args.amount_cents > 100000'), p, 'stripe.charge.big')).not.toThrow();
            for (const outside of ['amount_cents > 1', 'orders.total > 1', 'args.card.number == 1', 'persisted.amount > 1']) {
                expect(() => assertExpressionScope(parseExpression(outside), p, 'stripe.charge.big')).toThrow();
            }
        });

        // ADR-0152 D5 — and who the call is for, `actor.<member>`, whose members are a fixed vocabulary.
        it('mcp_tool.check admits `actor.<member>` for every ACTOR_MEMBERS member, and no other member of actor', () => {
            const p = profileFor('mcp_tool.check');
            for (const member of ACTOR_MEMBERS) {
                expect(() => assertExpressionScope(parseExpression(`actor.${member} == args.owner`), p, 'crm.lookup.mine')).not.toThrow();
            }
            expect(() => assertExpressionScope(parseExpression('actor.roles == args.owner'), p, 'crm.lookup.mine'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'actor' has no member 'roles'/)]) }));
            expect(() => assertExpressionScope(parseExpression('actor.user_name.x == 1'), p, 'crm.lookup.mine')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/too many segments/)]) }));
        });

        // `<reference>.<field>` is structural here, as at `binding.assert`: that the base IS a
        // reference argument (so `persisted.x` and `args.x` are not) is the reference pass's.
        it('mcp_tool.input_assert admits value, actor.<member> and one-hop <reference>.<field>', () => {
            const p = profileFor('mcp_tool.input_assert');
            for (const ok of ['value > 0', 'value == actor.user_name', 'account.owner == actor.user_name']) {
                expect(() => assertExpressionScope(parseExpression(ok), p, 'crm.lookup.account')).not.toThrow();
            }
            for (const outside of ['amount > 0', 'actor.role == 1', 'value.x == 1', 'account.owner.name == 1']) {
                expect(() => assertExpressionScope(parseExpression(outside), p, 'crm.lookup.account')).toThrow();
            }
        });

        it('skill.rule admits exactly the input keys its caller binds, and no member base at all', () => {
            const p = profileForSkillRule(new Set(['requested_amount', 'current_limit']));
            const ok = (t: string): void =>
                expect(() => assertExpressionScope(parseExpression(t), p, 'e.f')).not.toThrow();
            const bad = (t: string, re: RegExp): void =>
                expect(() => assertExpressionScope(parseExpression(t), p, 'e.f')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(re)]) }));

            ok('requested_amount <= current_limit * 1.25');

            // The three flow roots stay admissible at ONE hop — what strict member resolution can
            // honour. The retired evaluator took them at arbitrary depth through the template
            // resolver, which nothing can validate and which stringified the value on the way.
            ok('state.threshold > 0');
            ok('trigger.expected == current_limit');

            bad('credit_score >= 700', /identifier 'credit_score' is not allowed/);
            bad('a.b.c > 0', /too many segments/);
            bad('state.user.role > 0', /too many segments/);
        });

        it('binding.assert admits exactly value, persisted.<field> and <reference>.<field>', () => {
            const p = profileFor('binding.assert');
            const ok = (t: string): void =>
                expect(() => assertExpressionScope(parseExpression(t), p, 'e.f')).not.toThrow();
            const bad = (t: string, re: RegExp): void =>
                expect(() => assertExpressionScope(parseExpression(t), p, 'e.f')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(re)]) }));

            ok('value <= persisted.billed_amount');
            ok('value <= quote.cap');
            ok('value > 0');

            bad('other_field > 0', /identifier 'other_field' is not allowed/);
            bad('value.cap > 0', /'value' is a scalar and has no fields/);
            bad('a.b.c > 0', /too many segments/);
        });

        it('the rich sites defer roots to the type scope rather than restating it', () => {
            for (const site of ['computed', 'checks'] as const) {
                expect(profileFor(site).roots.kind).toBe('type-scope');
            }
            // Deferring is not the same as skipping: nodes and operators still bind.
            expect(() => assertExpressionScope(parseExpression('items.sum(x) % 2'), profileFor('computed')))
                .not.toThrow();
        });

        it('the event site admit any own field as a bare root', () => {
            for (const site of ['events.rule'] as const) {
                const roots = profileFor(site).roots;
                expect(roots.kind).toBe('closed');
                if (roots.kind === 'closed') expect(roots.bare).toBe(OWN_FIELDS);
            }
            expect(() => assertExpressionScope(parseExpression('pending_invite != null'), profileFor('events.rule')))
                .not.toThrow();

            // `persisted` is NOT admitted by the trigger-less event profile (Stage 6 / T043):
            // whether a pre-change value exists is a property of the TRIGGER, so the site profile
            // alone fails closed and `profileForEventTrigger` is what opens it. Defaulting
            // permissive here would reintroduce the very defect QI-005 closes.
            expect(() => assertExpressionScope(parseExpression('persisted.status != status'), profileFor('events.rule')))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/persisted/)]) }));
        });
    });

    describe('the clock dimension is declared per site', () => {
        it('admits clock functions at checks only, matching the existing ExpressionSurface gate', () => {
            expect(profileFor('checks').clock).toBe(true);
            expect(profileFor('computed').clock).toBe(false);
            for (const site of NARROW_SITES) expect(profileFor(site).clock).toBe(false);
        });
    });

    describe('the reverse-aggregation placement is declared per site', () => {
        // The ONE evaluator that resolves `<entity>@<backRef>.fn()` is the computed engine's SQL
        // push, and it takes only an expression that IS the aggregation. Everywhere else the
        // in-memory context has no rows of another entity, so a reverse aggregation would count
        // an empty collection — `transfers@payee.count() > 5` as a `deny` check never fired.
        const REVERSE = 'transfers@payee.count()';

        it('admits one at computed only, and there only as the whole expression', () => {
            expect(profileFor('computed').reverseAggregation).toBe('whole-expression');
            expect(profileFor('checks').reverseAggregation).toBe('lookup');
            for (const site of EXPRESSION_SITES.filter(s => s !== 'computed' && s !== 'checks')) {
                expect(profileFor(site).reverseAggregation).toBe('refused');
            }
        });

        it('computed: the whole expression passes, a composed one is refused', () => {
            const computed = profileFor('computed');
            expect(() => assertExpressionScope(parseExpression(REVERSE), computed)).not.toThrow();
            expect(() => assertExpressionScope(parseExpression('transfers@payee.sum(amount, amount > 1)'), computed))
                .not.toThrow();
            expect(() => assertExpressionScope(parseExpression(`${REVERSE} > 5`), computed))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/reverse aggregation 'transfers@payee\.count\(\)' must be the whole expression at 'computed'/)]) }));
            expect(() => assertExpressionScope(parseExpression(`items.sum(${REVERSE})`), computed))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/must be the whole expression/)]) }));
        });

        it.each([
            REVERSE, `${REVERSE} > 5`, `not (${REVERSE} == 0)`, `amount > 1 ? ${REVERSE} : 0`,
        ])('checks refuses the unrooted `%s`, naming the root it needs', (expression) => {
            for (const profile of [profileFor('checks'), profileForCheck(['update']), profileForCheck(['create'])]) {
                expect(() => assertExpressionScope(parseExpression(expression), profile))
                    .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/reverse aggregation 'transfers@payee\.count\(\.\.\.\)' has no root at 'checks'.*<reference>\.transfers@payee.*computed field/)]) }));
            }
        });

        const LOOKUP = 'professional.working_hours@professional.max(closes_at, weekday == weekday(written.starts_at))';
        it.each([LOOKUP, `${LOOKUP} > 5`, `time(ends_at) <= ${LOOKUP} and ${LOOKUP} != null`])(
            'checks admits the lookup `%s`, composed or not', (expression) => {
                for (const profile of [profileFor('checks'), profileForCheck(['update']), profileForCheck(['create'])]) {
                    expect(() => assertExpressionScope(parseExpression(expression), profile)).not.toThrow();
                }
            },
        );

        it('a lookup is refused at computed, naming that only checks read one', () => {
            expect(() => assertExpressionScope(parseExpression(LOOKUP), profileFor('computed')))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/lookup 'professional\.working_hours@professional\.max\(\.\.\.\)' is not allowed at 'computed'/)]) }));
        });

        it.each(['binding.assert', 'events.rule', 'skill.rule', 'mcp_tool.check'] as const)(
            'a lookup is refused at %s, whose profile admits no aggregation at all', (site) => {
                expect(() => assertExpressionScope(parseExpression(LOOKUP), profileFor(site))).toThrow();
            },
        );

        it('a lookup\'s chain of hops is a parse error naming why', () => {
            expect(() => parseExpression('a.b.working_hours@professional.max(closes_at)'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/ONE reference of the written record/)]) }));
        });

        it('a lookup depends on the reference it is rooted at and on the written fields its filter names', () => {
            expect(extractDependencies(parseExpression(LOOKUP))).toEqual([
                { field: 'professional' },
                { entity: 'working_hours', field: '*', backRef: 'professional', via: 'professional' },
                { entity: 'working_hours', field: 'closes_at', backRef: 'professional', via: 'professional' },
                { entity: 'working_hours', field: 'weekday', backRef: 'professional', via: 'professional' },
                { field: 'starts_at' },
            ]);
        });

        it('checks still admits a FORWARD aggregation over a `reference[]` collection', () => {
            expect(() => assertExpressionScope(parseExpression('items.count() > 5'), profileFor('checks'))).not.toThrow();
        });
    });

    describe('reserved words (T024 / grammar contract §5)', () => {
        it('reserves exactly 10 words', () => {
            expect([...RESERVED_WORDS].sort()).toEqual(
                ['actor', 'and', 'false', 'not', 'null', 'or', 'persisted', 'true', 'value', 'written'],
            );
        });

        it('leaves all 26 function and aggregation names UNRESERVED', () => {
            expect(UNRESERVED_FUNCTION_NAMES.size).toBe(26);
            for (const name of UNRESERVED_FUNCTION_NAMES) {
                expect(RESERVED_WORDS.has(name)).toBe(false);
                expect(reservedWordError(name, 'field')).toBeUndefined();
            }
            // The concrete case that makes this non-negotiable: `year` is an ordinary field name
            // (`fleet_vehicle.yaml` declared `vehicles.year` until it was deleted).
            expect(reservedWordError('year', 'field', 'vehicles.year')).toBeUndefined();
            expect(parseExpression('year')).toEqual({ type: 'Identifier', name: 'year' });
            expect(parseExpression('year(created_at)').type).toBe('Call');
        });

        it('rejects a reserved word as an entity or field name, naming the word and the site', () => {
            for (const word of RESERVED_WORDS) {
                expect(reservedWordError(word, 'field', 'orders.' + word)).toContain(word);
                expect(reservedWordError(word, 'entity')).toContain('entity name');
            }
        });
    });
});
