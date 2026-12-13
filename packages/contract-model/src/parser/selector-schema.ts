// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ============================================================================
// ONE SELECTOR: a set is chosen by a named kind
// ============================================================================
//
// A key that chooses a set (the fields a grant keeps, the checks it decides, the locales it writes, the roots a request
// replaces, the transitions of one field) never reads "the word `all` or a list": that is a key of two types, and the kind
// of a block is never decided by which keys appear. A selector is a block whose `kind` names what it selects:
//
//   { kind: all }
//   { kind: only, only: [ ... ] }      # at least one
//   { kind: none }
//
// Each kind is `.strict()` and carries only its own payload key, so `{ kind: all, only: [...] }` is refused naming `only`.
// `none` exists where "none" means something (an `approve` that decides checks but no transition, and the reverse): a place
// that cannot mean it refuses it through `selectorOf(item, { none: false })`.
// LEAF module: zod only.

import { z } from 'zod';

/** A chosen set, read once: everything, nothing, or exactly the listed items. */
export type Selector<T> =
    | Readonly<{ kind: 'all' }>
    | Readonly<{ kind: 'only'; only: ReadonlyArray<T> }>
    | Readonly<{ kind: 'none' }>;

/**
 * The selector that names everything. A FRESH block each time, never one shared: `yaml.stringify` writes a repeated object as an
 * anchor and an alias (`&a1` / `*a1`), which the parser refuses and the byte-stable export would emit.
 */
export const selectAll = (): Selector<never> => ({ kind: 'all' });
/** The selector that names nothing (a fresh block, as {@link selectAll}). */
export const selectNone = (): Selector<never> => ({ kind: 'none' });
/** The selector that names exactly `items`. */
export const only = <T>(items: ReadonlyArray<T>): Selector<T> => ({ kind: 'only', only: items });

/**
 * The selector schema over `item`. `emptyMessage` words why `only` cannot be empty (an empty list would read as "everything" or
 * "nothing" while naming neither: the kind says which). `none: false` refuses the `none` kind where it would grant nothing.
 */
export function selectorOf<T extends z.ZodType>(
    item: T,
    options: { readonly emptyMessage: string; readonly none: boolean },
): z.ZodType<Selector<z.infer<T>>> {
    const all = z.object({ kind: z.literal('all') }).strict();
    const chosen = z.object({ kind: z.literal('only'), only: z.array(item).min(1, options.emptyMessage) }).strict();
    const none = z.object({ kind: z.literal('none') }).strict();
    return options.none ? z.discriminatedUnion('kind', [all, chosen, none]) : z.discriminatedUnion('kind', [all, chosen]);
}
