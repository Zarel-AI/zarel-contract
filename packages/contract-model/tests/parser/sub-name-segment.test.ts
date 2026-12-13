// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';

import { FieldNameSchema, SlugCharacterRule, SlugSchema } from '../../src/parser/common.js';
import {
    isSafeSubNameSegment,
} from '../../src/domain/types/sub-name-segment.js';

/**
 * A name that becomes a segment of a transition's `<field>__<from>__<to>` sub_name must not
 * end with `_`, or the join reads back one character off: `status_` + `open` → `status___open`
 * → `status` + `_open`. A field name and a transition endpoint are both slugs, so the slug rule is
 * where it is refused.
 */
describe('a slug is a sub_name segment', () => {
    it.each([
        ['SlugSchema', SlugSchema],
        ['FieldNameSchema', FieldNameSchema],
    ] as const)('%s refuses a trailing "_", naming why', (_name, schema: z.ZodType) => {
        const result = schema.safeParse('status_');
        expect(result.success).toBe(false);
        expect(result.error?.issues.map((i) => i.message))
            .toEqual([expect.stringContaining('must not end with "_"')]);
    });

    it('accepts an inner "_"', () => {
        expect(SlugSchema.safeParse('in_review').success).toBe(true);
    });

    // The two rules are written apart — a zod schema and a predicate — so this is what holds them
    // together: no string the slug rule admits can fail to be a segment.
    it.each(['a', 'a_b', 'a1', 'a_1_b', 'status', 'a_', 'a__b', '_a', 'a.b', 'A', '1a', ''])(
        'every slug is a safe segment: %s',
        (candidate) => {
            if (SlugCharacterRule.safeParse(candidate).success) {
                expect(isSafeSubNameSegment(candidate)).toBe(true);
            }
        },
    );
});
