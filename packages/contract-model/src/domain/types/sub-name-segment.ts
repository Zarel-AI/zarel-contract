// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The rule a name must satisfy to be embedded in a `contract."semantics/labels".sub_name`
 * segment, and the delimiters that stay reserved.
 *
 * Here, in the layer-0 package, because both sides of the encoding need it: the parser refuses
 * a name that breaks it (`SlugCharacterRule`, the sidecar's transition key), and the runtime's
 * encoder and decoder (`@zarel-ai/contract-runtime`'s `semantics-key`) are built on it. A copy
 * on each side is how the two drifted: the parser refused `__` inside a name but not a `_` at
 * its transition, so `status_` + `open` encoded as `status___open` and decoded as `status` + `_open`.
 */

/** Reserved in a name (a slug refuses it): it once joined a transition's sub_name, and a name holding it would read as two. */
export const TRANSITION_DELIMITER = '__';

/** Joins `<field>.<value>`, `<tool>.<input>` and a schema property path. */
export const DOT_DELIMITER = '.';

/**
 * True iff `name` can be a sub_name segment: non-empty, containing neither delimiter, and
 * neither starting nor ending with `_`. The ends matter as much as the inside: a segment
 * ending in `_` puts three underscores where two join it to the next, and `split` takes the
 * first two, so the join could not be told apart from one whose NEXT segment starts with `_`.
 * With `__` and a leading or trailing `_` both excluded, a split on `__` has exactly one reading.
 *
 * Every slug satisfies it: `SlugCharacterRule` refuses `__`, the leading `_` (its pattern starts
 * with a letter) and the trailing `_`, and its character class holds no `.`.
 */
export function isSafeSubNameSegment(name: string): boolean {
    return name !== ''
        && !name.includes(TRANSITION_DELIMITER)
        && !name.includes(DOT_DELIMITER)
        && !name.startsWith('_')
        && !name.endsWith('_');
}
