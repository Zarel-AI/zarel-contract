// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Every cross-root declared reference that fails to
 * resolve reports the REFERENCING path, not just the section that was edited.
 *
 * ## Why this is a requirement and not a nicety
 *
 * Dissolving `runtime:` makes each root separately authorizable, and that cuts
 * both ways. The headline benefit is that a role can be granted "edit the
 * treatment" without "edit the model catalog". The cost, which must be read with
 * it, is that the AUTHORIZATION partition can now cut across a REFERENTIAL
 * dependency: a role holding `update` on `treatment` but not on `channels` can
 * delete a profile that a channel references. Publish then fails on a dangling
 * reference located in a section that role can neither edit nor read.
 *
 * Under the old single `runtime` grant both sides always moved together, so an
 * error naming only the edited section was survivable. It is not any more — an
 * error saying "treatment is invalid" is unactionable when the thing that broke
 * is `channels[2].profile`. So the error must name the referencing path.
 *
 * ## Why a carrier rather than edited message strings
 *
 * Validation is centralized in one orchestrator (`validateContract`) but
 * DISPERSED across ~39 throw sites in five parser files, each with its own
 * message shape. Editing the messages would satisfy today's requirement and
 * leave nothing preventing the next reference class from being added with a
 * message that names only its target. One carrier, constructed once and rendered
 * once, makes "names the referencing path" a property of the TYPE rather than a
 * property of ~39 strings that happen to agree today.
 *
 * The narrow alternative — cover `channels[].profile` only, plus a shrink-only
 * ledger pinning the rest — was measured as cheaper and explicitly rejected.
 */

import { ValidationError } from '@zarel-ai/core';

/**
 * The declared absence of human coordinates: the referencing path IS already the
 * coordinate, because it carries no index, or its
 * index is the only identity the authored entry has (`quotas[1]` — a quota is
 * nothing but the role it caps, and the role is already in the message).
 *
 * It exists so "this site has no name to carry" is a DECISION written in the
 * source rather than an omission indistinguishable from forgetting. A symbol and
 * not `undefined`/`''` for exactly that reason: `undefined` is what you get by
 * accident, and this value cannot be produced by accident.
 */
export const PATH_IS_THE_COORDINATE: unique symbol = Symbol('PATH_IS_THE_COORDINATE');

/**
 * Human coordinates for a referencing path — `entity 'invoices', field 'status'` —
 * or the explicit statement that the path already is them.
 */
export type HumanCoordinate = string | typeof PATH_IS_THE_COORDINATE;

/** One unresolved reference from one root into another. */
export interface CrossRootReference {
    /**
     * The authored path that CARRIES the reference — `channels[2].profile`,
     * `quotas[1].role`. This is the
     * field this carrier exists for: it is what the author must actually go and fix.
     */
    readonly referencingPath: string;
    /** The root the reference points into — `treatment.profiles`, `roles`, `schemas`. */
    readonly targetRoot: string;
    /** The name that did not resolve. */
    readonly targetName: string;
    /** What does exist in the target root, for an actionable tail. */
    readonly available: Iterable<string>;
    /**
     * Human coordinates for the same location — `entity 'invoices', field 'status'`.
     *
     * The referencing path is INDEX-addressed so it is machine-checkable and matches
     * the inventory notation (`channels[].profile`), but indices are positions in the
     * PARSED contract and nothing in an editor displays them. For a contract with 40
     * entities `entities[17].fields[3]` is not something an author can act on, so any
     * site that knows the names carries them here rather than dropping them.
     *
     * REQUIRED, and deliberately so. As an optional field six of nine call sites that
     * had a name in hand dropped it, which is not a working contract — an affordance
     * a caller can forget is an affordance most callers eventually forget. A site with
     * genuinely nothing to add says so with {@link PATH_IS_THE_COORDINATE}.
     */
    readonly context: HumanCoordinate;
}

/**
 * Render one unresolved reference. The referencing path leads, by construction,
 * and its human coordinates are bound to it — BEFORE the failure, not after the
 * tail.
 *
 * The order is load-bearing. `Available in <root>: …` is an unbounded
 * comma-joined list, so anything appended after it is read as one more entry:
 * `… Available in entities: orders (entity 'invoices', field 'status')` scans as
 * an entity named `orders (entity 'invoices'…)`, and the empty case rendered
 * `Available in entities: (none) (entity 'invoices', field 'status')` — two
 * adjacent parentheticals that contradict each other. The one actionable phrase
 * was the one the list swallowed. Nothing may follow the tail.
 */
export function renderCrossRootReference(reference: CrossRootReference): string {
    const available = [...reference.available];
    const coordinates = typeof reference.context === 'string' ? ` (${reference.context})` : '';
    return `${reference.referencingPath}${coordinates}: '${reference.targetName}' does not resolve in `
        + `'${reference.targetRoot}'. Available in ${reference.targetRoot}: `
        + `${available.length > 0 ? available.join(', ') : '(none)'}`;
}

/**
 * Collects unresolved references across validators so a publish reports ALL of
 * them at once. Under fine-grained grants an author may need several separate
 * edits — possibly by several people — so failing on the first one turns a single
 * fix-up into a sequence of round trips.
 */
export class CrossRootReferenceCollector {
    private readonly unresolved: CrossRootReference[] = [];

    /** Record a reference that did not resolve. */
    add(reference: CrossRootReference): void {
        this.unresolved.push(reference);
    }

    /**
     * Record a reference iff `targetName` is absent from `declared`.
     * The membership test lives here so no call site can check one way and report
     * another.
     *
     * `context` is REQUIRED and carries no default: an omission is a compile error,
     * not a silently degraded message. A site with genuinely nothing to add passes
     * {@link PATH_IS_THE_COORDINATE}, so the two cases are distinguishable in the
     * source. Do not reintroduce a default — as an optional parameter this was
     * dropped by six of nine sites that had a name in hand.
     */
    require(
        referencingPath: string,
        targetName: string,
        targetRoot: string,
        declared: ReadonlySet<string>,
        context: HumanCoordinate,
    ): void {
        if (declared.has(targetName)) return;
        this.add({ referencingPath, targetName, targetRoot, available: declared, context });
    }

    get messages(): ReadonlyArray<string> {
        return this.unresolved.map(renderCrossRootReference);
    }

    get isEmpty(): boolean {
        return this.unresolved.length === 0;
    }

    /** Throw a single ValidationError carrying every unresolved reference. */
    throwIfAny(): void {
        if (this.unresolved.length > 0) throw new ValidationError([...this.messages]);
    }
}

/**
 * THE ORDERING RULE — stated once here, applied by every validator that raises
 * both kinds of defect, gated by `tests/fitness/reference-carrier-contract.test.ts`.
 *
 * ## The two kinds
 *
 *  - STRUCTURAL — the authored unit is MALFORMED. A transition `from` that is not
 *    a declared option; a field with transitions and no default; a rule whose
 *    condition reads `event.<field>`, which fails closed at runtime. The unit
 *    cannot be interpreted at all. CLOSED-SET rejections join this class: a
 *    config grant naming the pseudo-role `public` names something that exists and
 *    is disallowed here, so it is not a failed resolution either and its fix is
 *    not "create the missing thing".
 *  - REFERENTIAL — the unit is well-formed and names something that does not
 *    exist. It is interpretable; it is just wrong.
 *
 * ## The rule
 *
 * ONE failure carries BOTH, structural entries first. Never one INSTEAD of the
 * other.
 *
 * Structural leads because a malformed unit cannot be usefully reference-checked,
 * and reporting the reference first actively misleads: this file's siblings
 * already document two instances of it (a `flow:` on a non-flow event, where
 * resolving the name first masks that the selector is invalid there; a rule
 * carrying both scope mechanisms, where resolving the name first sends the author
 * to CREATE a flow the next check forces them to delete). Where a structural
 * defect makes a reference SPURIOUS in that way, the validator declines to
 * collect the reference at all — that is a per-unit decision, not an ordering.
 *
 * Both are carried because the alternative loses one of them to an accident of
 * position. Reporting only the structural defect discards every reference the
 * walk had already collected — under fine-grained per-root grants those may
 * belong to other sections and other people — and reporting only the references
 * defers the structural defect to the next publish. Either way the author pays a
 * round trip the collector exists to remove.
 *
 * ## Consequence for validators
 *
 * The reference walk must be COMPLETE before the structural walk starts. If the
 * two share one loop, a structural throw on entity 1 silently truncates entity
 * 5's references and the report becomes position-dependent — the exact defect
 * this rule replaces.
 *
 * @param unresolved a collector already filled by a complete reference walk
 * @param structural the first-fail structural walk
 */
export function reportStructuralThenUnresolved(
    unresolved: CrossRootReferenceCollector,
    structural: () => void,
): void {
    try {
        structural();
    } catch (error) {
        if (error instanceof ValidationError && !unresolved.isEmpty) {
            throw new ValidationError([...error.errors, ...unresolved.messages]);
        }
        throw error;
    }
    unresolved.throwIfAny();
}
