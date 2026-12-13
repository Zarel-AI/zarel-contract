// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `constraints` evaluation — the ONE entry point every surface calls to ask "does this value
 * satisfy the rules the author declared for this field?"
 *
 * Owns the two things that are NOT a type module's business:
 *   • DISPATCH to the type's `ConstraintValidatable`, whose absence is a typed fact rather than
 *     a lookup miss in a hand-written map.
 *   • COMPOSITION (`all_of`/`any_of`/`one_of`/`not`), which is type-independent and recurses back
 *     through the per-type predicate.
 *
 * ## Structural violations are not invertible, and that was a live defect
 *
 * The composition depth ceiling used to be pushed into the same error list as value violations.
 * Composition operators read that list to decide whether a sub-schema MATCHED — so `not` inverted
 * it. Measured (`record-validation`'s golden, case `composition/depth-overflow`): six nested `not`s
 * returned NO error at all. The ceiling fires at depth 5, the enclosing `not` sees a non-empty list,
 * reads it as "the sub-schema failed", and reports success. The field then accepted every value,
 * and the guard meant to bound the recursion was the reason.
 *
 * `any_of`/`one_of` have the same shape: a branch that "fails" only because it was too deep is
 * counted as a non-match, silently changing which branch decides the outcome.
 *
 * So the two kinds are separated at the type level. A VALUE violation is a claim about the value and
 * composition may invert it. A STRUCTURAL violation is a claim about the SCHEMA — the evaluator
 * could not evaluate it — and it propagates to the caller unchanged, no matter how many operators
 * enclose it. `not` cannot turn "I could not check this" into "this is fine".
 */

import { get } from './registry.js';
import { makeError, FIELD_TYPE_NAMES, MAX_COMPOSITION_DEPTH, type FieldValidationError, type FieldTypeName } from './vocabulary.js';
import { STRING_FORMATS, STRING_FORMAT_NAMES } from './string-formats.js';
import type { FieldView } from './capabilities.js';

// The ceiling is a structural fact in the leaf, read by BOTH the publish schema and this
// evaluator, so authoring can never accept nesting this refuses to walk.
export { MAX_COMPOSITION_DEPTH } from './vocabulary.js';

/** A composition operator's sub-schemas are the same closed per-type constraint objects. */
type Rules = Readonly<Record<string, unknown>>;

/**
 * A field's TYPE and its VIEW, inseparable.
 *
 * The type used to be a separate positional argument, which meant a call site could pass a type and
 * a view describing different fields and get silence: `('number', { constraints: { pattern: '^a' } })`
 * typechecks, dispatches to `number`, finds no numeric keys and reports the `pattern` as satisfied.
 * The predecessor took one `FieldRecord`, where the two could not come apart; one object restores
 * that without dragging a persistence shape into L0.
 */
export interface ConstrainedField extends FieldView {
    readonly fieldType: string;
}

interface Evaluation {
    /** Claims about the VALUE. Composition may invert these. */
    readonly violations: FieldValidationError[];
    /** Claims about the SCHEMA — the evaluator could not evaluate it. Never inverted. */
    readonly structural: FieldValidationError[];
    /**
     * Whether this subtree was evaluated in FULL. False once anything below refused, and it
     * propagates all the way up.
     *
     * The first version tracked this only for the immediately enclosing operator, which left the
     * suppression one level deep: with six nested `not`s the depth-5 `not` correctly emitted
     * nothing — leaving its violations EMPTY — and the depth-4 `not` then read that emptiness as
     * "the sub-schema did not match" and emitted `value must NOT match the sub-schema`. A definite
     * claim about a sub-tree the evaluator declined to walk. Fail-closed, because the structural
     * error rides alongside, but it told the operator the wrong thing: a matching-rule violation
     * instead of a nesting-depth one.
     */
    readonly complete: boolean;
}

/**
 * Evaluate a field's `constraints` against a value.
 *
 * `fieldType` is the registry key; an unknown one yields no per-type checks (composition still
 * runs), which is what the map-based predecessor did for the six types with no value-shape keys.
 * Structural violations are appended LAST, so every input that produces none is byte-identical
 * to the behaviour this replaces.
 */
export function validateFieldConstraints(
    field: ConstrainedField,
    value: unknown,
): FieldValidationError[] {
    const { violations, structural } = splitFieldConstraints(field, value);
    return [...violations, ...structural];
}

/**
 * The same evaluation, with the two channels kept APART.
 *
 * `validateFieldConstraints` concatenates them because the write boundary reports one list in a
 * 422. A caller that has to decide *whether a verdict is complete* — the injected client-side
 * checker below — needs the split, and reading it back out of the flat list by matching
 * `constraint === 'composition'` would be a census binding on a token rather than on the
 * predicate. One evaluation, two readers.
 */
function splitFieldConstraints(
    field: ConstrainedField,
    value: unknown,
): { violations: FieldValidationError[]; structural: FieldValidationError[] } {
    const { violations, structural } = evaluate(field, value, field.constraints ?? {}, 0);
    // Structural errors are DEDUPLICATED. Each refused branch pushes its own, and every enclosing
    // level propagates it verbatim, so `any_of: [tooDeepA, tooDeepB, tooDeepC]` produced three
    // byte-identical `composition` lines for one authoring mistake. They carry no index or path to
    // tell them apart, so they are duplicates rather than three findings — unlike the value
    // violations, which are deduplicated by nothing because each one is about a different rule.
    const seen = new Set<string>();
    const distinctStructural = structural.filter((e) => {
        if (seen.has(e.message)) return false;
        seen.add(e.message);
        return true;
    });
    return { violations, structural: distinctStructural };
}

function evaluate(
    field: ConstrainedField,
    value: unknown,
    rules: Rules,
    depth: number,
): Evaluation {
    const violations: FieldValidationError[] = [];
    const structural: FieldValidationError[] = [];
    let complete = true;

    // ── Per-type value conformance ──────────────────────────────────────────────────────────
    // `get` throws on an unknown field type; an unknown type is not an error here (composition
    // still applies), so membership is checked without throwing.
    const module = isFieldTypeName(field.fieldType) ? get(field.fieldType) : undefined;
    if (module?.ConstraintValidatable) {
        violations.push(...module.ConstraintValidatable.validateConstraints({ ...field, constraints: rules }, value));
    }

    // ── Composition ─────────────────────────────────────────────────────────────────────────
    /**
     * A sub-schema MATCHES when it produced no value violations. Structural ones bubble.
     *
     * The ceiling is checked HERE, at the point of recursion, and not at the top of `evaluate` —
     * `depth` counts composition levels ENTERED, so a leaf sitting at the ceiling with no operators
     * of its own has nothing left to walk and is legal. Checking on arrival instead made the
     * evaluator refuse exactly one level shallower than the publish schema accepts, which is the
     * two-ends-disagree defect this ceiling exists to end. Caught by the complement clause in
     * `constraint-composition-depth.test.ts`, which is why that clause is there.
     *
     * A refusal is STRUCTURAL: it says the evaluator could not evaluate the sub-schema, so it must
     * not be reported as "the sub-schema did not match" — that is what let `not` invert it. The
     * branch is treated as matched-unknown (`matched: true` would assert a match it never checked,
     * `false` would assert a non-match it never checked), so the operator's own verdict is
     * suppressed and the structural error is the answer the caller gets.
     */
    const sub = (schema: Rules): { matched: boolean; errors: FieldValidationError[]; evaluated: boolean } => {
        if (depth + 1 > MAX_COMPOSITION_DEPTH) {
            structural.push(makeError(
                field.name, 'composition', `depth <= ${MAX_COMPOSITION_DEPTH}`, `depth ${depth + 1}`,
            ));
            complete = false;
            return { matched: false, errors: [], evaluated: false };
        }
        const result = evaluate(field, value, schema, depth + 1);
        structural.push(...result.structural);
        // An INCOMPLETE subtree cannot yield a verdict either: its emptiness means "not finished",
        // not "nothing was wrong". Propagating `complete` is what keeps the suppression from
        // stopping at the first enclosing operator.
        if (!result.complete) complete = false;
        return { matched: result.violations.length === 0, errors: result.violations, evaluated: result.complete };
    };

    if (rules.all_of !== undefined) {
        const schemas = rules.all_of as Rules[];
        for (let i = 0; i < schemas.length; i++) {
            const { matched, errors, evaluated } = sub(schemas[i]);
            if (evaluated && !matched) {
                violations.push({
                    ...makeError(
                        field.name, 'all_of',
                        `all sub-schemas must match (failed at index ${i})`,
                        errors.map(e => e.message).join('; '),
                    ),
                    // `all_of` is a CONJUNCTION, so every reason underneath it is a reason the
                    // value is wrong, and each one is separately actionable: "the ceiling is 850"
                    // rather than "some rule failed". `any_of`/`one_of` deliberately carry none —
                    // their branches are ALTERNATIVES, and naming one branch's bound as if it were
                    // required is worse than saying nothing.
                    causes: errors,
                });
            }
        }
    }
    if (rules.any_of !== undefined) {
        const schemas = rules.any_of as Rules[];
        // Every branch is walked rather than short-circuited, so a structural violation in a later
        // branch still reaches the caller. An unevaluated branch cannot count as a non-match.
        const results = schemas.map(schema => sub(schema));
        if (results.every(r => r.evaluated) && !results.some(r => r.matched)) {
            violations.push(makeError(field.name, 'any_of', 'at least one sub-schema must match', value));
        }
    }
    if (rules.one_of !== undefined) {
        const schemas = rules.one_of as Rules[];
        const results = schemas.map(schema => sub(schema));
        const matchCount = results.filter(r => r.matched).length;
        // A single unevaluated branch makes the COUNT meaningless, so no verdict is reported —
        // the structural error is what the caller acts on.
        if (results.every(r => r.evaluated) && matchCount !== 1) {
            violations.push(makeError(
                field.name, 'one_of', 'exactly one sub-schema must match', `${matchCount} matched`,
            ));
        }
    }
    if (rules.not !== undefined) {
        const { matched, evaluated } = sub(rules.not as Rules);
        if (evaluated && matched) {
            violations.push(makeError(field.name, 'not', 'value must NOT match the sub-schema', value));
        }
    }

    return { violations, structural, complete };
}

// The membership set comes from the registry's own vocabulary, never a set listed here.
const KNOWN_FIELD_TYPES: ReadonlySet<string> = new Set<string>(FIELD_TYPE_NAMES);

/** Registry membership without throwing — `get` rejects an unknown name. */
function isFieldTypeName(value: string): value is FieldTypeName {
    return KNOWN_FIELD_TYPES.has(value);
}

// ═════════════════════════════════════════════════════════════════════════════════════════
// The injected client-side checker
// ═════════════════════════════════════════════════════════════════════════════════════════

/**
 * The constraint keys this evaluator does NOT settle.
 *
 * `unique` is a rule about the record SET, not about a value: it is enforced by reading
 * `constraints.unique` — the DB reflection trigger plus the app-level pre-check — which is why
 * `constraint-schemas.ts` admits it at the TOP LEVEL only and why no `ConstraintValidatable`
 * touches it. Evaluating a value against it here is not merely unimplemented, it is impossible.
 *
 * This list is the ONE place the exception is written, and it is not trusted on its word:
 * a lint gate derives `ADMITTED` from the per-type constraint schemas
 * and `EVALUATED` from the `rules.<key>` reads across `field-types/`, and asserts
 * `ADMITTED − EVALUATED` is exactly this set. A key that becomes authorable without a predicate
 * fails the build rather than publishing clean and validating nowhere — which is the disease
 * `format: slug` was.
 */
export const UNEVALUATED_CONSTRAINTS: readonly string[] = ['unique', 'unique_where'];

const UNEVALUATED: ReadonlySet<string> = new Set(UNEVALUATED_CONSTRAINTS);

/**
 * `expected` → format name, inverted from the format vocabulary itself rather than typed out, so a
 * format added to `STRING_FORMATS` is qualified the day it becomes authorable. The
 * violation a UI localizes must name the RULE, and `format` alone does not: `format: email` and
 * `format: phone` are different messages to a human.
 */
const FORMAT_BY_EXPECTED: ReadonlyMap<unknown, string> = new Map(
    STRING_FORMAT_NAMES.map((name) => [STRING_FORMATS[name].expected as unknown, name]),
);

/** One violated rule, in the form a presentation layer can localize. */
export interface ConstraintViolation {
    /**
     * The rule identity: the constraint key, qualified where the key alone is ambiguous
     * (`format:email`). Never prose — prose cannot be translated by the consumer.
     */
    readonly rule: string;
    /** What the rule required, for message interpolation. */
    readonly expected: unknown;
    /** What the value was, for message interpolation. */
    readonly actual: unknown;
    /**
     * The reasons underneath a conjunction (`all_of`), each separately actionable. Present only
     * where every one of them is a reason the value is wrong; an operator with alternatives
     * (`any_of`/`one_of`) gets none, because naming one branch's bound as if it were required
     * misleads.
     */
    readonly causes?: readonly ConstraintViolation[];
}

/**
 * The verdict, as a discriminated union so a consumer cannot read the violations and silently drop
 * the fact that the verdict is INCOMPLETE. Both branches carry `violations` — a definite violation
 * is worth showing whether or not the rest could be settled — and only the incomplete branch
 * carries `deferred`, so reaching it requires narrowing.
 */
export type ConstraintCheck =
    /** Every rule this field declares was settled here. `violations` is the whole answer. */
    | { readonly outcome: 'checked'; readonly violations: readonly ConstraintViolation[] }
    /** At least one declared rule could not be settled here; `deferred` names them. */
    | {
        readonly outcome: 'unevaluable';
        readonly violations: readonly ConstraintViolation[];
        readonly deferred: readonly string[];
    };

/**
 * Which of the field's declared rules this evaluator does not settle — a property of the
 * DECLARATION alone, which is why it takes no value. A UI reads it to disclose, before the user
 * has typed anything, that the field carries a rule only the server can settle.
 *
 * A field type the registry does not KNOW settles nothing: its rules may nest anything, and this
 * build cannot evaluate a single one of them, so every declared key is deferred — composition
 * included. Fail-closed, because the answer "I could not check this" must never be rounded down to
 * "this is fine". That case is version skew: a catalog published against a newer vocabulary than
 * the bundle reading it.
 *
 * A type the registry KNOWS but which has no `ConstraintValidatable` is a different thing, and an
 * earlier version of this function conflated them. `BaseConstraintsSchema` admits only `unique`
 * plus composition over empty leaves, so such a field is evaluated here EXACTLY as the write
 * boundary evaluates it — vacuously, and identically at both ends. Reporting it deferred claimed
 * the client had settled nothing while it had settled everything the server will, which made the
 * verdict say `unevaluable` and carry a hard violation in the same breath.
 *
 * For every known type, then, the deferred set is exactly the declared keys in
 * {@link UNEVALUATED_CONSTRAINTS}. That is sound because the per-type constraint schemas are
 * `.strict()` — a key not admitted for the type cannot survive publish — and because
 * `lint-one-field-validator` clause 3 asserts every admitted key has a predicate.
 */
export function deferredConstraints(field: ConstrainedField): readonly string[] {
    const declared = Object.keys(field.constraints ?? {});
    if (!isFieldTypeName(field.fieldType)) return declared;
    return declared.filter((key) => UNEVALUATED.has(key));
}

/**
 * Evaluate a field's constraints and say, in the same answer, whether the verdict is complete.
 *
 * This is what a client-side form injects (`@zarel-ai/react`'s `FieldConstraintChecker` port): the
 * form owns coercion, presence and the message catalogue; the RULES are this package's, evaluated
 * once here rather than re-implemented behind a boundary the form may not cross
 * (`react-cannot-import-internal`).
 *
 * A STRUCTURAL error — the evaluator declined to walk a sub-schema — is deferred, never a
 * violation. It is a claim about the schema, not about the value.
 */
export function checkFieldConstraints(field: ConstrainedField, value: unknown): ConstraintCheck {
    const { violations, structural } = splitFieldConstraints(field, value);
    const mapped = violations.map(toViolation);
    const deferred = [
        ...deferredConstraints(field),
        ...structural.map((e) => e.constraint),
    ];
    const distinct = [...new Set(deferred)];
    if (distinct.length === 0) return { outcome: 'checked', violations: mapped };
    return { outcome: 'unevaluable', violations: mapped, deferred: distinct };
}

function toViolation(error: FieldValidationError): ConstraintViolation {
    const format = error.constraint === 'format'
        ? FORMAT_BY_EXPECTED.get(error.expected)
        : undefined;
    return {
        rule: format === undefined ? error.constraint : `format:${format}`,
        expected: error.expected,
        actual: error.actual,
        ...(error.causes === undefined ? {} : { causes: error.causes.map(toViolation) }),
    };
}

/**
 * The two questions a form asks, as one value.
 *
 * `@zarel-ai/react`'s `FieldConstraintChecker` port is a two-member interface — the disclosure is a
 * fact about the DECLARATION and has to be legible before the user types, while a verdict needs a
 * value — and a host satisfies it with this. The assignment at each host is what proves the two
 * shapes agree; nothing else does.
 *
 * The two cannot disagree: `checkFieldConstraints` computes its own `deferred` by calling
 * `deferredConstraints`, which is the other member.
 */
export const fieldConstraintChecker = {
    deferred: deferredConstraints,
    check: checkFieldConstraints,
};
