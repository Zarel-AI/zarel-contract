// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The go-ahead of an act has ONE home, a check, in two keys each of one type: `approved_by` (`nobody` | `actor` |
 * `others`, default `nobody`) and `approvers` (a whole number ≥ 1, only with `others`). The `approval:` and `confirmation:`
 * blocks, on a check, a tool's check and a transition, are retired and refused naming their successor.
 */
import { parse as parseYaml } from 'yaml';

import { findRetiredKeys } from '../src/parser/retired-keys.js';
import { CheckSchema as RawCheckSchema } from '../src/parser/entity-schemas.js';
import { McpToolCheckSchema } from '../src/parser/mcp-server-schemas.js';
import { StateTransitionSchema } from '../src/parser/transition-schemas.js';

/** A check's kind is named: these tests write a bare `limit:` / `exclusive:` block, so the kind is added to what they parse. */
const kinded = (c: unknown): object => ({ kind: typeof c === 'object' && c !== null && 'limit' in c ? 'limit' : typeof c === 'object' && c !== null && 'exclusive' in c ? 'exclusive' : 'guard', ...(c as object) });
const CheckSchema = {
    parse: (c: unknown): ReturnType<typeof RawCheckSchema.parse> => RawCheckSchema.parse(kinded(c)),
    safeParse: (c: unknown): ReturnType<typeof RawCheckSchema.safeParse> => RawCheckSchema.safeParse(kinded(c)),
};


type Schema = { safeParse: (v: unknown) => { success: boolean; error?: { issues: ReadonlyArray<{ message: string }> } } };
const messagesOf = (schema: Schema, value: unknown): string[] => {
    const result = schema.safeParse(value);
    return result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.message);
};
const check = (extra: object): string[] => messagesOf(CheckSchema, { name: 'g', on: [{ kind: 'verb', verb: 'update' }], message: 'g', ...extra });

describe('approved_by / approvers', () => {
    it.each(['nobody', 'actor', 'others'])('accepts approved_by: %s', (approved_by) => {
        expect(check({ approved_by })).toEqual([]);
    });

    it('refuses a value that is not one of the three, naming them', () => {
        expect(check({ approved_by: 'everyone' }).join(' ')).toMatch(/nobody.*actor.*others/);
    });

    it('takes approvers, the deadline and the reminder only with `others`', () => {
        expect(check({ approved_by: 'others', approvers: 2, approval_timeout_seconds: 3600, approval_reminder_seconds: 600 })).toEqual([]);
        for (const key of ['approvers', 'approval_timeout_seconds', 'approval_reminder_seconds']) {
            expect(check({ approved_by: 'actor', [key]: 3600 }).join(' ')).toContain(`${key} is only with \`approved_by: others\``);
            expect(check({ [key]: 3600 }).join(' ')).toContain(`${key} is only with \`approved_by: others\``);
        }
    });

    it.each([0, -1, 1.5])('refuses approvers %s: a whole number of at least 1', (approvers) => {
        expect(check({ approved_by: 'others', approvers })).not.toEqual([]);
    });

    it('refuses a reminder at or after the deadline', () => {
        expect(check({ approved_by: 'others', approval_timeout_seconds: 3600, approval_reminder_seconds: 3600 }).join(' ')).toContain('must be shorter');
    });

    it('is declared the same on a tool\'s check', () => {
        expect(messagesOf(McpToolCheckSchema, { name: 'g', message: 'g', approved_by: 'others', approvers: 2 })).toEqual([]);
        expect(messagesOf(McpToolCheckSchema, { name: 'g', message: 'g', approvers: 2 })).not.toEqual([]);
    });

    it('is refused on a window limit and on an exclusion, which only deny', () => {
        const limit = { over: 'account', aggregate: 'sum(amount)', window: 'P1D', max: '5' };
        expect(messagesOf(CheckSchema, { name: 'l', on: [{ kind: 'verb', verb: 'create' }], message: 'l', limit, approved_by: 'actor' }).join(' ')).toContain('can only deny');
    });
});

describe('a transition carries no rule', () => {
    it.each([{ confirmation: true }, { approval: { quorum: 1 } }, { approved_by: 'actor' }])('refuses %j on a transition: unknown to the schema', (extra) => {
        expect(messagesOf(StateTransitionSchema, { name: 'a->b', ...extra })).not.toEqual([]);
    });
});

describe('a retired key is refused naming its successor', () => {
    const refusals = (yaml: string): string[] => findRetiredKeys(parseYaml(yaml));

    it('names `approved_by: actor` for a check\'s `confirmation`', () => {
        const [refusal] = refusals('entities:\n  - name: a\n    checks:\n      - name: g\n        on: [ { kind: verb, verb: update } ]\n        confirmation: true\n        message: g\n');
        expect(refusal).toContain('`entities[0].checks[0].confirmation` is no longer part of the contract schema');
        expect(refusal).toContain('approved_by: actor');
    });

    it('names `approved_by: others` and `approvers` for a check\'s `approval`, and a tool check\'s alike', () => {
        const [check] = refusals('entities:\n  - name: a\n    checks:\n      - name: g\n        on: [ { kind: verb, verb: update } ]\n        approval: { quorum: 2 }\n        message: g\n');
        expect(check).toContain('approved_by: others');
        expect(check).toContain('approvers');
        const [tool] = refusals('mcp_servers:\n  - namespace: x\n    allowed_tools:\n      - name: t\n        checks:\n          - name: g\n            approval: { quorum: 1 }\n            message: g\n');
        expect(tool).toContain('mcp_servers[0].allowed_tools[0].checks[0].approval');
        expect(tool).toContain('approved_by: others');
    });

    it('names a check on the transition for a transition\'s `confirmation` and `approval`', () => {
        const yaml = 'entities:\n  - name: a\n    fields:\n      - name: status\n        transitions:\n          - name: x->y\n            confirmation: true\n            approval: { quorum: 1 }\n';
        const found = refusals(yaml);
        expect(found).toHaveLength(2);
        for (const refusal of found) {
            expect(refusal).toContain('{ kind: transition, transition: <field>.<from>-><to> }');
            expect(refusal).toContain('there is no implicit request');
        }
    });

    it('control: a contract with none of them is refused nothing', () => {
        expect(refusals('entities:\n  - name: a\n    checks:\n      - name: g\n        on: [ { kind: verb, verb: update } ]\n        approved_by: others\n        approvers: 2\n        message: g\n')).toEqual([]);
    });
});
