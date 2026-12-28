// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A flow effect's template naming what will never be there is refused at publish, and it
 * used to publish and start every run without the value: a `{{record.<f>}}` whose `f` the rule's
 * entity does not declare, and a `{{event.<k>}}` outside a closed payload's keys. Everything the
 * resolver reads as a literal stays one.
 */
import { eventRuleViolations, EventRuleSchema, type EventRuleShape } from '../src/parser';
import { eventTemplateField, recordTemplateField } from '../src/domain/types/flow-effect-templates';

const flowOn = (entity: string, payload: Record<string, string>): NonNullable<NonNullable<EventRuleShape['events']>['rules']>[number] => ({
    name: 'on_app',
    on: 'record.created',
    entity,
    do: [{ type: 'flow', start: 'provision', as_role: 'robot', payload }],
}) as never;

const contractWith = (payload: Record<string, string>): EventRuleShape => ({
    entities: [{ name: 'apps', fields: [{ name: 'tenant_name', type: 'string' }, { name: 'plan', type: 'string' }] }],
    roles: [{ name: 'robot', assumable: true }],
    flows: [{ name: 'provision' }],
    events: { rules: [flowOn('apps', payload)] },
});

describe('a {{record.<f>}} names `id` or a field of the entity', () => {
    it.each([
        ['a declared field', '{{record.tenant_name}}'],
        ['the record id, which no field declares', '{{record.id}}'],
        ['the actor', '{{actor}}'],
        ['a literal', 'provision-me'],
        ['a template inside a longer value, which the resolver leaves a literal', 'app {{record.nope}}'],
        ['a dotted path, which the resolver leaves a literal', '{{record.nope.deeper}}'],
    ])('accepts %s', (_what, raw) => {
        expect(eventRuleViolations(contractWith({ t: raw }))).toEqual([]);
    });

    it('refuses a field the entity does not declare, naming the template and what it may name', () => {
        const [refusal, ...rest] = eventRuleViolations(contractWith({ t: '{{record.tenant_nam}}' }));
        expect(rest).toEqual([]);
        expect(refusal).toContain('Event rule \'on_app\'');
        expect(refusal).toContain('{{record.tenant_nam}}');
        expect(refusal).toContain('It may name: id, tenant_name, plan.');
    });

    it('refuses a name only `Object.prototype` holds, which an unguarded lookup would call present', () => {
        expect(eventRuleViolations(contractWith({ t: '{{record.constructor}}' }))).toEqual([expect.stringContaining('{{record.constructor}}')]);
    });

    it('reads spaces inside the braces as the resolver does', () => {
        expect(eventRuleViolations(contractWith({ t: '{{ record.tenant_nam }}' }))).toHaveLength(1);
        expect(eventRuleViolations(contractWith({ t: '{{ record.plan }}' }))).toEqual([]);
    });

    it('leaves a rule on an entity nothing declares to the reference walk, with one refusal for it', () => {
        const contract = { ...contractWith({}), events: { rules: [flowOn('ghosts', { t: '{{record.anything}}' })] } };
        const refusals = eventRuleViolations(contract);
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain('ghosts');
        expect(refusals[0]).not.toContain('{{record.anything}}');
    });
});

describe('a {{event.<k>}} names a key of a closed payload', () => {
    const scheduleRule = (raw: string): unknown => ({
        name: 'on_slot',
        on: 'system.event',
        event: 'schedule.fired',
        schedule: 'nightly',
        do: [{ type: 'flow', start: 'sweep', as_role: 'robot', payload: { b: raw } }],
    });

    it.each(['schedule', 'slot', 'slot_local', 'slot_date', 'slot_day', 'timezone', 'missed'])('accepts `%s`, which a slot carries', (key) => {
        expect(EventRuleSchema.safeParse(scheduleRule(`{{event.${key}}}`)).success).toBe(true);
    });

    it('refuses a key the payload does not carry, naming the template and the keys', () => {
        const parsed = EventRuleSchema.safeParse(scheduleRule('{{event.mised}}'));
        expect(parsed.success).toBe(false);
        const issue = parsed.error?.issues[0];
        expect(issue?.path).toEqual(['do', 0, 'payload', 'b']);
        expect(issue?.message).toContain('{{event.mised}}');
        expect(issue?.message).toContain('schedule, slot, slot_local, slot_date, slot_day, timezone, missed');
    });

    it('holds a hard refusal to its own keys', () => {
        const parsed = EventRuleSchema.safeParse({
            name: 'on_refusal',
            on: 'system.event',
            event: 'topic_gate.hard_refused',
            do: [{ type: 'flow', start: 'sweep', as_role: 'robot', payload: { t: '{{event.user_text}}' } }],
        });
        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues[0]?.message).toContain('{{event.user_text}}');
    });

    it('leaves an open payload alone: a flow.completed rule names what its flow built', () => {
        const parsed = EventRuleSchema.safeParse({
            name: 'on_done',
            on: 'system.event',
            event: 'flow.completed',
            flow: 'provision',
            do: [{ type: 'flow', start: 'sweep', payload: { o: '{{event.outcome}}' } }],
        });
        expect(parsed.success).toBe(true);
    });
});

describe('the grammar the publish and the matching engine share', () => {
    it('reads a whole value only', () => {
        expect(recordTemplateField('{{record.a_1}}')).toBe('a_1');
        expect(recordTemplateField('{{  record.a  }}')).toBe('a');
        expect(recordTemplateField('x {{record.a}}')).toBeUndefined();
        expect(recordTemplateField('{{record.a.b}}')).toBeUndefined();
        expect(recordTemplateField('{{event.a}}')).toBeUndefined();
        expect(eventTemplateField('{{event.a}}')).toBe('a');
        expect(eventTemplateField('{{record.a}}')).toBeUndefined();
    });
});
