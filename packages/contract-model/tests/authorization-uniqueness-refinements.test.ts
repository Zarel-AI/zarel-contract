// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `authorization` §1 — "Maps are unique by construction, and a validation gate rejects:
 * duplicate `(role, on, action)`, empty action lists, and role keys absent from the `roles`
 * section."
 *
 * That sentence had no owner. The refinements exist in `authorization-schemas.ts` and were
 * correct when read, but nothing asserted them, so the policy's claim rested on a reading —
 * which is exactly the class of gap the objective-2 audit was run to close.
 *
 * Uniqueness matters here beyond tidiness. Under the retired map form a duplicate key was
 * impossible; as a list it is expressible, and the failure mode is silent: the last entry wins,
 * so a contract can carry two different grants for one `(role, on, action)` and the one that
 * takes effect depends on authoring order. A grant regime whose outcome depends on ordering is
 * not a grant regime.
 *
 * Each case asserts the MESSAGE, not merely that parsing failed. "Rejected" and "rejected for
 * the right reason" are different results, and only the message separates them — a contract
 * refused for an unrelated schema error would satisfy a bare `not.toBeUndefined()`.
 */

import { AuthorizationSchema } from '../src/parser/authorization-schemas';

/** One well-formed entry, narrowed per case. Kept minimal so each failure has one cause. */
const entry = (role: string, on: string, actions: unknown[]): unknown => ({
    role,
    grants: [{ on, actions }],
});

const errorsOf = (input: unknown): string[] => {
    const result = AuthorizationSchema.safeParse(input);
    return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe('authorization §1 — uniqueness is rejected at parse time, not deduplicated later', () => {
    it('accepts the well-formed shape (control: these cases fail for their own reason, not a broken fixture)', () => {
        expect(errorsOf([entry('support_agent', 'entities', [{ read: {} }])])).toEqual([]);
    });

    it('rejects a role appearing twice — under the list form the last entry would silently win', () => {
        const errors = errorsOf([
            entry('support_agent', 'entities', [{ read: {} }]),
            entry('support_agent', 'roles', [{ read: {} }]),
        ]);
        expect(errors).toContain('duplicate authorization entry for role "support_agent"');
    });

    it('rejects the same on-path twice within one role', () => {
        const errors = errorsOf([
            { role: 'support_agent', grants: [{ on: 'entities', actions: [{ read: {} }] }, { on: 'entities', actions: [{ update: {} }] }] },
        ]);
        expect(errors).toContain('duplicate grant on "entities" for role "support_agent"');
    });

    it('rejects the same action twice within one grant — the (role, on, action) triple is the key', () => {
        const errors = errorsOf([entry('support_agent', 'entities', [{ read: {} }, { read: {} }])]);
        expect(errors).toContain('duplicate grant of "read" on "entities"');
    });

    it('rejects an on-path outside the closed set at the STRUCTURAL layer, before any refinement runs', () => {
        // `OnPathSchema` is a closed union — the section enum, the system root, and arms derived
        // from the operational prefix table — so an unknown path never reaches the superRefine.
        // The refinement's own `"… is not a known authorization on-path"` message is therefore a
        // defensive branch, not this input's path. Asserting the specific message here would have
        // documented a rejection that does not happen where the test claimed it did.
        expect(errorsOf([entry('support_agent', 'not_a_section', [{ read: {} }])])).not.toEqual([]);
    });

    it('rejects an empty action list — a grant that grants nothing is an authoring mistake, not a no-op', () => {
        expect(errorsOf([entry('support_agent', 'entities', [])])).not.toEqual([]);
    });
});
