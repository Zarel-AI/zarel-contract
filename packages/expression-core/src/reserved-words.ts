// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Reserved words.
 *
 * **Ten words, and only ten.** Reserved exactly where grammatical ambiguity demands it: each
 * one is a token the parser gives its own meaning to, so a field named `null` or an entity named
 * `value` would be unreachable in an expression rather than merely confusing.
 *
 * **The 26 function and aggregation names are NOT reserved.** `sum` `avg` `min` `max` `count` `abs`
 * `ceil` `floor` `round` `number` `date` `time` `datetime` `period` `duration` `now` `today` `year`
 * `month` `day` `hour` `minute` `second` `weekday` `contains` `removes` all stay available as field names. The two-token
 * lookahead in the parser (`.AGGFN` + `(`, and `IDENT` + `(` for calls) is what makes that safe —
 * and it is not optional: a shipped demo contract has a field named `year`, so reserving
 * the function names would break a shipped contract.
 *
 * **Enforced against entity and field names ONLY.** Those are the two things the parser can see as
 * an identifier. Role, phase, action and check names never appear inside an expression, so
 * reserving words against them would be a restriction with no defect behind it.
 */

/** The 10. */
export const RESERVED_WORDS: ReadonlySet<string> = new Set([
    'and', 'or', 'not',      // logical operators
    'true', 'false', 'null', // literals
    'persisted', 'value',    // roots the narrow profiles give meaning to
    'actor',                 // who makes the write, a root of checks and external tools
    'written',               // the record being written, the root of a lookup's filter at checks
]);

/*
 * The 26 function and aggregation names are deliberately NOT enumerated here.
 *
 * Their authority is the FUNCTION REGISTRY (L1, `@zarel-ai/expression-engine`), which this L0
 * module must not import and must not shadow. Re-listing them would create a second vocabulary
 * that silently drifts from the first — and, because five of them (`date`, `time`, `datetime`,
 * `period`, `duration`) coincide with field-type names, it would also read as an inline field-type
 * family enumeration, which `lint-field-type-dispatch` rejects on sight and rightly so.
 *
 * The property that matters — that none of them is reserved — is asserted in
 * `tests/fitness/profile-exhaustiveness.test.ts`, where the expected list lives as test data.
 */

/** What may carry a reserved-word collision — the two things an expression can name. */
export type NameKind = 'entity' | 'field';

/**
 * Reject a reserved word used as an entity or field name.
 *
 * @param where a human-readable location, prefixed onto the message.
 * @returns the error message, or `undefined` when the name is fine.
 */
export function reservedWordError(name: string, kind: NameKind, where?: string): string | undefined {
    if (!RESERVED_WORDS.has(name)) return undefined;
    const prefix = where ? `${where}: ` : '';
    return `${prefix}'${name}' is a reserved word in the expression grammar and cannot be used as `
        + `a ${kind} name — an expression referring to it could not be parsed as a reference`;
}
