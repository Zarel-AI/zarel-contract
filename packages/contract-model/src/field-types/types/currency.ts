// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `currency` — a JSON object `{ amount, currency_code }` (jsonb-backed). Self-contained capability
 * module: value validation, MCP Zod, and numeric-bound constraints. No scalar order
 * (jsonb) → not SqlComparable; not temporal.
 */
import { z } from 'zod';
import { hasKey, ValidationError } from '@zarel-ai/core';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { CodedAggregateSql, FieldTypeModule, SqlText } from '../capabilities.js';
import { checkNumberConstraints } from '../constraint-checks.js';
import { CurrencyConstraintsSchema } from '../constraint-schemas.js';
import { addAmounts, divideAmount, scaleAmount, subtractAmounts } from './currency-arithmetic.js';

const amountOf = (value: unknown): number => (value as { amount: number }).amount;
const codeOf = (value: unknown): string => (value as { currency_code: string }).currency_code;
const moneyOf = (amount: number, currencyCode: string): unknown => ({ amount, currency_code: currencyCode });

/**
 * A `currency` is stored as jsonb `{ amount, currency_code }`, and `amount` is a JSON number, which
 * Postgres keeps as `numeric`: summed as `numeric`, `10.1 + 20.2` is `30.3` with no binary float. A row
 * whose value is not that shape holds no value (as the in-memory evaluator skips a null), and the
 * distinct codes over the rows holding one are counted: more than one is a rule error, raised by
 * `read` from the marker the SQL answers in place of an amount.
 */
const MIXED_CODES = 'currency_codes';
const currencyAggregateSql: CodedAggregateSql = {
    aggregate(fn, value): SqlText {
        // The text is built left to right in ONE expression, so each use of the value appends its bindings in place.
        const bindings: unknown[] = [];
        const v = (): string => { bindings.push(...value.bindings); return value.sql; };
        const held = (): string => `(jsonb_typeof(${v()}) = 'object' AND jsonb_typeof(${v()}->'amount') = 'number'`
            + ` AND jsonb_typeof(${v()}->'currency_code') = 'string')`;
        const code = (): string => `(${v()}->>'currency_code')`;
        const sql = `CASE WHEN COUNT(*) FILTER (WHERE ${held()}) = 0 THEN NULL`
            + ` WHEN COUNT(DISTINCT ${code()}) FILTER (WHERE ${held()}) > 1`
            + ` THEN jsonb_build_object('${MIXED_CODES}', jsonb_agg(DISTINCT ${code()}) FILTER (WHERE ${held()}))`
            + ` ELSE jsonb_build_object('amount', ${fn.toUpperCase()}((${v()}->>'amount')::numeric) FILTER (WHERE ${held()}),`
            + ` 'currency_code', MIN(${code()}) FILTER (WHERE ${held()})) END`;
        return { sql, bindings };
    },
    read(raw): unknown {
        if (raw === null || raw === undefined) return null;
        const obj = raw as Record<string, unknown>;
        if (hasKey(obj, MIXED_CODES)) {
            throw new ValidationError([
                'cannot combine two coded values of different units — two coded values only compare or combine when '
                + 'their units agree, and this layer holds no conversion rate.',
            ]);
        }
        return moneyOf(obj.amount as number, obj.currency_code as string);
    },
};

const currency = {
    meta: meta('currency'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
                return makeError(view.name, 'type', 'object { amount, currency_code }', typeof value);
            }
            const obj = value as Record<string, unknown>;
            if (typeof obj.amount !== 'number') {
                return makeError(view.name, 'type', 'number (amount)', typeof obj.amount);
            }
            if (typeof obj.currency_code !== 'string') {
                return makeError(view.name, 'type', 'string (currency_code)', typeof obj.currency_code);
            }
            return null;
        },
    },

    ZodProducing: {
        zodSchema: (): z.ZodTypeAny => z.object({
            amount: z.number(),
            currency_code: z.string(),
        }),
    },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => CurrencyConstraintsSchema },

    // The numeric bounds apply to the `.amount` of the `{ amount, currency_code }`
    // primitive. A value that is not that shape contributes no constraint errors — its
    // `Validatable` sibling has already rejected it, and reporting a bound violation on top would
    // name the wrong defect.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => {
            const obj = value as Record<string, unknown> | null;
            if (!obj || typeof obj.amount !== 'number') return [];
            const rules = view.constraints ?? {};
            const errors = checkNumberConstraints(view.name, obj.amount, rules);
            // `currency_codes`: the codes the field may hold. A value whose code is not a string has
            // been refused by `Validatable`, which names the right defect.
            const codes = rules.currency_codes;
            if (Array.isArray(codes) && typeof obj.currency_code === 'string' && !codes.includes(obj.currency_code)) {
                errors.push(makeError(view.name, 'currency_codes', codes, obj.currency_code));
            }
            return errors;
        },
    },

    /**
     * Capability — the parts the expression kernel needs, and nothing about operators.
     * The SHAPE lives here, beside the `Validatable` that already knows it, instead of being
     * duck-typed a second time inside `expression-core`: the kernel is layer 0 and takes its
     * registry knowledge through DI ports, so a copy of this shape down there was a mirror kept
     * honest by a lint gate rather than by the compiler.
     */
    CodedMagnitude: {
        owns: (value): boolean => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
            const obj = value as Record<string, unknown>;
            return typeof obj.amount === 'number' && typeof obj.currency_code === 'string';
        },
        magnitudeOf: amountOf,
        unitOf: codeOf,
        // Exact: see `currency-arithmetic.ts` — `±` carries no rounding, `·` and `/` round half-even
        // to the platform's four fractional digits.
        add: (left, right): unknown => moneyOf(addAmounts(amountOf(left), amountOf(right)), codeOf(left)),
        subtract: (left, right): unknown => moneyOf(subtractAmounts(amountOf(left), amountOf(right)), codeOf(left)),
        scale: (value, by): unknown => moneyOf(scaleAmount(amountOf(value), by), codeOf(value)),
        divide: (value, by): unknown => moneyOf(divideAmount(amountOf(value), by), codeOf(value)),
        sql: currencyAggregateSql,
    },

    /**
     * Capability — how an amount reads in prose. Without it, interpolating a `currency`
     * into a flow instruction produced `JSON.stringify` output: an LLM told to congratulate a user
     * on an increase to `{"amount":12000,"currency_code":"BRL"}`.
     *
     * The amount renders as stored. The expression algebra builds exact amounts (`±` rounds nothing,
     * `·` and `/` stop at four fractional digits: `currency-arithmetic.ts`), so nothing here rounds,
     * and a `currency` declaration carries no precision of its own for it to read.
     */
    TextRenderable: {
        renderText: (value): string | null => {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
            const obj = value as Record<string, unknown>;
            if (typeof obj.amount !== 'number' || typeof obj.currency_code !== 'string') return null;
            return `${obj.currency_code} ${obj.amount}`;
        },
    },

    // A currency field's DECLARATION must name a default currency code (the type owns
    // this, retiring the hand-written refine in entity-schemas + the dup in field-service). A falsy
    // check (rejecting `''`/`0`, not just null/undefined) preserves field-service's prior strictness
    // — an empty currency code is not a valid ISO code.
    DeclarationValidatable: {
        validateDeclaration: (decl): string | null => {
            if (!decl.config?.default_currency) return 'Currency fields must specify config.default_currency';
            // `default_currency` is the only key read. An unknown one (`precision` was written in
            // three shipped contracts and honoured by nothing) is refused rather than silently ignored.
            const unknown = Object.keys(decl.config).filter((key) => key !== 'default_currency');
            if (unknown.length > 0) return `Currency fields take only config.default_currency; unknown config: ${unknown.join(', ')}`;
            // The Desk's form and the assistant fill `currency_code` from `default_currency`, so a default
            // outside the field's own `currency_codes` would be a value its every write refuses.
            const codes = (decl.constraints as { readonly currency_codes?: unknown } | undefined | null)?.currency_codes;
            return Array.isArray(codes) && !codes.includes(decl.config.default_currency)
                ? `Currency fields: config.default_currency is not one of constraints.currency_codes (${codes.join(', ')})`
                : null;
        },
    },
} satisfies FieldTypeModule;

/**
 * The currency codes a `currency` field can hold: its `constraints.currency_codes`, which every write
 * enforces, or, when it declares none, its `config.default_currency` — the one code its declaration names. The
 * ONE statement of "what a field can hold": a publish judging a payment block against its service reads this,
 * and `validateConstraints` above enforces the same list, so the publish refusal is true of every stored value.
 */
export function currenciesOfField(field: {
    readonly config?: Readonly<Record<string, unknown>>;
    /** Typed `unknown` as the parsed field carries it: the schema validated it, this reads one key. */
    readonly constraints?: unknown;
}): readonly string[] {
    const declared = (field.constraints as { readonly currency_codes?: unknown } | undefined | null)?.currency_codes;
    if (Array.isArray(declared)) return declared as string[];
    const fallback = field.config?.default_currency;
    return typeof fallback === 'string' ? [fallback] : [];
}

export default currency;
