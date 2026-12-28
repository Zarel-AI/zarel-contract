// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `schedules:` at publish (spec FR-003): what a document may declare, and every refusal, through the
 * same `ContractParser.parse` the publish path runs.
 */

import { ValidationError } from '@zarel-ai/core';
import { ContractParser, EventRuleSchema } from '../src/parser/index';

const BASE = 'entities:\n  - name: orders\n    fields:\n      - name: note\n        type: string\n';

function parse(yaml: string): { ok: true; value: ReturnType<typeof ContractParser.parse> } | { ok: false; message: string } {
    try {
        return { ok: true, value: ContractParser.parse(BASE + yaml) };
    } catch (err) {
        return { ok: false, message: err instanceof ValidationError ? err.errors.join(', ') : err instanceof Error ? err.message : String(err) };
    }
}

interface Issue { readonly path: ReadonlyArray<string | number>; readonly message: string }

/** The issues a refused document carries, as the parser reports them (zod's issue list). */
function refused(yaml: string): Issue[] {
    const result = parse(yaml);
    if (result.ok) throw new Error('expected the document to be refused');
    return JSON.parse(result.message) as Issue[];
}

function issueAt(issues: Issue[], path: ReadonlyArray<string | number>): string {
    const found = issues.find((i) => JSON.stringify(i.path) === JSON.stringify(path));
    if (!found) throw new Error(`no issue at ${JSON.stringify(path)}: ${JSON.stringify(issues)}`);
    return found.message;
}

describe('schedules: what publishes', () => {
    it('a schedule reading the root zone keeps no zone of its own', () => {
        const result = parse('timezone: Europe/Madrid\nschedules:\n  - name: nightly\n    cron: "0 2 * * *"\n');
        if (!result.ok) throw new Error(result.message);
        expect(result.value.schedules).toEqual([{ name: 'nightly', cron: '0 2 * * *' }]);
    });

    it('a schedule with its own zone needs no root', () => {
        const result = parse('schedules:\n  - name: nightly\n    cron: "0 2 * * *"\n    timezone: America/New_York\n');
        if (!result.ok) throw new Error(result.message);
        expect(result.value.schedules).toEqual([{ name: 'nightly', cron: '0 2 * * *', timezone: 'America/New_York' }]);
    });

    it('the floor itself publishes', () => {
        expect(parse('timezone: UTC\nschedules:\n  - name: often\n    cron: "*/5 * * * *"\n').ok).toBe(true);
    });
});

describe('schedules: what is refused, on the path the author edits', () => {
    it('a schedule with no zone in a contract with no root', () => {
        expect(issueAt(refused('schedules:\n  - name: nightly\n    cron: "0 2 * * *"\n'), ['schedules', 0, 'timezone']))
            .toBe('schedule \'nightly\' declares no timezone and the contract has no `timezone:` root; declare one of the two');
    });

    it('a cron the grammar refuses, naming the field', () => {
        expect(issueAt(refused('timezone: UTC\nschedules:\n  - name: nightly\n    cron: "0 2 * * MON"\n'), ['schedules', 0, 'cron']))
            .toMatch(/^day-of-week: 'MON' is not a value/);
    });

    it('a cron whose slots come closer than the floor', () => {
        expect(issueAt(refused('timezone: UTC\nschedules:\n  - name: hot\n    cron: "*/2 * * * *"\n'), ['schedules', 0, 'cron']))
            .toMatch(/can fire 2 minute\(s\) apart; slots must be at least 5 minutes apart/);
    });

    it('a cron that never fires', () => {
        expect(issueAt(refused('timezone: UTC\nschedules:\n  - name: never\n    cron: "0 0 30 2 *"\n'), ['schedules', 0, 'cron']))
            .toMatch(/names no day that exists, so it never fires/);
    });

    it('an unknown zone', () => {
        expect(issueAt(refused('schedules:\n  - name: nightly\n    cron: "0 2 * * *"\n    timezone: Mars/Olympus\n'), ['schedules', 0, 'timezone']))
            .toMatch(/IANA/);
    });

    it('an undeclared key', () => {
        expect(JSON.stringify(refused('timezone: UTC\nschedules:\n  - name: nightly\n    cron: "0 2 * * *"\n    every: 5m\n')))
            .toMatch(/every/);
    });
});

describe('a rule reacts to a schedule through the typed `schedule:` selector (FR-005)', () => {
    const SCHEDULES = 'timezone: UTC\nschedules:\n  - name: nightly\n    cron: "0 2 * * *"\n';
    const ROLES = 'roles:\n  - name: ops\n    assumable: true\n';
    const HEADLESS = 'actions:\n  - name: note_it\n    entity: orders\n    type: create\n    effects:\n      writes:\n        - entity: orders\n          field: note\n'
        + 'flows:\n  - name: review\n    trigger:\n      type: headless\n    steps:\n'
        + '      - name: s1\n        action: note_it\n        input: {}\n';
    const rule = (body: string): string => `events:\n  rules:\n    - name: r1\n      on: system.event\n${body}`;
    const WEBHOOK = (include: string): string =>
        `      do:\n        - type: webhook\n          emit: review.due\n          payload:\n            include: [${include}]\n`;

    /** The validator's refusal is a ValidationError, rendered as its message list. */
    function refusedWith(yaml: string): string {
        const result = parse(yaml);
        if (result.ok) throw new Error('expected the document to be refused');
        return result.message;
    }

    it('publishes a webhook rule on a declared schedule, with the closed payload', () => {
        const result = parse(SCHEDULES + rule('      event: schedule.fired\n      schedule: nightly\n'
            + WEBHOOK('schedule, slot, slot_local, slot_date, slot_day, timezone, missed')));
        if (!result.ok) throw new Error(result.message);
        expect(result.value.events?.rules?.[0]).toMatchObject({ event: 'schedule.fired', schedule: 'nightly' });
    });

    it('publishes a flow started as a declared role', () => {
        const result = parse(SCHEDULES + ROLES + HEADLESS + rule('      event: schedule.fired\n      schedule: nightly\n'
            + '      do:\n        - type: flow\n          start: review\n          as_role: ops\n          payload: {}\n'));
        if (!result.ok) throw new Error(result.message);
    });

    it('refuses an undeclared schedule, naming what is declared', () => {
        expect(refusedWith(SCHEDULES + rule('      event: schedule.fired\n      schedule: weekly\n' + WEBHOOK('slot'))))
            .toMatch(/events\.rules\[0\]\.schedule.*'weekly' does not resolve in 'schedules'\. Available in schedules: nightly/);
    });

    it('refuses schedule.fired without a selector', () => {
        expect(refusedWith(SCHEDULES + rule('      event: schedule.fired\n' + WEBHOOK('slot'))))
            .toMatch(/must name its schedule with the typed 'schedule: <name>' selector/);
    });

    it('refuses the selector on any other event', () => {
        expect(refusedWith(SCHEDULES + rule('      event: lifecycle.provision_completed\n      schedule: nightly\n' + WEBHOOK('slot'))))
            .toMatch(/the typed 'schedule:' selector is only valid on schedule\.fired rules/);
    });

    it('refuses any other event in the schedule namespace: nothing produces it', () => {
        expect(refusedWith(SCHEDULES + rule('      event: schedule.skipped\n' + WEBHOOK('slot'))))
            .toMatch(/nothing produces the system event 'schedule\.skipped'/);
    });

    it('refuses a condition that scopes by schedule — the selector is the one spelling', () => {
        expect(refusedWith(SCHEDULES + rule('      event: schedule.fired\n      schedule: nightly\n'
            + '      condition: "schedule == \'nightly\'"\n' + WEBHOOK('slot'))))
            .toMatch(/scope by schedule with the 'schedule:' selector, not with a condition/);
    });

    it('accepts a condition on the rest of the payload', () => {
        expect(parse(SCHEDULES + rule('      event: schedule.fired\n      schedule: nightly\n'
            + '      condition: "missed > 0"\n' + WEBHOOK('slot, missed'))).ok).toBe(true);
    });

    it('refuses a webhook include outside the payload', () => {
        expect(refusedWith(SCHEDULES + rule('      event: schedule.fired\n      schedule: nightly\n' + WEBHOOK('slot, id'))))
            .toMatch(/may include only schedule, slot, slot_local, slot_date, slot_day, timezone, missed; 'id' is not one of them/);
    });

    it('refuses a flow started without as_role — a slot has no actor', () => {
        expect(refusedWith(SCHEDULES + ROLES + HEADLESS + rule('      event: schedule.fired\n      schedule: nightly\n'
            + '      do:\n        - type: flow\n          start: review\n          payload: {}\n')))
            .toMatch(/a flow started by a schedule must declare 'as_role'/);
    });

    it('is refused at the granular event-rule door too, which parses the rule alone', () => {
        const result = EventRuleSchema.safeParse({
            name: 'r1', on: 'system.event', event: 'schedule.fired', schedule: 'nightly',
            do: [{ type: 'flow', start: 'review', payload: {} }],
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toMatch(/a flow started by a schedule must declare 'as_role'/);
    });
});

