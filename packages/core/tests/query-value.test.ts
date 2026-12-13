// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The kernel query reader: what it accepts, and — the whole point — what it REFUSES.
 *
 * Every case below is a value express really produces. `?k=a&k=b` is an array, `?k[$ne]=x` is a
 * nested object, and both used to coerce to `undefined` at 34 call sites across three binaries —
 * which is what an ABSENT filter looks like, so the caller's narrowing was dropped and the answer
 * widened. See `docs/policies/http-surface.md`.
 */
import { isErr, type Result } from '../src/result';
import {
    queryEach, queryEnum, queryList, queryNested, queryValue, type QueryRefusal,
} from '../src/query-value';

/** The value of an Ok, or a failure naming the refusal that was not expected. */
function value<T>(read: Result<T, QueryRefusal>): T {
    if (isErr(read)) throw new Error(`expected Ok, got ${JSON.stringify(read.error)}`);
    return read.value;
}

describe('queryValue', () => {
    it('answers the value for one string', () => {
        expect(value(queryValue({ status: 'active' }, 'status'))).toBe('active');
    });

    it('reads an absent key as no filter', () => {
        expect(value(queryValue({}, 'status'))).toBeUndefined();
    });

    it('reads an EMPTY value as no filter — a cleared form field is not a filter', () => {
        expect(value(queryValue({ status: '' }, 'status'))).toBeUndefined();
    });

    it('REFUSES a repeated key, which express hands over as an array', () => {
        const read = queryValue({ status: ['active', 'expired'] }, 'status');
        expect(isErr(read)).toBe(true);
        if (!isErr(read)) throw new Error('unreachable');
        expect(read.error.key).toBe('status');
        expect(read.error.message).toContain('at most once');
        expect(read.error.message).toContain('superset');
    });

    it('REFUSES a structured key, which express hands over as an object', () => {
        expect(isErr(queryValue({ status: { $ne: 'cleared' } }, 'status'))).toBe(true);
    });

    it('reads a key the bag does not OWN as absent, whatever the prototype says', () => {
        // The bag express builds has `Object.prototype` on its chain, so `bag['toString']` is a
        // FUNCTION for a caller who sent no such filter. Reading it as present made `?toString=`
        // a 400 on every route — the first version of this reader did exactly that, and this case
        // is what said so.
        expect(value(queryValue({}, 'toString'))).toBeUndefined();
        expect(value(queryValue({}, 'constructor'))).toBeUndefined();
        expect(value(queryList({}, 'valueOf'))).toEqual([]);
        expect(value(queryNested({}, 'hasOwnProperty'))).toBeUndefined();
    });
});

describe('queryEnum', () => {
    const STATUSES = ['active', 'expired', 'cleared'] as const;

    it('answers a member of the vocabulary', () => {
        expect(value(queryEnum({ status: 'expired' }, 'status', STATUSES))).toBe('expired');
    });

    it('reads an absent key as no filter', () => {
        expect(value(queryEnum({}, 'status', STATUSES))).toBeUndefined();
    });

    it('REFUSES a value outside the vocabulary — the defect it names', () => {
        const read = queryEnum({ status: 'bogus' }, 'status', STATUSES);
        expect(isErr(read)).toBe(true);
        if (!isErr(read)) throw new Error('unreachable');
        expect(read.error.message).toBe('`status` must be one of: active, expired, cleared.');
        expect(read.error.kind).toBe('vocabulary');
    });

    it('REFUSES a repeated key with the shape sentence, not the vocabulary one', () => {
        // The KIND is the point: the two are different client errors, and a caller that retried
        // with another member on a vocabulary code would loop forever here — the value was never
        // what was wrong. `state-machine.ts` picks its error code off this field.
        const read = queryEnum({ status: ['active', 'active'] }, 'status', STATUSES);
        expect(isErr(read)).toBe(true);
        if (!isErr(read)) throw new Error('unreachable');
        expect(read.error.message).toContain('at most once');
        expect(read.error.kind).toBe('shape');
    });
});

describe('queryEach', () => {
    it('answers every key it was asked for', () => {
        const read = queryEach({ a: '1', c: '3' }, ['a', 'b', 'c']);
        expect(value(read)).toEqual({ a: '1', b: undefined, c: '3' });
    });

    it('REFUSES on the first key that is not one string, naming that key', () => {
        const read = queryEach({ a: '1', b: ['x', 'y'], c: ['z'] }, ['a', 'b', 'c']);
        expect(isErr(read)).toBe(true);
        if (!isErr(read)) throw new Error('unreachable');
        expect(read.error.key).toBe('b');
    });
});

describe('queryList', () => {
    it('answers the empty list for an absent key', () => {
        expect(value(queryList({}, 'roles'))).toEqual([]);
    });

    it('answers a one-element list for one value', () => {
        expect(value(queryList({ roles: 'admin' }, 'roles'))).toEqual(['admin']);
    });

    it('ACCEPTS a repeated key — this is the filter that legitimately takes several', () => {
        expect(value(queryList({ roles: ['admin', 'auditor'] }, 'roles'))).toEqual(['admin', 'auditor']);
    });

    it('REFUSES a structured value, which names no set of values', () => {
        expect(isErr(queryList({ roles: { $ne: 'admin' } }, 'roles'))).toBe(true);
    });

    it('REFUSES a list with a structured member', () => {
        expect(isErr(queryList({ roles: ['admin', { $ne: 'x' }] }, 'roles'))).toBe(true);
    });

    it('reads an EMPTY member as absent, exactly as the other three readers do', () => {
        // The first version answered `['']` here while `queryValue` answered `undefined` for the
        // same input — one module, two readings of `''`. A member that is the empty string names
        // no value, and passing it on narrows to rows whose column defaulted to `''`.
        expect(value(queryList({ roles: '' }, 'roles'))).toEqual([]);
        expect(value(queryList({ roles: ['admin', ''] }, 'roles'))).toEqual(['admin']);
    });
});

describe('queryNested', () => {
    it('answers the nested bag express parsed from `?filters[field]=value`', () => {
        expect(value(queryNested({ filters: { status: 'open' } }, 'filters'))).toEqual({ status: 'open' });
    });

    it('answers undefined for an absent key', () => {
        expect(value(queryNested({}, 'filters'))).toBeUndefined();
    });

    it('REFUSES a bare value where a nested bag belongs — it used to drop every filter', () => {
        expect(isErr(queryNested({ filters: 'abc' }, 'filters'))).toBe(true);
    });

    it('REFUSES a list, which is not a bag of named filters either', () => {
        expect(isErr(queryNested({ filters: ['a'] }, 'filters'))).toBe(true);
    });
});
