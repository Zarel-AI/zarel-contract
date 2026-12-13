// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { TransitionEndpointsSchema } from '../src/parser/transition-ref-schema.js';
import { StateTransitionSchema } from '../src/parser/transition-schemas.js';

describe('TransitionEndpointsSchema — one spelling of a transition', () => {
    it('reads "a->b" as the pair, and refuses the pair spelling it replaced', () => {
        expect(TransitionEndpointsSchema.parse('open->closed')).toEqual(['open', 'closed']);
        expect(TransitionEndpointsSchema.safeParse(['open', 'closed']).success).toBe(false);
    });
    it.each(['open', 'open->', '->closed', 'a->b->c', 'Open->closed', 'a-b->c', 'a>b'])('refuses %j', (raw) => {
        expect(TransitionEndpointsSchema.safeParse(raw).success).toBe(false);
    });
});

describe('StateTransitionSchema — `as` and `writes`', () => {
    const transition = { name: 'open->closed' };
    it('takes the action a transition IS, and the only other fields it may change', () => {
        const r = StateTransitionSchema.safeParse({ ...transition, as: 'close_order', writes: ['closed_reason'] });
        expect(r.success).toBe(true);
    });
    it('accepts `writes: []` as the default, and refuses a `writes` that repeats a field', () => {
        expect(StateTransitionSchema.parse({ ...transition, writes: [] }).writes).toEqual([]);
        expect(StateTransitionSchema.parse(transition).writes).toEqual([]);
        expect(StateTransitionSchema.safeParse({ ...transition, writes: ['a', 'a'] }).success).toBe(false);
    });
    it('refuses an `as` that is not a slug', () => {
        expect(StateTransitionSchema.safeParse({ ...transition, as: 'Close Order' }).success).toBe(false);
    });
});
