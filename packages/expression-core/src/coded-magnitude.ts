// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Arithmetic over values that are a MAGNITUDE plus a UNIT — one algebra, read by both evaluation
 * modes, and generic over the injected {@link CodedMagnitude} handler.
 *
 * NOTHING HERE NAMES A FIELD TYPE, and that is the point. `expression-core` is the layer-0 kernel;
 * the layer table says registry data reaches it "injected from L1 via DI ports". The first shape of
 * this module ignored that: it carried the `{ amount, currency_code }` shape, recognised it by
 * duck-typing, and kept that copy honest with a lint gate. A gate policing a mirror is what the
 * field-type capability pattern exists to remove — `TemporalArithmetic` states the same ruling for
 * the sibling case: the module supplies its classification, the ALGEBRA stays in one authority, and
 * dispatch is never on a type name.
 *
 * WHY THE ALGEBRA IS HERE AND NOT IN THE MODULE. It is not single-type behaviour: `magnitude ·
 * number` mixes a coded value with a bare one, and which operators are legal is a property of the
 * GRAMMAR, not of the type. The handler answers questions about a value and does the arithmetic on
 * it, exactly (a magnitude is not assumed to be a binary float); this decides which operators are
 * legal and what they yield.
 *
 * WHAT IS LEGAL — the same table the publish-time checker enforces:
 *
 * | expression | yields |
 * |---|---|
 * | `coded · number`, `number · coded` | `coded` — scaling keeps the unit |
 * | `coded / number` | `coded` |
 * | `coded / coded` | `number` — a ratio, the unit cancels |
 * | `coded ± coded` | `coded` |
 * | `coded ⋛ coded`, `coded ==/!= coded` | `boolean` |
 *
 * EQUALITY IS TOTAL, including across units. `R$ 10 == US$ 10` has an answer — `false` — so it is
 * answered. The first shape refused it "for uniformity", and `/security-review` showed the cost: at
 * an `entity.checks` site the effect fires when the expression is TRUE, so an unevaluable `!=`
 * reads as *do not fire* and a consent guard silently stops guarding.
 *
 * A DIVIDE BY ZERO REFUSES HERE while the numeric arm beside it answers `null` in engine mode, and
 * the asymmetry is deliberate rather than an oversight `/code-review` should keep flagging. At an
 * `entity.checks` site a falsy answer means the guard does not fire, so the numeric `null` is a
 * pre-existing fail-open of exactly the family the security review found in this module. Aligning
 * the coded path DOWN to it would re-introduce what was just repaired; the numeric one is filed.
 *
 * A REFUSAL IS NOT AN ABSENT VALUE. {@link applyMagnitude} throws in BOTH modes: engine mode's
 * `null` means "no value", and a site whose polarity reads falsy as ALLOW would turn a refusal into
 * permission. Both engine-mode consumers already fail closed on a throw (`check-service` denies an
 * unevaluable guard for both effects; `computed` records the field failed). Absence is a different
 * thing and still propagates — {@link magnitudeApplies} refuses a nullish operand, so `x == null`
 * never enters the algebra at all.
 */

import { ValidationError } from '@zarel-ai/core';
import type { BinaryOperator } from './expression-ast.js';
import type { CodedMagnitude } from './ports.js';

/**
 * The handler for this pair, or `null` — the ONE entry condition, asked by both modes before
 * they reach for their numeric coercion (that coercion is what produced *"Cannot convert left
 * ([object Object]) to number"*).
 *
 * The nullish test lives HERE, not at the call sites, and that is the repair of a real fail-open:
 * `fail-closed` had the guard and `engine` did not, so `<coded> != null` — the presence idiom a
 * check is written with — entered the algebra on its coded operand alone, came back refused, and
 * became `null`. One predicate is the only way two modes cannot drift on it again.
 *
 * It returns the HANDLER rather than a boolean because a type predicate would be a lie: `false`
 * also means "neither operand is coded", so narrowing the handler to `null` on that branch is
 * wrong, and the next arm that wants it would get a check the compiler treats as always true.
 */
export function magnitudeApplies(
    handler: CodedMagnitude | null,
    left: unknown,
    right: unknown,
): CodedMagnitude | null {
    if (handler === null) return null;
    if (left === null || left === undefined || right === null || right === undefined) return null;
    return handler.owns(left) || handler.owns(right) ? handler : null;
}

const refuse = (reason: string): never => { throw new ValidationError([reason]); };

// An operand is named by its kind, never its unit: the unit is half of a value, which can be a
// `personal` field's, and a refusal's text reaches a rule's `detail` (`regulatory` §6).
const describe = (h: CodedMagnitude, v: unknown): string => (h.owns(v) ? 'coded' : typeof v);

/**
 * Apply an operator to operands of which at least one is coded. THROWS on a refusal — see the
 * header: no mode gets to decide what an unevaluable operation becomes, because when they decided
 * separately they decided differently and one of the answers was permission.
 */
export function applyMagnitude(
    handler: CodedMagnitude,
    op: BinaryOperator,
    left: unknown,
    right: unknown,
): unknown {
    const leftCoded = handler.owns(left);
    const rightCoded = handler.owns(right);
    const illegal = (): never => refuse(
        `illegal operation \`${describe(handler, left)} ${op} ${describe(handler, right)}\` — a coded `
        + 'value is a magnitude plus the unit saying what it is a magnitude of. Scale it by a number, '
        + 'or combine it with another of the same unit.',
    );

    if (leftCoded && rightCoded) {
        const [lm, rm] = [handler.magnitudeOf(left), handler.magnitudeOf(right)];
        const [lu, ru] = [handler.unitOf(left), handler.unitOf(right)];
        // Equality is answered for ANY pair, agreeing units or not: two coded values are equal when
        // both halves match. Handled ahead of the unit check because a refusal here reads as "not
        // equal is unknown", which is the fail-open the header describes.
        if (op === '==') return lm === rm && lu === ru;
        if (op === '!=') return !(lm === rm && lu === ru);
        if (lu !== ru) {
            return refuse(
                'cannot combine two coded values of different units — two coded values only compare or combine when '
                + 'their units agree, and this layer holds no conversion rate.',
            );
        }
        switch (op) {
        case '+': return handler.add(left, right);
        case '-': return handler.subtract(left, right);
        case '/': return rm === 0 ? refuse('Division by zero') : lm / rm;
        case '<': return lm < rm;
        case '<=': return lm <= rm;
        case '>': return lm > rm;
        case '>=': return lm >= rm;
        // A magnitude times a magnitude is an area; `%` has no meaning on a coded value; and a
        // magnitude is not a boolean.
        case '*': case '%': case 'and': case 'or': return illegal();
        }
    }

    // Exactly one side is coded. Only scaling is defined — every other shape compares a coded value
    // with a bare number, which has no answer and is refused at publish too.
    if (op === '*' && leftCoded && typeof right === 'number') return handler.scale(left, right);
    if (op === '*' && rightCoded && typeof left === 'number') return handler.scale(right, left);
    if (op === '/' && leftCoded && typeof right === 'number') {
        return right === 0 ? refuse('Division by zero') : handler.divide(left, right);
    }
    return illegal();
}
