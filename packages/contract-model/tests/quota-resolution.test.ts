// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0144 D4/D5 — how a declared quota bound resolves for the principal acting now.
 *
 * Two rules, and both are the kind that fail silently if nobody asserts them: MAX across the
 * actor's roles, and absence resolving to the PLATFORM DEFAULT rather than to "unlimited". The
 * second is what made `quotas` the right home for these bounds at all — before it, absence meant
 * opposite things one root apart.
 *
 * The defaults themselves are never restated here: the leaf SET is compared against the schema's
 * own shape, and the numbers are only ever compared to the constant that declares them.
 * Restating them in a test is the same defect as restating them in code — the test would keep
 * passing while the schema moved underneath it.
 *
 * Where the entries matter as a TENANT would write them, they are built by PARSING. A review
 * found the reason: this suite built `QuotaEntry[]` literals by hand and so could not see that
 * every parsed declaration carried all five leaves at the platform's number, which made the
 * leaf-by-leaf MAX below unreachable through the only path a tenant has.
 */

import {
    anyEntryDeclaresChainedActionsCap,
    CHAINED_ACTIONS_WHEN_UNDECLARED,
    CONTRACT_TURN_MAX_INTENTS,
    COMPOSITE_WRITE_WHEN_UNDECLARED,
    resolveChainedActionsCap,
    clampToCeiling,
    type ClampedBound,
    type QuotaCeilings,
    resolveCompositeWrite,
} from '../src/parser/quota-resolution.js';
import { COMPOSITE_WRITE_CEILING, CompositeWriteSchema, QuotaEntrySchema, QuotasConfigSchema } from '../src/parser/config-schemas.js';
import type { QuotaEntry } from '../src/domain/types/tenant-contract.js';

describe('quota bound resolution', () => {
    describe('the declared defaults', () => {
        it('name every leaf the schema declares, and are the only place the numbers are spelled', () => {
            expect(Object.keys(COMPOSITE_WRITE_WHEN_UNDECLARED).sort())
                .toEqual(Object.keys(CompositeWriteSchema.shape).sort());
            // The schema declares each leaf's RANGE and never its default, so parsing an empty
            // block yields an empty block. When the leaves carried `.default()`, this returned
            // all five — and every tenant who declared one leaf stored the other four at the
            // platform's number, which is what made a tightening unreachable.
            expect(CompositeWriteSchema.parse({})).toEqual({});
        });

        it('cap every leaf at the platform\'s ceiling, which the defaults sit under', () => {
            expect(Object.keys(COMPOSITE_WRITE_CEILING).sort()).toEqual(Object.keys(CompositeWriteSchema.shape).sort());
            for (const leaf of Object.keys(COMPOSITE_WRITE_CEILING) as Array<keyof typeof COMPOSITE_WRITE_CEILING>) {
                const ceiling = COMPOSITE_WRITE_CEILING[leaf];
                expect(COMPOSITE_WRITE_WHEN_UNDECLARED[leaf]).toBeLessThanOrEqual(ceiling);
                expect(CompositeWriteSchema.safeParse({ [leaf]: ceiling }).success).toBe(true);
                expect(CompositeWriteSchema.safeParse({ [leaf]: ceiling + 1 }).success).toBe(false);
            }
            // What a measurement showed a tenant could publish: two billion records held in one transaction.
            expect(QuotaEntrySchema.safeParse({ role: 'member', composite_write: { max_records: 2_000_000_000 } }).success).toBe(false);
            expect(QuotaEntrySchema.safeParse({ role: 'member', composite_write: { max_duration_ms: 2_000_000_000 } }).success).toBe(false);
        });

        it('bound a chained turn at ONE, which is what `planning_mode: disabled` meant', () => {
            // Load-bearing: the retired enum defaulted to `disabled`, so a contract that said
            // nothing about planning did not chain. Any other default here switches chaining ON
            // for every tenant that never asked for it.
            expect(CHAINED_ACTIONS_WHEN_UNDECLARED).toBe(1);
        });

        it('are frozen — one process-wide value, not a mutable singleton', () => {
            expect(Object.isFrozen(COMPOSITE_WRITE_WHEN_UNDECLARED)).toBe(true);
        });
    });

    describe('absence', () => {
        it('resolves to the platform default rather than to unlimited', () => {
            expect(resolveCompositeWrite([], ['public'])).toEqual(COMPOSITE_WRITE_WHEN_UNDECLARED);
            expect(resolveChainedActionsCap([], ['public'])).toBe(CHAINED_ACTIONS_WHEN_UNDECLARED);
        });

        it('resolves to the default for a role that declares no entry at all', () => {
            const quotas: QuotaEntry[] = [{ role: 'admin', max_chained_actions_per_turn: 9 }];
            expect(resolveChainedActionsCap(quotas, ['analyst'])).toBe(CHAINED_ACTIONS_WHEN_UNDECLARED);
        });
    });

    describe('MAX across the roles that DECLARE the bound', () => {
        it('takes the most permissive DECLARED bound', () => {
            const quotas: QuotaEntry[] = [
                { role: 'analyst', max_chained_actions_per_turn: 3 },
                { role: 'admin', max_chained_actions_per_turn: 7 },
            ];
            expect(resolveChainedActionsCap(quotas, ['analyst', 'admin'])).toBe(7);
        });

        it('lets a tenant tighten BELOW the platform default — the whole point of declaring one', () => {
            const quotas: QuotaEntry[] = [{ role: 'analyst', composite_write: { max_records: 2 } }];
            expect(resolveCompositeWrite(quotas, ['analyst']).max_records).toBe(2);
        });

        it('still tightens when the entries arrive the way a tenant writes them — PARSED', () => {
            // The same assertion as above, one layer out, and the layer is the whole point: the
            // hand-built literals could not see `.default()` materialising the other four leaves
            // at parse time. A second role declaring ANY leaf then declared `max_records: 200`
            // too, and the MAX handed it back.
            const quotas = QuotasConfigSchema.parse([
                { role: 'analyst', composite_write: { max_records: 2 } },
                { role: 'admin', composite_write: { max_depth: 9 } },
            ]);

            expect(quotas[0].composite_write).toEqual({ max_records: 2 });
            expect(resolveCompositeWrite(quotas, ['analyst', 'admin']).max_records).toBe(2);
            expect(resolveCompositeWrite(quotas, ['analyst', 'admin']).max_depth).toBe(9);
        });

        it('and the implicit `public` role does not drag that tightening back to the default', () => {
            // The defect a security review found in the version before this one. `getUserRoles`
            // appends `public` to EVERY actor (ADR-0112), and no contract declares these bounds
            // on `public` — so while a silent role contributed the DEFAULT to the MAX, every
            // actor carried 200 into the comparison and no tightening was ever reachable. The
            // per-role granularity that made `quotas` the right home was illusory in the only
            // direction a bound matters.
            const quotas: QuotaEntry[] = [{ role: 'analyst', composite_write: { max_records: 2 } }];
            expect(resolveCompositeWrite(quotas, ['analyst', 'public']).max_records).toBe(2);
        });

        it('resolves LEAF BY LEAF, so declaring one bound does not reset the others', () => {
            const quotas: QuotaEntry[] = [
                { role: 'analyst', composite_write: { max_records: 20 } },
                { role: 'admin', composite_write: { max_depth: 9 } },
            ];
            const resolved = resolveCompositeWrite(quotas, ['analyst', 'admin']);

            expect(resolved.max_records).toBe(20);   // only `analyst` declares it
            expect(resolved.max_depth).toBe(9);      // only `admin` declares it
            expect(resolved.max_duration_ms).toBe(COMPOSITE_WRITE_WHEN_UNDECLARED.max_duration_ms);
        });

        it('narrows to the turn\'s channel when one is given, and to the role\'s own row otherwise', () => {
            const quotas: QuotaEntry[] = [
                { role: 'public', max_chained_actions_per_turn: 5 },
                { role: 'public', channel: 'whatsapp', max_chained_actions_per_turn: 2 },
            ];

            expect(resolveChainedActionsCap(quotas, ['public'], 'whatsapp')).toBe(2);
            expect(resolveChainedActionsCap(quotas, ['public'], 'desk')).toBe(5);
            expect(resolveChainedActionsCap(quotas, ['public'])).toBe(5);
        });

        it('reads a narrowed row LEAF BY LEAF, so a row about turns does not silence a chaining bound', () => {
            // The shipped ADR-0141 use case: a row narrowed to one channel to carry a turn cap
            // there. It says nothing about chaining, and the role's own row says 5. Taking the
            // most specific ROW — the reading the conversation caps use, where absence means
            // unlimited — collapsed this to the platform's 1 on WhatsApp and 5 everywhere else,
            // for a tenant who never narrowed anything about chaining.
            const quotas: QuotaEntry[] = [
                { role: 'public', max_chained_actions_per_turn: 5 },
                { role: 'public', channel: 'whatsapp', caps: [{ measure: 'turns', scope: 'user', window: 'day', max: 20 }] },
            ];

            expect(resolveChainedActionsCap(quotas, ['public'], 'whatsapp')).toBe(5);
        });
    });

    describe('the guard that keeps a per-turn role read off the contracts that declare nothing', () => {
        // The caller resolves this bound on EVERY conversation turn, and reading the actor's
        // roles costs a database round trip. When no entry declares the bound the answer is the
        // platform default whatever roles the actor holds, so the read buys nothing — five of
        // the seven shipped contracts are in exactly that position.
        it('is false when no entry declares the bound, true when one does', () => {
            expect(anyEntryDeclaresChainedActionsCap([])).toBe(false);
            expect(anyEntryDeclaresChainedActionsCap([{ role: 'agent', caps: [{ measure: 'turns', scope: 'user', window: 'day', max: 50 }] }])).toBe(false);
            expect(anyEntryDeclaresChainedActionsCap([
                { role: 'agent', caps: [{ measure: 'turns', scope: 'user', window: 'day', max: 50 }] },
                { role: 'admin', max_chained_actions_per_turn: 4 },
            ])).toBe(true);
        });

        it('agrees with the resolver: false means the resolver would answer the default anyway', () => {
            const quotas: QuotaEntry[] = [{ role: 'agent', caps: [{ measure: 'turns', scope: 'user', window: 'day', max: 50 }] }];

            expect(anyEntryDeclaresChainedActionsCap(quotas)).toBe(false);
            // …for ANY role set, which is what makes skipping the lookup sound.
            expect(resolveChainedActionsCap(quotas, ['agent', 'admin', 'public'])).toBe(CHAINED_ACTIONS_WHEN_UNDECLARED);
            expect(resolveChainedActionsCap(quotas, [])).toBe(CHAINED_ACTIONS_WHEN_UNDECLARED);
        });
    });

    describe('a bound this path cannot honour is REFUSED at publish', () => {
        it('rejects `composite_write` narrowed to a channel', () => {
            // A composite write arrives through the record surface, which names no channel, so
            // `resolveCompositeWrite` reads only the role's own row. Storing the narrowed
            // declaration anyway is the defect this whole arc exists to close: a number the
            // tenant set, a 2xx, and the platform's default applied forever.
            const result = QuotasConfigSchema.safeParse([
                { role: 'agent', channel: 'whatsapp', composite_write: { max_records: 10 } },
            ]);

            expect(result.success).toBe(false);
            expect(result.success ? '' : result.error.issues[0].message)
                .toContain('cannot be narrowed to a channel');
        });

        it('rejects a `composite_write` block that declares no leaf', () => {
            // A present-but-empty block reads as a DECLARATION to the write path's fast-path
            // guard, so it costs an uncached role lookup to resolve every leaf to the platform
            // default it would have returned without asking.
            const result = QuotasConfigSchema.safeParse([{ role: 'agent', composite_write: {} }]);

            expect(result.success).toBe(false);
            expect(result.success ? '' : result.error.issues[0].message).toContain('declares no bound');
        });

        it('accepts the same bound on the role\'s own entry', () => {
            const parsed = QuotaEntrySchema.parse({ role: 'agent', composite_write: { max_records: 10 } });
            expect(parsed.composite_write).toEqual({ max_records: 10 });
        });
    });
});

describe('a plan\'s ceiling', () => {
    const quotas: QuotaEntry[] = [{ role: 'public', max_chained_actions_per_turn: 8 }];

    const chained = (bound: QuotaEntry[], ceilings: QuotaCeilings): ClampedBound =>
        clampToCeiling('max_chained_actions_per_turn', resolveChainedActionsCap(bound, ['public']), ceilings);

    it('resolves a chaining bound above the ceiling to it, and says what it did', () => {
        expect(chained(quotas, { max_chained_actions_per_turn: 3 })).toEqual({
            applied: 3,
            clamp: { bound: 'max_chained_actions_per_turn', declared: 8, ceiling: 3, applied: 3 },
        });
    });

    it('a downgrade lowers the stored bound with no publish, and an upgrade gives it back', () => {
        expect(chained(quotas, { max_chained_actions_per_turn: 20 })).toEqual({ applied: 8 });
        expect(chained(quotas, { max_chained_actions_per_turn: 3 }).applied).toBe(3);
        expect(chained(quotas, {})).toEqual({ applied: 8 });
    });

    it('an absent chaining bound keeps the platform\'s default, which is the lowest a ceiling may be', () => {
        expect(chained([], { max_chained_actions_per_turn: 3 })).toEqual({ applied: CHAINED_ACTIONS_WHEN_UNDECLARED });
        expect(chained([], { max_chained_actions_per_turn: 1 })).toEqual({ applied: CHAINED_ACTIONS_WHEN_UNDECLARED });
    });

    it('a declared value at the ceiling stands, an absent one takes it, and no ceiling changes nothing', () => {
        expect(clampToCeiling('max_total_turns_per_day', 10, { max_total_turns_per_day: 10 })).toEqual({ applied: 10 });
        expect(clampToCeiling('max_total_turns_per_day', undefined, { max_total_turns_per_day: 10 })).toEqual({
            applied: 10,
            clamp: { bound: 'max_total_turns_per_day', declared: null, ceiling: 10, applied: 10 },
        });
        expect(clampToCeiling('max_total_turns_per_day', undefined, {})).toEqual({ applied: undefined });
    });
});

describe('CONTRACT_TURN_MAX_INTENTS', () => {
    it('clears the 31 operations of the measured whole-contract spec and is a bound', () => {
        expect(CONTRACT_TURN_MAX_INTENTS).toBeGreaterThanOrEqual(31);
        expect(Number.isInteger(CONTRACT_TURN_MAX_INTENTS)).toBe(true);
    });
});
