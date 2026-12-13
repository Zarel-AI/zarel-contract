// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { goAheadIssues } from '../src/parser/approval-schemas.js';
import { CheckSchema } from '../src/parser/entity-schemas.js';
import { McpToolCheckSchema } from '../src/parser/mcp-server-schemas.js';

/** A check's go-ahead is two keys, each of one type: `approved_by` (nobody | actor | others) and `approvers` (≥ 1, only with others). */
const check = (extra: object): ReturnType<typeof CheckSchema.safeParse> =>
    CheckSchema.safeParse({ name: 'g', on: [{ kind: 'verb', verb: 'create' }], message: 'g', expression: 'true', ...extra });
const messages = (r: { success: boolean; error?: { issues: ReadonlyArray<{ message: string }> } }): string[] =>
    (r.success ? [] : (r.error?.issues ?? []).map((i) => i.message));

describe('a check\'s go-ahead keys', () => {
    it.each(['nobody', 'actor', 'others'])('accepts approved_by: %s', (approved_by) => {
        expect(check({ approved_by }).success).toBe(true);
    });

    it('refuses any other value naming the three', () => {
        expect(messages(check({ approved_by: 'everyone' }))[0]).toMatch(/nobody.*actor.*others/);
    });

    it('keeps what it read: approved_by and approvers come out of the parse as written', () => {
        const parsed = check({ approved_by: 'others', approvers: 2, approval_timeout_seconds: 3600, approval_reminder_seconds: 600 });
        expect(parsed.success && parsed.data).toMatchObject({ approved_by: 'others', approvers: 2, approval_timeout_seconds: 3600, approval_reminder_seconds: 600 });
    });

    it.each([0, -1, 1.5])('refuses approvers: %s', (approvers) => {
        expect(check({ approved_by: 'others', approvers }).success).toBe(false);
    });

    it.each(['nobody', 'actor'])('refuses approvers, a deadline or a reminder with approved_by: %s — they belong to `others`', (approved_by) => {
        for (const extra of [{ approvers: 2 }, { approval_timeout_seconds: 60 }, { approval_reminder_seconds: 60 }]) {
            expect(messages(check({ approved_by, ...extra })).join('\n')).toMatch(/only with `approved_by: others`/);
        }
    });

    it('refuses approvers with no approved_by: the default is `nobody`', () => {
        expect(check({ approvers: 2 }).success).toBe(false);
    });

    it('refuses a reminder at or after the deadline', () => {
        expect(check({ approved_by: 'others', approval_timeout_seconds: 3600, approval_reminder_seconds: 3600 }).success).toBe(false);
    });

    it('is refused on a window limit: a limit only denies', () => {
        const r = CheckSchema.safeParse({ name: 'l', on: [{ kind: 'verb', verb: 'create' }], message: 'l', limit: { over: 'a', window: 'P1D', max: '1', aggregate: 'count()' }, approved_by: 'others' });
        expect(r.success).toBe(false);
    });

    it('is carried by a tool\'s check the same way', () => {
        expect(McpToolCheckSchema.safeParse({ name: 'g', message: 'g', approved_by: 'others', approvers: 2 }).success).toBe(true);
        expect(McpToolCheckSchema.safeParse({ name: 'g', message: 'g', approved_by: 'actor', approvers: 2 }).success).toBe(false);
    });

    it('goAheadIssues names the path of each refusal', () => {
        expect(goAheadIssues({ approved_by: 'actor', approvers: 2 }).map((i) => i.path)).toEqual([['approvers']]);
    });
});
