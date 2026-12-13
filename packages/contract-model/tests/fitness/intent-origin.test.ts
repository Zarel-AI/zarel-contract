// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-003 fitness gate (spec 20260712-conversation-rename / ADR-0129, updated
 * by ADR-0133: channels are tenant-DECLARED — the L0 schema shape-validates a
 * declared-channel id; reference validation happens at the runtime seams).
 *
 * System origin is explicit: the intent envelope's `source` is a discriminated
 * union on `origin` — `party` carries a `channel` (declared id), `system`
 * structurally carries NONE. No consumer may infer origin from a channel value
 * and mechanism/origin words (`system`, `conversation`, `event`) are RESERVED
 * as channel ids.
 */

import { IntentSourceSchema } from '../../src/schemas/intent-foundation';

const DECLARED_SHAPED = ['desk', 'mesa-de-ayuda', 'cobranzas', 'whatsapp-cloud-1'];

describe('QI-003 — intent origin is explicit', () => {
    it('rejects a source without an origin discriminator', () => {
        const r = IntentSourceSchema.safeParse({ channel_name: 'desk', compiler: 'direct' });
        expect(r.success).toBe(false);
    });

    it('accepts a party source with a declared-id-shaped channel_name', () => {
        for (const channel_name of DECLARED_SHAPED) {
            const r = IntentSourceSchema.safeParse({ origin: 'party', channel_name, compiler: 'direct' });
            expect({ channel_name, ok: r.success }).toEqual({ channel_name, ok: true });
        }
    });

    it('rejects a party source without a channel_name', () => {
        const r = IntentSourceSchema.safeParse({ origin: 'party', compiler: 'direct' });
        expect(r.success).toBe(false);
    });

    it('rejects non-slug channel_name values (shape validation)', () => {
        for (const channel_name of ['Mesa De Ayuda', 'UPPER', '9starts-with-digit', '']) {
            const r = IntentSourceSchema.safeParse({ origin: 'party', channel_name, compiler: 'direct' });
            expect({ channel_name, ok: r.success }).toEqual({ channel_name, ok: false });
        }
    });

    it('accepts a system source with no channel_name (compiler_model optional)', () => {
        expect(IntentSourceSchema.safeParse({ origin: 'system', compiler: 'rule-based' }).success).toBe(true);
        expect(IntentSourceSchema.safeParse({ origin: 'system', compiler: 'llm', compiler_model: 'm', confidence: 0.8 }).success).toBe(true);
    });

    it('rejects a system source that smuggles a channel_name', () => {
        const r = IntentSourceSchema.safeParse({ origin: 'system', channel_name: 'desk', compiler: 'direct' });
        expect(r.success).toBe(false);
    });

    it('rejects the reserved mechanism/origin words as channel_name ids', () => {
        for (const channel_name of ['system', 'conversation', 'event']) {
            const r = IntentSourceSchema.safeParse({ origin: 'party', channel_name, compiler: 'direct' });
            expect({ channel_name, ok: r.success }).toEqual({ channel_name, ok: false });
        }
    });
});

describe('QI-003 — provenance is one object, and a production fact rides its producer', () => {
    // `confidence` and `raw_input` used to sit at the intent ROOT as optionals, one
    // level above the object that answers the same question — so any intent could
    // assert either regardless of how it was produced. The placeholder built when
    // compilation FAILED did exactly that: `compiler: 'llm'`, `raw_input: ''`.
    const party = { origin: 'party', channel_name: 'desk' } as const;

    it('an LLM production REQUIRES both a score and the words it compiled', () => {
        expect(IntentSourceSchema.safeParse({
            ...party, compiler: 'llm', confidence: 0.9, raw_input: 'delete app 3',
        }).success).toBe(true);
        // Each half required independently — asserting only the pair would pass a
        // schema that required neither.
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'llm', confidence: 0.9 }).success).toBe(false);
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'llm', raw_input: 'x' }).success).toBe(false);
    });

    it('a non-LLM production CANNOT carry either — a parse error, not a stripped key', () => {
        // The direction that matters most: silently dropping the key would let a caller
        // believe it had recorded a score, and leave no trace that it had not.
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'direct', confidence: 0.9 }).success).toBe(false);
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'direct', raw_input: 'x' }).success).toBe(false);
        expect(IntentSourceSchema.safeParse({ origin: 'system', compiler: 'rule-based', confidence: 0.5 }).success).toBe(false);
    });

    it('the two axes stay independent — transport and production do not imply each other', () => {
        // A system intent can be LLM-produced: it has a score and no channel. A party
        // intent can be synthesised: it has a channel and no score. Collapsing the axes
        // would make one of these unrepresentable, and both occur in this repo.
        expect(IntentSourceSchema.safeParse({ origin: 'system', compiler: 'llm', confidence: 0.7 }).success).toBe(true);
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'direct' }).success).toBe(true);
        // …and a system LLM production still carries no user text: nobody typed it.
        expect(IntentSourceSchema.safeParse({
            origin: 'system', compiler: 'llm', confidence: 0.7, raw_input: 'x',
        }).success).toBe(false);
    });

    it('a score outside [0,1] is refused wherever it is allowed at all', () => {
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'llm', confidence: 1.5, raw_input: 'x' }).success).toBe(false);
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'llm', confidence: -0.1, raw_input: 'x' }).success).toBe(false);
    });

    it('an EMPTY raw_input is not a recorded input', () => {
        // The exact filler the failed-compilation placeholder used to write.
        expect(IntentSourceSchema.safeParse({ ...party, compiler: 'llm', confidence: 0.9, raw_input: '' }).success).toBe(false);
    });
});
