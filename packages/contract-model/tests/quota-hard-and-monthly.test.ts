// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a quota entry may say about a ceiling: `enforcement`, and the caps list, which holds
 * the monthly token window beside every other turn and token cap.
 *
 * Every entry here is built by PARSING, the only path a tenant has, for the reason the sibling
 * `quota-resolution.test.ts` records: a hand-built literal cannot see what the parse does to it.
 */

import { CAP_SLOTS, CONVERSATION_CAP_KEYS, QuotaEntrySchema, QuotasConfigSchema, capBoundOf } from '../src/parser/config-schemas.js';

const tokensPerDay = { measure: 'tokens', scope: 'user', window: 'day', max: 1000 } as const;

describe('a quota entry\'s ceiling vocabulary', () => {
    it('admits `enforcement: hard` beside a cap, and stores it as written', () => {
        const parsed = QuotaEntrySchema.parse({ role: 'agent', enforcement: 'hard', caps: [tokensPerDay] });
        expect(parsed).toEqual({ role: 'agent', enforcement: 'hard', caps: [tokensPerDay] });
    });

    it('a soft entry is the default, and `soft` is writable', () => {
        expect(QuotaEntrySchema.parse({ role: 'agent', caps: [tokensPerDay] }).enforcement).toBe('soft');
        expect(QuotaEntrySchema.parse({ role: 'agent', enforcement: 'soft', caps: [tokensPerDay] }).enforcement).toBe('soft');
        expect(QuotaEntrySchema.safeParse({ role: 'agent', enforcement: 'firm', caps: [tokensPerDay] }).success).toBe(false);
    });

    it('an entry that declares no cap says `caps: []`, which is the default: unlimited', () => {
        expect(QuotaEntrySchema.parse({ role: 'agent' }).caps).toEqual([]);
        expect(QuotaEntrySchema.parse({ role: 'agent', caps: [] }).caps).toEqual([]);
    });

    it('refuses a `hard` entry that declares no turn or token cap: it would bind nothing', () => {
        const result = QuotaEntrySchema.safeParse({ role: 'agent', enforcement: 'hard', max_chained_actions_per_turn: 3 });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(['enforcement']);
        expect(result.error?.issues[0]?.message).toMatch(/declares none/);
    });

    it.each(CAP_SLOTS)('accepts `hard` beside the $measure/$scope/$window cap alone', (slot) => {
        const caps = [{ measure: slot.measure, scope: slot.scope, window: slot.window, max: 5 }];
        expect(QuotaEntrySchema.safeParse({ role: 'agent', enforcement: 'hard', caps }).success).toBe(true);
    });

    it('admits the two monthly token caps and refuses a value below 1', () => {
        const caps = [
            { measure: 'tokens', scope: 'user', window: 'month', max: 50_000 },
            { measure: 'tokens', scope: 'total', window: 'month', max: 9_000_000_000 },
        ];
        expect(QuotasConfigSchema.parse([{ role: 'public', caps }])[0]).toEqual({ role: 'public', enforcement: 'soft', caps });
        expect(QuotaEntrySchema.safeParse({ role: 'public', caps: [{ ...caps[0], max: 0 }] }).success).toBe(false);
        expect(QuotaEntrySchema.safeParse({ role: 'public', caps: [{ ...caps[1], max: 1.5 }] }).success).toBe(false);
    });
});

describe('the caps list', () => {
    it('refuses a combination the platform does not meter, naming the ones it does', () => {
        for (const cap of [
            { measure: 'tokens', scope: 'total', window: 'session', max: 5 },
            { measure: 'turns', scope: 'user', window: 'month', max: 5 },
            { measure: 'turns', scope: 'total', window: 'month', max: 5 },
        ]) {
            const result = QuotaEntrySchema.safeParse({ role: 'agent', caps: [cap] });
            expect(result.success).toBe(false);
            expect(result.error?.issues[0]?.message).toMatch(/is metered/);
            expect(result.error?.issues[0]?.message).toMatch(/turns\/user\/session/);
        }
    });

    it('refuses a duplicate combination in one entry', () => {
        const result = QuotaEntrySchema.safeParse({ role: 'agent', caps: [tokensPerDay, { ...tokensPerDay, max: 9 }] });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toMatch(/duplicate cap tokens\/user\/day/);
    });

    it('refuses an unknown measure and an unknown key', () => {
        expect(QuotaEntrySchema.safeParse({ role: 'agent', caps: [{ ...tokensPerDay, measure: 'cents' }] }).success).toBe(false);
        expect(QuotaEntrySchema.safeParse({ role: 'agent', caps: [{ ...tokensPerDay, soft: true }] }).success).toBe(false);
    });

    it('names each meterable combination by exactly one bound, and the plan vocabulary is that catalog', () => {
        expect(CAP_SLOTS).toHaveLength(10);
        expect(new Set(CONVERSATION_CAP_KEYS).size).toBe(CAP_SLOTS.length);
        for (const slot of CAP_SLOTS) expect(capBoundOf(slot.measure, slot.scope, slot.window)).toBe(slot.bound);
    });
});
