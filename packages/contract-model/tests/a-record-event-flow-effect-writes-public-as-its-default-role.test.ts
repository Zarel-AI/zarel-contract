// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An absent `as_role` on a record-event rule's flow effect means "what every principal holds":
 * `public`. That meaning is now writable, and only a record-event rule may write it: a schedule, due or refusal source
 * has no actor and must name a real role.
 */
import { EventRuleSchema, FlowEffectSchema } from '../src/parser/event-schemas.js';

const flow = (as_role?: string): Record<string, unknown> => ({ type: 'flow', start: 'welcome', ...(as_role === undefined ? {} : { as_role }), payload: {} });

describe('a flow effect writes its default role', () => {
    it('accepts `public` as the written default and keeps absence the same meaning', () => {
        expect(FlowEffectSchema.safeParse(flow('public')).success).toBe(true);
        expect(FlowEffectSchema.safeParse(flow()).success).toBe(true);
    });

    it('still refuses any other pseudo-role', () => {
        expect(FlowEffectSchema.safeParse(flow('owner')).success).toBe(false);
    });

    it('refuses `public` on a rule whose source has no actor', () => {
        const due = EventRuleSchema.safeParse({ name: 'remind', on: 'record.due', entity: 'tickets', field: 'due_at', offset: '-PT24H', do: [flow('public')] });
        const schedule = EventRuleSchema.safeParse({ name: 'daily', on: 'system.event', event: 'schedule.fired', schedule: 'nightly', do: [flow('public')] });
        expect(schedule.success).toBe(false);
        expect(due.success).toBe(false);
        expect(JSON.stringify(due.error?.issues)).toMatch(/as_role/);
        expect(JSON.stringify(schedule.error?.issues)).toMatch(/as_role/);
    });
});
