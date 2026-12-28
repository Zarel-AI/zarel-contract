// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An event rule on a record is `when: <boolean field>`: the logic is the entity's, stored or computed, and the rule
 * holds none. `condition`, an expression, is `system.event`'s alone, whose payload is no record and has no field to name.
 */
import { EventRuleSchema } from '../src/parser/event-schemas.js';
import { eventRuleViolations, type EventRuleShape } from '../src/parser/contract-validator-flow.js';

const DO = [{ type: 'webhook', emit: 'lease_due', payload: { include: ['id'] } }];

const RECORD_RULES = [
    { name: 'r', on: 'record.created', entity: 'leases', do: DO },
    { name: 'r', on: 'record.updated', entity: 'leases', do: DO },
    { name: 'r', on: 'record.deleted', entity: 'leases', do: DO },
    { name: 'r', on: 'record.due', entity: 'leases', schedule: 'every_morning', do: DO },
    { name: 'r', on: 'record.due', entity: 'leases', field: 'starts_at', offset: '-PT24H', do: DO },
    { name: 'r', on: 'state.transitioned', entity: 'leases', field: 'status', from: '*', to: 'active', do: DO },
] as const;

const messagesOf = (rule: unknown): string => {
    const parsed = EventRuleSchema.safeParse(rule);
    return parsed.success ? '' : parsed.error.issues.map((issue) => issue.message).join('; ');
};

describe('an event rule on a record names one boolean field', () => {
    it.each(RECORD_RULES)('$on takes `when`', (rule) => {
        const parsed = EventRuleSchema.safeParse({ ...rule, when: 'is_rent_due' });
        expect(parsed.success && parsed.data).toMatchObject({ when: 'is_rent_due' });
    });

    it.each(RECORD_RULES)('$on refuses `condition`, naming `when`', (rule) => {
        expect(messagesOf({ ...rule, condition: 'status == \'active\'' })).toMatch(/`condition`.*boolean field.*`when: <field>`/);
    });

    it('another key a record rule does not have is refused as itself, never as a condition', () => {
        expect(messagesOf({ ...RECORD_RULES[0], flow: 'x' })).toMatch(/flow/);
        expect(messagesOf({ ...RECORD_RULES[0], flow: 'x' })).not.toMatch(/when: <field>/);
    });

    it('`when` is a field\'s name, never an expression', () => {
        expect(messagesOf({ ...RECORD_RULES[0], when: 'status == \'active\'' })).not.toBe('');
    });

    it('a system event keeps `condition` over its payload, and takes no `when`', () => {
        const rule = { name: 's', on: 'system.event', event: 'schedule.fired', schedule: 'every_morning', do: DO.map((e) => ({ ...e, payload: { include: ['slot'] } })) };
        expect(messagesOf({ ...rule, condition: 'missed > 0' })).toBe('');
        expect(messagesOf({ ...rule, when: 'is_rent_due' })).toMatch(/when/);
    });

    describe('the field, judged over the contract', () => {
        const contract = (when: string): EventRuleShape => ({
            entities: [{
                name: 'leases',
                fields: [
                    { name: 'status', type: 'enum', options: ['active', 'ended'] },
                    { name: 'is_rent_due', type: 'boolean', compute: { strategy: 'read' } },
                    { name: 'is_insured', type: 'boolean' },
                    { name: 'is_ill', type: 'boolean', personal: true },
                ],
            }],
            roles: [],
            schedules: [{ name: 'every_morning' }],
            events: { rules: [{ name: 'rent', on: 'record.due', entity: 'leases', schedule: 'every_morning', when, do: [{ type: 'webhook', emit: 'lease_due', payload: { include: ['id'] } }] }] },
        });

        it.each(['is_rent_due', 'is_insured'])('admits %s, computed or stored', (when) => {
            expect(eventRuleViolations(contract(when))).toEqual([]);
        });

        it.each([
            ['is_missing', /is not a field of the entity/],
            ['status', /is a 'enum' field, not a boolean/],
            ['is_ill', /is `personal`/],
        ])('refuses %s', (when, why) => {
            expect(eventRuleViolations(contract(when))).toEqual([expect.stringMatching(why)]);
        });
    });
});
