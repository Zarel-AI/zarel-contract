// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { compareCodeUnits } from '../src/compare-code-units';

describe('compareCodeUnits', () => {
    it('orders exactly as a bare `sort()` does — UTF-16 code units, case before collation', () => {
        const names = ['archive_order', 'Archive_order', 'archive-order', 'árchive', 'zeta', 'Zeta'];

        expect([...names].sort(compareCodeUnits)).toEqual([...names].sort());
        expect([...names].sort(compareCodeUnits)).toEqual(
            ['Archive_order', 'Zeta', 'archive-order', 'archive_order', 'zeta', 'árchive'],
        );
    });

    it('answers 0 for equal strings, so a tie falls through to the next key', () => {
        expect(compareCodeUnits('orders', 'orders')).toBe(0);
    });
});
