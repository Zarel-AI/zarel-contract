// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a model is told about a list's filter is derived from the vocabulary the door parses (`FILTER_OPS`), so
 * the words it is given are the wire operators, never a symbol (`=`) the door refuses, and a sealed value is told
 * the narrower operators it answers (`SEALED_FILTER_OPS`, `SEALED_TEXT_FILTER_OPS`).
 */
import { FILTER_OPS, SEALED_FILTER_OPS, SEALED_TEXT_FILTER_OPS, describeListFilter, sealedFilterOps } from '../src/domain/types/record';

describe('a list filter is told in the declared vocabulary', () => {
    it('names the three shapes and every operator of the door, in its words', () => {
        const told = describeListFilter();
        for (const op of FILTER_OPS) expect(told).toContain(op);
        expect(told).toContain('{"op"');
        expect(told).toMatch(/equal/i);
        expect(told).toMatch(/must all hold/);
    });

    it('a sealed value answers the sealed operators, and a text one the part-of-text operators too', () => {
        expect(sealedFilterOps(false)).toEqual([...SEALED_FILTER_OPS]);
        expect(sealedFilterOps(true)).toEqual([...SEALED_FILTER_OPS, ...SEALED_TEXT_FILTER_OPS]);
    });

    it('CONTROL — a symbol is never one of the words', () => {
        expect(describeListFilter()).not.toMatch(/\bby =/);
        expect(sealedFilterOps(true)).not.toContain('=');
    });
});
