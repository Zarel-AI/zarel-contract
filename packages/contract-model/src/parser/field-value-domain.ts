// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What values a record can hold in a field — the authoring-time half: `initialStateOf`, the state a
 * state-machine-governed field is BORN at.
 *
 * ## Why `initialStateOf` is here and not in `record-service`
 *
 * It was `stateMachineInitialState` in `record-service/src/state-machine/application/tool-shared.ts`,
 * whose own comment calls it *"the SINGLE source of truth for 'the state a state-machine-governed
 * field starts in'"*. That claim was true with two consumers inside one package; an authoring-time
 * validator is a third, in a package `record-service` depends on and cannot be depended on by. So
 * the derivation moves DOWN to L0 and `stateMachineInitialState` becomes its adapter, rather than
 * the validator growing a copy and quietly falsifying a claim written in the source.
 *
 * It takes the VALUE rather than a field, deliberately. The two callers name it differently — the
 * authoring declaration says `default`, the persisted row says `default_value` — so a structural
 * parameter would have to accept both spellings and would silently answer for a field that carries
 * neither.
 */

/**
 * The state a state-machine-governed field is born at: its declared `default`, as the machine
 * compares states — its string form, the way `from` and `to` are compared, so `false` and `'false'`
 * are the one state.
 *
 * THE SINGLE SOURCE OF TRUTH for that rule. Consumed by the state-machine engine's
 * `config.initial`, by the create floor's born-at-initial rule, by the catalog's `governed.initial`,
 * and by the publish checks that the initial state leaves by some transition and that a phase's entry
 * condition names a state some record can reach. It has no fallback, because it needs none: publish
 * refuses a governed field without a `default` (`validateTransitionStructure`), over the document and
 * again over the contract as stored, so no governed field reaches the store without one.
 */
export function initialStateOf(defaultValue: unknown): string {
    return String(defaultValue);
}
