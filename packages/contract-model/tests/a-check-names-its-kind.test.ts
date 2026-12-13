// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/** A check's kind is named (`guard` default | `limit` | `exclusive`), and its block is that kind's payload. */
import { CheckSchema } from '../src/parser/entity-schemas';

const LIMIT = { over: 'account', aggregate: 'count()', window: 'P1D', max: '5' };
const EXCLUSIVE = { over: 'pro', from: 'starts_at', to: 'ends_at' };
const base = { name: 'c', on: [{ kind: 'verb', verb: 'create' }], message: 'm' };

const issues = (input: object): string[] => {
    const r = CheckSchema.safeParse(input);
    return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe('a check names its kind', () => {
    it('a check with no kind is a guard', () => {
        expect(issues({ ...base, expression: 'amount > 1' })).toEqual([]);
    });
    it.each([['limit', LIMIT], ['exclusive', EXCLUSIVE]])('kind %s carries its block', (kind, block) => {
        expect(issues({ ...base, kind, [kind]: block })).toEqual([]);
    });
    it.each([['limit', LIMIT], ['exclusive', EXCLUSIVE]])('a %s block without its kind is refused, naming the kind', (kind, block) => {
        expect(issues({ ...base, [kind]: block }).join(' ')).toContain(`declare \`kind: ${kind}\``);
    });
    it('a kind without its block is refused', () => {
        expect(issues({ ...base, kind: 'limit' }).join(' ')).toContain('declares its `limit:` block');
    });
    it('an unknown kind is refused', () => {
        expect(issues({ ...base, kind: 'other' })).not.toEqual([]);
    });
});
