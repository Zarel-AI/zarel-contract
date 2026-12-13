// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// F9 (conditional-confirmation follow-up, 2026-07-27) — the staged-transition
// payload and the apply-time parser must be ONE schema, not two.
//
// `ManagementPayloadSchema.transition` used to be validated by a hand-maintained
// MIRROR of `StateTransitionSchema`. It drifted exactly as a mirror does: it never
// gained `effect` / `confirm_roles` and still named the rule key `description`
// after the rename to `message`. An operator editing a transition through the
// contract assistant therefore staged a transition whose guard had been silently
// stripped — the fail-open-on-omission shape `.strict()` exists to prevent.
//
// These tests assert the SHARED-VALUE property, not merely key parity: a drift
// test would report divergence after the fact, whereas one schema makes the
// divergence unrepresentable.

import { ManagementPayloadSchema } from '../src/schemas/intent';
import { StateTransitionSchema } from '../src/parser/entity-schemas';

/** Parse a transition the way a management intent actually delivers it. */
function stage(transition: Record<string, unknown>): ReturnType<typeof ManagementPayloadSchema.safeParse> {
    return ManagementPayloadSchema.safeParse({
        entity_name: 'apps', field_name: 'status', transition,
    });
}

describe('the staged transition payload IS the parser schema (F9)', () => {
    it('is the same schema value, so the two cannot drift', () => {
        expect(ManagementPayloadSchema.shape.transition.unwrap()).toBe(StateTransitionSchema);
    });

    it('carries `requires_reason` and `writes` through staging, and refuses the retired blocks', () => {
        const parsed = stage({ name: 'active->suspended', requires_reason: true, writes: ['note'] });
        expect(parsed.success).toBe(true);
        // The keys must SURVIVE the parse, not merely be tolerated by it — a stripped key is what silently ungated the transition.
        expect(parsed.success && parsed.data.transition?.requires_reason).toEqual(true);
        expect(parsed.success && parsed.data.transition?.writes).toEqual(['note']);
        expect(stage({ name: 'active->suspended', confirmation: true, approval: { quorum: 2 } }).success).toBe(false);
    });

    it('rejects an unknown key instead of dropping it', () => {
        // `efect: confirm` is the typo that must not stage clean.
        expect(stage({ name: 'active->suspended', efect: 'confirm' }).success).toBe(false);
    });

    it('refuses a transition `rules` key: a condition on a transition is a check', () => {
        expect(stage({ name: 'a->b', rules: [{ condition: 'true', message: 'rule_blocked' }] }).success).toBe(false);
    });

    describe('the transition invariants now bite at intent time, not only at apply', () => {
        const cases: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
            ['the retired confirm_roles key is refused', {
                name: 'a->b', confirm_roles: ['owner'],
            }],
            ['the retired allowed_roles key is refused: who takes a transition is an `update` grant', {
                name: 'a->b', allowed_roles: ['owner'],
            }],
            ['a transition carries no `approval`: the go-ahead of an act is a check\'s', {
                name: 'a->b', approval: { quorum: 1 },
            }],
            ['a transition carries no `confirmation`', {
                name: 'a->b', confirmation: true,
            }],
            ['`__` in an endpoint breaks the semantics sub_name encoding (ADR-0097)', {
                name: 'a->in__review',
            }],
        ];
        it.each(cases)('%s', (_label, transition) => {
            expect(stage(transition).success).toBe(false);
            expect(StateTransitionSchema.safeParse(transition).success).toBe(false);
        });
    });

    it('accepts a valid transition', () => {
        const transition = { name: 'active->suspended', requires_reason: true };
        expect(stage(transition).success).toBe(true);
        expect(StateTransitionSchema.safeParse(transition).success).toBe(true);
    });
});
