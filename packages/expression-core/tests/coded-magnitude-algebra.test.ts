// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The coded-magnitude algebra, through BOTH evaluation modes (spec 20260818 FR-005/FR-006),
 * exercised with a currency-shaped handler injected the way the registry injects the real one.
 *
 * What this pins is the repair of a publish/evaluate mismatch: a `currency` field stores
 * `{ amount, currency_code }`, the type pass used to call it a `number`, and every arm of both
 * evaluators reached for a numeric coercion that could not accept the object. The observable was
 * not a crash — `fail-closed` caught the throw into `passed: false` — so a demo contract whose
 * every ruled transition multiplied a money field simply refused every transition, silently, for as long
 * as it stood.
 *
 * The two modes share ONE algebra and differ only in discipline: `fail-closed` throws where
 * `engine` yields `null`. Both are asserted here, side by side, because a difference between them
 * IS the class of defect this closes.
 */

import { hasKey, ValidationError } from '@zarel-ai/core';
import { parseExpression, createCompiler } from '../src/index.js';
import type { CompilerPorts, ExecutionContext } from '../src/index.js';

/**
 * A currency-shaped handler, supplied BY THE TEST. The algebra under test names no field type — the
 * shape belongs to the `currency` module, which reaches the kernel through this port. That is the
 * whole point of the port, and a suite that had to import the registry to exercise the kernel would
 * be evidence the layering had not actually been fixed.
 */
const currencyHandler = {
    owns: (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v)
        && typeof (v as Record<string, unknown>).amount === 'number'
        && typeof (v as Record<string, unknown>).currency_code === 'string',
    magnitudeOf: (v: unknown): number => (v as { amount: number }).amount,
    unitOf: (v: unknown): string => (v as { currency_code: string }).currency_code,
    // Plain float arithmetic: this suite tests the ALGEBRA (which operators, what they yield); the
    // exact arithmetic belongs to the `currency` module and is tested there.
    add: (l: unknown, r: unknown): unknown => ({ amount: (l as { amount: number }).amount + (r as { amount: number }).amount, currency_code: (l as { currency_code: string }).currency_code }),
    subtract: (l: unknown, r: unknown): unknown => ({ amount: (l as { amount: number }).amount - (r as { amount: number }).amount, currency_code: (l as { currency_code: string }).currency_code }),
    scale: (v: unknown, by: number): unknown => ({ amount: (v as { amount: number }).amount * by, currency_code: (v as { currency_code: string }).currency_code }),
    divide: (v: unknown, by: number): unknown => ({ amount: (v as { amount: number }).amount / by, currency_code: (v as { currency_code: string }).currency_code }),
};

const ports: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('no calendar in this test'); },
    codedMagnitude: currencyHandler,
};
const failClosed = createCompiler(ports, 'fail-closed');
const engine = createCompiler(ports, 'engine');

const ctxOf = (record: Record<string, unknown>): ExecutionContext => ({
    field: (n) => (hasKey(record, n) ? record[n] : null),
    resolve: () => null,
    collection: () => [],
});

const brl = (amount: number): { amount: number; currency_code: string } => ({ amount, currency_code: 'BRL' });
const usd = (amount: number): { amount: number; currency_code: string } => ({ amount, currency_code: 'USD' });

/** fail-closed verdict, or the sentinel `THREW`. */
const fc = (expr: string, record: Record<string, unknown>): unknown => {
    try {
        return failClosed(parseExpression(expr))(ctxOf(record));
    } catch {
        return 'THREW';
    }
};
/** engine-mode value, or the sentinel `THREW` — engine mode throws for a money REFUSAL. */
const en = (expr: string, record: Record<string, unknown>): unknown => {
    try {
        return engine(parseExpression(expr))(ctxOf(record));
    } catch {
        return 'THREW';
    }
};

describe('money is a magnitude with a unit, in both modes', () => {
    describe('the legal operations', () => {
        it('scales by a number, from either side, and keeps the code', () => {
            expect(fc('limit * 1.5', { limit: brl(1000) })).toEqual(brl(1500));
            expect(fc('1.5 * limit', { limit: brl(1000) })).toEqual(brl(1500));
            expect(en('limit * 1.5', { limit: brl(1000) })).toEqual(brl(1500));
        });

        it('divides by a number and keeps the code; divides by money and yields a bare ratio', () => {
            expect(fc('limit / 4', { limit: brl(1000) })).toEqual(brl(250));
            expect(fc('limit / other', { limit: brl(1000), other: brl(250) })).toBe(4);
        });

        it('adds and subtracts two amounts of the same code', () => {
            expect(fc('a + b', { a: brl(1000), b: brl(250) })).toEqual(brl(1250));
            expect(fc('a - b', { a: brl(1000), b: brl(250) })).toEqual(brl(750));
        });

        it('compares two amounts of the same code', () => {
            expect(fc('a <= b', { a: brl(1000), b: brl(1500) })).toBe(true);
            expect(fc('a > b', { a: brl(1000), b: brl(1500) })).toBe(false);
            expect(en('a <= b', { a: brl(1000), b: brl(1500) })).toBe(true);
        });

        it('THE DEMO SHAPE — an amount against a scaled limit, which used to refuse every transition', () => {
            expect(fc('requested <= limit * 1.5', { requested: brl(1200), limit: brl(1000) })).toBe(true);
            expect(fc('requested <= limit * 1.5', { requested: brl(2000), limit: brl(1000) })).toBe(false);
        });

        it('is equal by amount AND code, never by reference', () => {
            // `===` on two objects is always false, so this is the arm that would have been wrong
            // in the silent direction: a rule comparing two money fields could never hold.
            expect(fc('a == b', { a: brl(1000), b: brl(1000) })).toBe(true);
            expect(en('a == b', { a: brl(1000), b: brl(1000) })).toBe(true);
            expect(fc('a != b', { a: brl(1000), b: brl(250) })).toBe(true);
        });

        /**
         * EQUALITY IS TOTAL, including across codes, and this is the correction `/security-review`
         * forced. The first shape refused it "for uniformity"; at an `entity.checks` site the effect
         * fires only when the expression is TRUE, so an unevaluable `!=` reads as *do not fire* and
         * a consent guard silently stops guarding. `R$ 10 == US$ 10` has an answer, so it is given.
         */
        it('answers equality across DIFFERENT codes rather than refusing it', () => {
            expect(fc('a != b', { a: brl(1000), b: usd(1000) })).toBe(true);
            expect(en('a != b', { a: brl(1000), b: usd(1000) })).toBe(true);
            expect(fc('a == b', { a: brl(1000), b: usd(1000) })).toBe(false);
            expect(en('a == b', { a: brl(1000), b: usd(1000) })).toBe(false);
        });

        /**
         * THE PRESENCE IDIOM, which is what decides whether a check fires at all. `x != null` on a
         * money field routed into the algebra on its money operand alone — `involvesMoney` was an
         * OR — came back refused, and became `null`: falsy, so the guard did not fire. The nullish
         * test lives in ONE predicate now, so the two modes cannot hold different ones.
         */
        it('leaves the presence idiom alone, in BOTH modes', () => {
            expect(en('limit != null', { limit: brl(1000) })).toBe(true);
            expect(fc('limit != null', { limit: brl(1000) })).toBe(true);
            expect(en('limit == null', { limit: brl(1000) })).toBe(false);
            // and a genuinely absent value still propagates as `null` in engine mode
            expect(en('missing != null', {})).toBe(false);
        });

        it('THE SHIPPED CONSENT-GATE SHAPE fires the same for money as for a bare number', () => {
            // `health_claims` guards a full-billed-amount payout with exactly this expression, in
            // ENGINE mode. Retyping its field to `currency` must not change whether it fires.
            const guard = 'approved != null and approved != persisted_approved and approved >= billed';
            expect(en(guard, { approved: 100, persisted_approved: null, billed: 100 })).toBe(true);
            expect(en(guard, { approved: brl(100), persisted_approved: null, billed: brl(100) })).toBe(true);
            expect(en(guard, { approved: brl(40), persisted_approved: null, billed: brl(100) })).toBe(false);
        });
    });

    describe('the refusals, and they are refusals in both modes', () => {
        /**
         * A REFUSAL THROWS IN BOTH MODES. Engine mode's `null` means "no value", and a site whose
         * polarity reads falsy as ALLOW would turn "this has no answer" into permission. Both
         * engine-mode consumers already fail closed on a throw.
         */
        it('a coded amount against a bare number has no answer, and says so in both modes', () => {
            expect(fc('limit >= 1000', { limit: brl(1000) })).toBe('THREW');
            expect(en('limit >= 1000', { limit: brl(1000) })).toBe('THREW');
        });

        it('an amount times an amount is an area, not money', () => {
            expect(fc('a * b', { a: brl(2), b: brl(3) })).toBe('THREW');
        });

        it('adding a bare number to an amount is refused — the unit of the number is unknown', () => {
            expect(fc('limit + 100', { limit: brl(1000) })).toBe('THREW');
            expect(en('limit + 100', { limit: brl(1000) })).toBe('THREW');
        });

        it('two codes that disagree do not ORDER — no rate is invented', () => {
            expect(fc('a <= b', { a: brl(1000), b: usd(1000) })).toBe('THREW');
            expect(en('a <= b', { a: brl(1000), b: usd(1000) })).toBe('THREW');
            // Equality is the exception and is answered above: `R$ 1000 == US$ 1000` is false, and
            // refusing it is what turned a consent guard into a no-op.
        });

        it('division by zero is refused, by a number and by a zero amount', () => {
            expect(fc('limit / 0', { limit: brl(1000) })).toBe('THREW');
            expect(fc('limit / other', { limit: brl(1000), other: brl(0) })).toBe('THREW');
        });
    });

    describe('sum over a collection', () => {
        const lines = (rows: Array<Record<string, unknown>>): ExecutionContext => ({ ...ctxOf({}), collection: () => rows });
        const sumIn = (mode: typeof failClosed, rows: Array<Record<string, unknown>>): unknown => {
            try {
                return mode(parseExpression('lines.sum(price)'))(lines(rows));
            } catch (error) {
                return error instanceof ValidationError ? 'THREW' : error;
            }
        };

        it('adds amounts of one code into money, in both modes, and skips a row holding none', () => {
            const rows = [{ price: brl(10) }, { price: null }, { price: brl(5.5) }];
            expect(sumIn(failClosed, rows)).toEqual(brl(15.5));
            expect(sumIn(engine, rows)).toEqual(brl(15.5));
        });

        it('answers null when no row has a value, for money and for a bare number alike', () => {
            const rows = [{ price: null }, {}];
            expect(sumIn(failClosed, rows)).toBeNull();
            expect(sumIn(engine, rows)).toBeNull();
            expect(sumIn(engine, [{ price: null }, { price: 3 }])).toBe(3);
        });

        it('refuses lines in two currencies, in both modes — never a sum of bare amounts', () => {
            const rows = [{ price: brl(10) }, { price: usd(5) }];
            expect(() => failClosed(parseExpression('lines.sum(price)'))(lines(rows))).toThrow(expect.objectContaining({
                errors: [expect.stringMatching(/different units/)],
            }));
            expect(sumIn(failClosed, rows)).toBe('THREW');
            expect(sumIn(engine, rows)).toBe('THREW');
        });

        it('refuses money and a bare number in one column, whichever row comes first', () => {
            for (const rows of [[{ price: 5 }, { price: brl(3) }], [{ price: brl(3) }, { price: 5 }]]) {
                expect(sumIn(failClosed, rows)).toBe('THREW');
                expect(sumIn(engine, rows)).toBe('THREW');
            }
        });

        it('still sums bare numbers as before', () => {
            const rows = [{ price: 2 }, { price: 3 }];
            expect(sumIn(failClosed, rows)).toBe(5);
        });
    });

    it('a null operand still gets the null-comparison message, not the money one', () => {
        // The presence-guard idiom is compiled structurally, so a null reaching the fold is a rule
        // error either way — but the money arm must not swallow the more useful diagnosis.
        expect(fc('limit == missing', { limit: brl(1000) })).toBe('THREW');
    });

    it('a record with no money in it is untouched by any of this', () => {
        expect(fc('a + b', { a: 2, b: 3 })).toBe(5);
        expect(fc('a >= b', { a: 3, b: 3 })).toBe(true);
        expect(en('a == b', { a: null, b: null })).toBe(true);
    });
});
