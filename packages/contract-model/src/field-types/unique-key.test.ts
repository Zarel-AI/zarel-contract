// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-002 (ADR-0124 §D5 step 4) — the `uniqueKey` classification.
 *
 * Pins each field type's uniqueness-keying discipline: `datetime` is `value_instant`-keyed
 * (`uniqueKey: 'instant'`), every other type — INCLUDING `date` — is `value_text`-keyed
 * (`uniqueKey: 'text'`). This is deliberately DISTINCT from `storage` (`date`/`datetime` are both
 * `storage: 'instant'` for comparison, but only `datetime` is instant-keyed for uniqueness), so it
 * cannot be derived from `storage` and earns its own metadatum.
 */
import type { FieldTypeName } from './index.js';
import { meta, metas, namesWhere } from './index.js';

const EXPECTED_UNIQUE_KEY: Record<string, 'text' | 'instant'> = {
    string: 'text',
    number: 'text',
    boolean: 'text',
    enum: 'text',
    date: 'text', // compares-as-instant (storage) but uniques-as-TEXT
    datetime: 'instant',
    time: 'text',
    period: 'text',
    duration: 'text',
    reference: 'text',
    'reference[]': 'text',
    currency: 'text',
    address: 'text',
    geolocation: 'text',
    markdown: 'text',
};

describe('uniqueKey metadatum (ADR-0124 §D5 step 4)', () => {
    it.each(Object.entries(EXPECTED_UNIQUE_KEY))('uniqueKey(%s) = %s', (name, expected) => {
        expect(meta(name as FieldTypeName).uniqueKey).toBe(expected);
    });

    it('the instant-keyed set is exactly {datetime}', () => {
        expect([...namesWhere((d) => d.uniqueKey === 'instant')]).toEqual(['datetime']);
    });

    it('every type has a uniqueKey (total)', () => {
        expect(metas().every((d) => d.uniqueKey === 'text' || d.uniqueKey === 'instant')).toBe(true);
    });

    it('uniqueKey is INDEPENDENT of storage — date is storage instant but uniqueKey text', () => {
        expect(meta('date').storage).toBe('instant');
        expect(meta('date').uniqueKey).toBe('text');
        expect(meta('datetime').storage).toBe('instant');
        expect(meta('datetime').uniqueKey).toBe('instant');
    });
});
