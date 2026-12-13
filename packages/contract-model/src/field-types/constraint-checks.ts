// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Shared pure `constraints` PREDICATES for the capability modules — the value-conformance half,
 * relocated here from `record-validation` (completing the migration whose type-validation half
 * already landed).
 *
 * WHY THEY MOVED. There were three compilers of one field descriptor: these predicates at the
 * write boundary, `zod-builders.ts` for the MCP tool schema, and a hand-written 293-line copy in
 * the React form library for the dashboard form. The third was the weakest and the one a human types
 * into — it silently ignored `multiple_of`, both exclusive bounds, `non_negative`, `time` bounds,
 * every array rule and all four composition operators, so a `pattern` nested in `any_of` read as
 * validated and was not. The React form library may not import any `@zarel-ai/*` package, so the
 * predicate has to reach it by INJECTION — which requires it to live somewhere
 * pure that the write boundary and a browser bundle can both reach. That is here.
 *
 * `makeError` was already re-homed to the L0 leaf "so a type module can build its own errors"
 * (`vocabulary.ts`), which is this move pre-positioned.
 *
 * Import surface: `vocabulary.ts` + `@zarel-ai/core` + field-types siblings — the L0-legal set
 * (`field-types-modules-core-zod-only`). `timeToMs` comes from `@zarel-ai/core` directly; the code
 * this replaces reached the SAME function through `@zarel-ai/expression-engine`, which merely
 * re-exports it, so the door changes and the behaviour cannot.
 *
 * BEHAVIOUR IS PRESERVED VERBATIM, including emission ORDER, and that is pinned by
 * `record-validation`'s constraint-matrix golden — the order is what an operator reads in a 422.
 */

import { timeToMs } from '@zarel-ai/core';
import { makeError, type FieldValidationError } from './vocabulary.js';
import { STRING_FORMATS, isStringFormatName } from './string-formats.js';

/** The `constraints` block as the predicates read it — values are `unknown` by construction. */
export type ConstraintRules = Readonly<Record<string, unknown>>;

/**
 * String-family value conformance: `pattern`, `min_length`, `max_length`, `format`.
 * Shared by `string`, `markdown`, `date` and `datetime` — dispatched by the KEYS present, never
 * by type name.
 */
export function checkStringConstraints(
    fieldName: string, value: string, rules: ConstraintRules,
): FieldValidationError[] {
    const errors: FieldValidationError[] = [];
    if (rules.pattern !== undefined) {
        const patternValue = typeof rules.pattern === 'string'
            ? rules.pattern
            : JSON.stringify(rules.pattern);
        try {
            const regex = new RegExp(rules.pattern as string);
            if (!regex.test(value)) {
                errors.push(makeError(fieldName, 'pattern', rules.pattern, value));
            }
        } catch {
            errors.push(makeError(fieldName, 'pattern', rules.pattern, `invalid regex: ${patternValue}`));
        }
    }
    if (rules.min_length !== undefined) {
        const min = rules.min_length as number;
        if (value.length < min) {
            errors.push(makeError(fieldName, 'min_length', min, value.length));
        }
    }
    if (rules.max_length !== undefined) {
        const max = rules.max_length as number;
        if (value.length > max) {
            errors.push(makeError(fieldName, 'max_length', max, value.length));
        }
    }
    if (rules.format !== undefined) {
        const formatError = checkFormat(fieldName, value, rules.format);
        if (formatError) errors.push(formatError);
    }
    return errors;
}

/**
 * Enforce `constraints.format` against the single format vocabulary.
 *
 * An UNKNOWN format is an ERROR, not a skip. It used to warn and return null, citing JSON
 * Schema draft-07's "unknown formats are annotations" — true of a document being DESCRIBED,
 * wrong for a tenant contract being ENFORCED, and the reason `format: slug` looked like a rule
 * while validating nowhere. `format` is a closed enum at publish now, so reaching this branch
 * means a value that bypassed publish validation.
 */
function checkFormat(
    fieldName: string, value: string, format: unknown,
): FieldValidationError | null {
    if (!isStringFormatName(format)) {
        return makeError(fieldName, 'format', `one of ${Object.keys(STRING_FORMATS).join(', ')}`, format);
    }
    const spec = STRING_FORMATS[format];
    return spec.test(value) ? null : makeError(fieldName, 'format', spec.expected, value);
}

/**
 * Numeric value conformance: the JSON-Schema draft-07 bounds. Shared by `number`, the
 * millisecond-backed `duration`, and `currency` (which applies them to `.amount`).
 */
export function checkNumberConstraints(
    fieldName: string, value: number, rules: ConstraintRules,
): FieldValidationError[] {
    const errors: FieldValidationError[] = [];
    if (rules.minimum !== undefined) {
        const min = rules.minimum as number;
        if (value < min) errors.push(makeError(fieldName, 'minimum', min, value));
    }
    if (rules.maximum !== undefined) {
        const max = rules.maximum as number;
        if (value > max) errors.push(makeError(fieldName, 'maximum', max, value));
    }
    if (rules.exclusive_minimum !== undefined) {
        const min = rules.exclusive_minimum as number;
        if (value <= min) errors.push(makeError(fieldName, 'exclusive_minimum', min, value));
    }
    if (rules.exclusive_maximum !== undefined) {
        const max = rules.exclusive_maximum as number;
        if (value >= max) errors.push(makeError(fieldName, 'exclusive_maximum', max, value));
    }
    if (rules.multiple_of !== undefined) {
        const divisor = rules.multiple_of as number;
        // Integer-scaled so a decimal step is exact: plain `%` on floats reports 1.005 as a
        // multiple of 0.01, which is the price-field case this arithmetic exists for.
        const dStr = String(divisor);
        const vStr = String(value);
        const dDecimals = dStr.includes('.') ? dStr.split('.')[1].length : 0;
        const vDecimals = vStr.includes('.') ? vStr.split('.')[1].length : 0;
        const maxDecimals = Math.max(dDecimals, vDecimals);
        const factor = Math.pow(10, maxDecimals);
        const intValue = Math.round(value * factor);
        const intDivisor = Math.round(divisor * factor);
        if (intValue % intDivisor !== 0) {
            errors.push(makeError(fieldName, 'multiple_of', divisor, value));
        }
    }
    return errors;
}

/** Collection value conformance for `reference[]`: `min_items`, `max_items`, `unique_items`. */
export function checkArrayConstraints(
    fieldName: string, value: readonly unknown[], rules: ConstraintRules,
): FieldValidationError[] {
    const errors: FieldValidationError[] = [];
    if (rules.min_items !== undefined) {
        const min = rules.min_items as number;
        if (value.length < min) errors.push(makeError(fieldName, 'min_items', min, value.length));
    }
    if (rules.max_items !== undefined) {
        const max = rules.max_items as number;
        if (value.length > max) errors.push(makeError(fieldName, 'max_items', max, value.length));
    }
    if (rules.unique_items === true) {
        const unique = new Set(value.map(v => JSON.stringify(v)));
        if (unique.size !== value.length) {
            errors.push(makeError(fieldName, 'unique_items', true, false));
        }
    }
    return errors;
}

/**
 * `time` bounds `minimum`/`maximum` are strict time-of-day strings, compared by
 * milliseconds-of-day so the check is robust to fractional-width spelling ('09:00:00.5' is
 * '09:00:00.500') and matches the type's canonical ordering rather than raw lexicographic.
 *
 * A present-but-unparseable BOUND is a fail-loud error, never a silent skip — a skip would let a
 * record bypass an intended constraint. Publish-time schema validation normally rejects such a
 * bound first; this is the belt for a direct-mutation seam. An unparseable VALUE is skipped here
 * because `Validatable.validate` already rejected it.
 *
 * ## `expected` holds the BOUND, and the malformed-bound case has its own name
 *
 * Both were prose in a structured field, and a consumer that interpolates `expected` — which is
 * what it is documented for — rendered "Must be at least >= 09:00:00" and, worse, "Must be at
 * least a valid time-of-day bound (HH:mm:ss[.fff])". The second is two different
 * claims collapsed into one constraint name, one about the VALUE and one about the SCHEMA. They
 * are `minimum` and `minimum_bound` now. The operator-facing `message` still spells the
 * comparison, because `makeError` composes it from the same parts.
 */
const TIME_BOUND_EXPECTED = 'a valid time-of-day bound (HH:mm:ss[.fff])';

export function checkTimeConstraints(
    fieldName: string, value: unknown, rules: ConstraintRules,
): FieldValidationError[] {
    const errors: FieldValidationError[] = [];
    const ms = timeToMs(value);
    if (ms === null) return errors;
    if (typeof rules.minimum === 'string') {
        const min = timeToMs(rules.minimum);
        if (min === null) {
            errors.push(makeError(fieldName, 'minimum_bound', TIME_BOUND_EXPECTED, rules.minimum));
        } else if (ms < min) {
            errors.push(makeError(fieldName, 'minimum', rules.minimum, value));
        }
    }
    if (typeof rules.maximum === 'string') {
        const max = timeToMs(rules.maximum);
        if (max === null) {
            errors.push(makeError(fieldName, 'maximum_bound', TIME_BOUND_EXPECTED, rules.maximum));
        } else if (ms > max) {
            errors.push(makeError(fieldName, 'maximum', rules.maximum, value));
        }
    }
    return errors;
}
