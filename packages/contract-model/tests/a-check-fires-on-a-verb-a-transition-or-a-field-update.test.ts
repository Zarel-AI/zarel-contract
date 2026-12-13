// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { CheckSchema } from '../src/parser/entity-schemas.js';
import { checkFires, checkVerbsOf } from '../src/domain/types/schema.js';

const check = (on: unknown, extra: Record<string, unknown> = {}): ReturnType<typeof CheckSchema.safeParse> =>
    CheckSchema.safeParse({ name: 'c', on, expression: 'true', message: 'm', ...extra });

describe('a check\'s triggers', () => {
    it('takes a verb, a transition as `<field>.<from>-><to>`, and an update of named fields', () => {
        const r = check([{ kind: 'verb', verb: 'create' }, { kind: 'transition', transition: 'status.open->closed' }, { kind: 'transition', transition: 'status.a->b' }, { kind: 'update', update: ['status', 'note'] }]);
        expect(r.success).toBe(true);
        if (r.success) {
            expect(r.data.on).toEqual(['create', { transition: 'status.open->closed' }, { transition: 'status.a->b' }, { update: ['status', 'note'] }]);
            expect(checkVerbsOf(r.data.on)).toEqual(['create', 'update']);
        }
    });
    it.each([
        [{ kind: 'transition', transition: 'a' }], [{ kind: 'transition', transition: 'a->b' }], [{ kind: 'edge', edge: 'status.a->b' }], [{ kind: 'update', update: [] }], [{ kind: 'update', update: ['a', 'a'] }],
        [{ kind: 'transition', transition: 'status.a->b', update: ['x'] }], [{ kind: 'other', other: 1 }],
        // The kind is named: the bare spellings of before are no trigger, and a bare verb is no block.
        [{ transition: 'status.a->b' }], [{ update: ['x'] }], [{ verb: 'create' }], ['create'],
    ])('refuses %j', (trigger) => {
        expect(check([trigger]).success).toBe(false);
    });
    it('keeps a window limit off a delete, whatever the trigger', () => {
        const limit = { limit: { over: 'a', max: '1', per: 'P1D' } };
        expect(check([{ kind: 'verb', verb: 'delete' }], limit).success).toBe(false);
    });
});

describe('checkFires — the one targeting resolver', () => {
    const fields = [{ name: 'status', transitions: [{}] }, { name: 'note' }];
    it('a verb trigger fires on its verb alone', () => {
        expect(checkFires(['create'], 'create')).toBe(true);
        expect(checkFires(['create'], 'update')).toBe(false);
    });
    it('a transition fires on the governed field\'s move between its two states, and on nothing else', () => {
        const on = [{ transition: 'status.open->closed' }];
        expect(checkFires(on, 'update', { fields, prior: { status: 'open' }, written: { status: 'closed' } })).toBe(true);
        expect(checkFires(on, 'update', { fields, prior: { status: 'open' }, written: { status: 'paused' } })).toBe(false);
        expect(checkFires(on, 'update', { fields, prior: { status: 'open', note: 'a' }, written: { note: 'b' } })).toBe(false);
        expect(checkFires(on, 'create', { fields, written: { status: 'closed' } })).toBe(false);
        expect(checkFires(on, 'update')).toBe(false);
    });
    it('a transition is read only over a field that declares transitions', () => {
        expect(checkFires([{ transition: 'note.a->b' }], 'update', { fields, prior: { note: 'a' }, written: { note: 'b' } })).toBe(false);
    });
    it('a transition names ITS field: two fields declaring one pair, and a trigger naming one fires only on it', () => {
        const two = [{ name: 'status', transitions: [{}] }, { name: 'phase', transitions: [{}] }];
        const on = [{ transition: 'phase.open->closed' }];
        expect(checkFires(on, 'update', { fields: two, prior: { status: 'open', phase: 'open' }, written: { status: 'closed' } })).toBe(false);
        expect(checkFires(on, 'update', { fields: two, prior: { status: 'open', phase: 'open' }, written: { phase: 'closed' } })).toBe(true);
    });
    it('an update trigger fires when a named field changes value', () => {
        const on = [{ update: ['note'] }];
        expect(checkFires(on, 'update', { fields, prior: { note: 'a' }, written: { note: 'a' } })).toBe(false);
        expect(checkFires(on, 'update', { fields, prior: { note: 'a' }, written: { note: 'b' } })).toBe(true);
        expect(checkFires(on, 'update', { fields, prior: { note: 'a' }, written: { status: 'x' } })).toBe(false);
    });
});
