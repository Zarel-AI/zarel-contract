// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `system.event` rule reacts to a topic-gate hard refusal (`topic_gate.hard_refused`):
 * what publishes and every refusal, through the same `ContractParser.parse` the publish path runs.
 */

import { ValidationError } from '@zarel-ai/core';
import { ContractParser, EventRuleSchema } from '../src/parser/index';
import { TOPIC_GATE_HARD_REFUSED_EVENT, TOPIC_GATE_HARD_REFUSED_PAYLOAD_KEYS } from '../src/domain/types/topic-gate-hard-refused';

const ENTITIES = 'entities:\n  - name: orders\n    fields:\n      - name: note\n        type: string\n';
const HARD_REFUSALS = 'treatment:\n  topic_scope:\n    hard_refusals:\n      confidence_threshold: 0.6\n'
    + '      categories:\n        - name: gas_emergency\n';
const BASE = ENTITIES + HARD_REFUSALS;
const ROLES = 'roles:\n  - name: dispatcher\n    assumable: true\n';
const HEADLESS = 'actions:\n  - name: note_it\n    entity: orders\n    type: create\n    effects:\n      writes:\n        - entity: orders\n          field: note\n'
    + 'flows:\n  - name: dispatch_crew\n    trigger:\n      type: headless\n    steps:\n'
    + '      - name: s1\n        action: note_it\n        input: {}\n';
const rule = (body: string): string =>
    `events:\n  rules:\n    - name: gas\n      on: system.event\n      event: ${TOPIC_GATE_HARD_REFUSED_EVENT}\n${body}`;
const CATEGORY = '      condition: "category == \'gas_emergency\'"\n';
const WEBHOOK = (include: string): string =>
    `      do:\n        - type: webhook\n          emit: gas.emergency\n          payload:\n            include: [${include}]\n`;
const FLOW = (asRole: string): string =>
    `      do:\n        - type: flow\n          start: dispatch_crew\n${asRole}          payload: {}\n`;

function parse(yaml: string, base = BASE): { ok: true; value: ReturnType<typeof ContractParser.parse> } | { ok: false; message: string } {
    try {
        return { ok: true, value: ContractParser.parse(base + yaml) };
    } catch (err) {
        return { ok: false, message: err instanceof ValidationError ? err.errors.join(', ') : err instanceof Error ? err.message : String(err) };
    }
}

function refusedWith(yaml: string, base = BASE): string {
    const result = parse(yaml, base);
    if (result.ok) throw new Error('expected the document to be refused');
    return result.message;
}

describe('a rule reacts to a hard refusal, filtered by its category', () => {
    it('publishes a webhook rule filtered by category, including the whole closed payload', () => {
        const result = parse(rule(CATEGORY + WEBHOOK(TOPIC_GATE_HARD_REFUSED_PAYLOAD_KEYS.join(', '))));
        if (!result.ok) throw new Error(result.message);
        expect(result.value.events?.rules?.[0]).toMatchObject({ event: TOPIC_GATE_HARD_REFUSED_EVENT, condition: 'category == \'gas_emergency\'' });
    });

    it('publishes a headless flow started as a declared role', () => {
        const result = parse(ROLES + HEADLESS + rule(CATEGORY + FLOW('          as_role: dispatcher\n')));
        if (!result.ok) throw new Error(result.message);
    });

    it('refuses a flow started without as_role — the refused actor may hold no role', () => {
        expect(refusedWith(ROLES + HEADLESS + rule(CATEGORY + FLOW(''))))
            .toMatch(/a flow started by a hard refusal must declare 'as_role'/);
    });

    it('refuses a webhook including what the occurrence does not carry — the user\'s text above all', () => {
        expect(refusedWith(rule(CATEGORY + WEBHOOK('category, message'))))
            .toMatch(/a topic_gate\.hard_refused webhook may include only category, reason, refusal_id, input_digest, trace_id, channel_name; 'message' is not one of them/);
    });

    it('refuses a condition through the dotted event prefix, which fails closed at runtime', () => {
        expect(refusedWith(rule('      condition: "event.category == \'gas_emergency\'"\n' + WEBHOOK('category'))))
            .toMatch(/condition uses 'event\.category', which fails closed at runtime/);
    });

    it('refuses the flow and schedule selectors, which read keys the occurrence never carries', () => {
        expect(refusedWith(rule('      flow: dispatch_crew\n' + WEBHOOK('category'))))
            .toMatch(/the typed 'flow:' selector is only valid on flow\.completed\/flow\.failed rules/);
        expect(refusedWith('timezone: UTC\nschedules:\n  - name: nightly\n    cron: "0 2 * * *"\n'
            + rule('      schedule: nightly\n' + WEBHOOK('category'))))
            .toMatch(/the typed 'schedule:' selector is only valid on schedule\.fired rules/);
    });

    it('resolves the category a condition compares against the declared ones and the fallback', () => {
        expect(parse(rule('      condition: "category == \'hard_fallback\'"\n' + WEBHOOK('category'))).ok).toBe(true);
        expect(refusedWith(rule('      condition: "category == \'gas_emergancy\'"\n' + WEBHOOK('category'))))
            .toMatch(/'gas_emergancy' does not resolve in 'treatment\.topic_scope\.hard_refusals\.categories'/);
    });

    it('does not count a profile\'s hard refusals: the topic gate refuses under the baseline treatment\'s only', () => {
        const PROFILE = 'treatment:\n  profiles:\n    - name: night\n      topic_scope:\n        hard_refusals:\n'
            + '          confidence_threshold: 0.6\n          categories:\n            - name: after_hours\n';
        expect(refusedWith(rule('      condition: "category == \'after_hours\'"\n' + WEBHOOK('category')), ENTITIES + PROFILE))
            .toMatch(/declares no 'treatment\.topic_scope\.hard_refusals'.*the rule would never fire/);
    });

    it('refuses a rule on the event in a contract that declares no hard refusals, and only that: nothing would produce it', () => {
        const message = refusedWith(rule('      condition: "category == \'gas_emergency\'"\n' + WEBHOOK('category')), ENTITIES);
        expect(message).toMatch(/declares no 'treatment\.topic_scope\.hard_refusals'.*the rule would never fire/);
        expect(message).not.toMatch(/does not resolve/);
    });

    it('is refused at the granular event-rule door too, which parses the rule alone', () => {
        const granular = (effect: Record<string, unknown>): ReturnType<typeof EventRuleSchema.safeParse> =>
            EventRuleSchema.safeParse({ name: 'gas', on: 'system.event', event: TOPIC_GATE_HARD_REFUSED_EVENT, do: [effect] });
        const noRole = granular({ type: 'flow', start: 'dispatch_crew', payload: {} });
        expect(noRole.success).toBe(false);
        expect(noRole.error?.issues[0]).toMatchObject({ path: ['do', 0, 'as_role'] });
        const text = granular({ type: 'webhook', emit: 'gas.emergency', payload: { include: ['message'] } });
        expect(text.success).toBe(false);
        expect(text.error?.issues[0]).toMatchObject({ path: ['do', 0, 'payload', 'include'] });
        expect(granular({ type: 'flow', start: 'dispatch_crew', as_role: 'dispatcher', payload: {} }).success).toBe(true);
    });
});
