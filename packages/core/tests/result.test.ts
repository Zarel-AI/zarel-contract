// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { err, flatMap, isErr, isOk, map, mapErr, ok, unwrapOr } from '../src/result';

describe('Result', () => {
    it('creates Ok and Err values with type guards', () => {
        const success = ok(42);
        const failure = err('boom');

        expect(isOk(success)).toBe(true);
        expect(isErr(success)).toBe(false);
        expect(isErr(failure)).toBe(true);
        expect(isOk(failure)).toBe(false);
    });

    it('maps Ok values and leaves Err values untouched', () => {
        const mapper = jest.fn((value: number) => value * 2);

        const mappedOk = map(ok(5), mapper);
        const mappedErr = map(err('boom'), mapper);

        expect(mappedOk).toEqual(ok(10));
        expect(mappedErr).toEqual(err('boom'));
        expect(mapper).toHaveBeenCalledTimes(1);
    });

    it('flatMaps Ok values and short-circuits Err values', () => {
        const chain = jest.fn((value: number) => ok(value + 1));

        const okResult = flatMap(ok(1), chain);
        const errResult = flatMap(err('boom'), chain);

        expect(okResult).toEqual(ok(2));
        expect(errResult).toEqual(err('boom'));
        expect(chain).toHaveBeenCalledTimes(1);
    });

    it('unwrapOr returns the contained value for Ok and fallback for Err', () => {
        expect(unwrapOr(ok('value'), 'fallback')).toBe('value');
        expect(unwrapOr(err('fail'), 'fallback')).toBe('fallback');
    });

    it('mapErr transforms only Err values', () => {
        const errorMapper = jest.fn((error: string) => `wrapped:${error}`);

        const mappedErr = mapErr(err('boom'), errorMapper);
        const mappedOk = mapErr(ok(123), errorMapper);

        expect(mappedErr).toEqual(err('wrapped:boom'));
        expect(mappedOk).toEqual(ok(123));
        expect(errorMapper).toHaveBeenCalledTimes(1);
    });
});
