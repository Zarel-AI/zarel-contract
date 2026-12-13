// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A KEY TABLE: a value whose key set is the compiler's copy of a type's key set.
 *
 * `Record<keyof T, true>` is total over `T` in both directions — a key `T` has and the table does
 * not fails to build, and a key the table has and `T` does not fails to build. That is the whole
 * idea, and it is why this is a type rather than a hand-written `as const` array: an allowlist
 * written by hand is a SECOND statement of the key set, and a second statement is a statement that
 * can be wrong. `description` survived on four write paths after its column was dropped precisely
 * because the list saying it was acceptable was written by hand.
 *
 * IT LIVES IN THE KERNEL because the layer that DECLARES a table is not the layer that READS it. A
 * table is a fact about the type it describes, so it is declared beside that type — a repository's
 * `*CreateInput` / `*UpdatePatch` in `data-access` — while the screens and projections that read
 * it are in `contract-api`. Exporting the type from `data-access` would make a persistence adapter
 * the owner of an HTTP projection's primitive, and leaving it in `contract-api` made it a type the
 * declaring layer cannot import: which is how fourteen collections came to carry their tables in
 * two forms, six imported out of a routes module and eight written inline at the wiring site.
 * The runtime reader — `keysOf` and `project` — has one reader and stays with it.
 */

/**
 * `keyof` over a UNION gives the keys COMMON to every member, which is the wrong answer for a
 * tagged write intent: `EventRuleWriteIntent` is `{mode:'replace', rule}` | `{mode:'merge', patch}`
 * and `keyof` of it is `'mode'`. A table total over that would project `rule` and `patch` away —
 * the projection would silently empty every event-rule write. Distributing gives the union of the
 * members' keys, which is what "every key this port can receive" means.
 */
export type KeysOfUnion<T> = T extends unknown ? keyof T : never;

/**
 * A table total over `T`'s keys — or, when `T`'s key set is not one a table can be total over, a
 * type nothing inhabits.
 *
 * ══ WHY THIS TESTS ONE PROPERTY AND NOT A LIST OF SHAPES ══
 *
 * It was a list, and review found a hole in it three times: revision one guarded only the OPEN key
 * set; revision two added the EMPTY one and still admitted `Record<number, string>` and
 * `{ [k: symbol]: string }`; revision three named those and still admitted a TEMPLATE-LITERAL index
 * signature — for `{ a: string; [k: `x_${string}`]: unknown }`, `KeysOfUnion<T>` is
 * ``'a' | `x_${string}` ``, which IS assignable to `string` and which `string` is NOT assignable to,
 * so it passed both arms and `{ a: true }` satisfied the table. `keysOf` then returned `['a']` —
 * non-empty, every value `true` — so the runtime backstop passed too, and every `x_*` column would
 * have been projected away.
 *
 * Three revisions is enough. A guard that enumerates bad shapes is as complete as the last person's
 * imagination, and each of those revisions said it was complete.
 *
 * So the test is the PROPERTY the projection actually needs: **every member of the key set must be
 * one that `Record` makes REQUIRED.** `{} extends Record<K, true>` is true exactly when `K`
 * contributes no required member — which is what `string`, `number`, `symbol`, a template-literal
 * pattern and `never` all have in common, and what a string literal does not. Distributing it over
 * the union tests each member alone, so a key set that is PART literal and part pattern is refused
 * rather than silently narrowed to its literal half.
 *
 * WHAT THE REFUSAL IS FOR. `keysOf` reads the table with `Object.keys` and `project` keeps only the
 * keys the table names, so a member that is not required is a member the table need not name and
 * the projection will therefore drop: a write answering 200/201 having reached its repository
 * without that column. That is worse than having no guarantee, so the shapes that permit it are
 * made unwritable — the tuples below are not assignable from any object literal, and they carry the
 * offending members so the compiler prints which ones.
 *
 * A MIXED key set (`{ a: string; 1: number }`) is refused rather than narrowed, deliberately.
 * `Object.keys` renders a numeric key as a string, so keeping the string half would produce a table
 * the compiler called total and the runtime did not.
 *
 * `[…] extends […]` IN TUPLES THROUGHOUT: a bare conditional distributes over a union `T`, so
 * `KeyTable<A | B>` would become `KeyTable<A> | KeyTable<B>` — a table naming only `A`'s keys would
 * satisfy it, and the projection would then strip every key that is `B`'s alone. Measured on
 * `EventRuleWriteIntent`: the union collapsed to `Record<'mode', true>` and a `merge` write would
 * have lost its `patch`. `LooseKeys` below is deliberately distributive for the opposite reason.
 */
/**
 * The type that requires NOTHING, which is the whole instrument below.
 *
 * `RequiresNothing extends Record<K, true>` holds exactly when `K` contributes no REQUIRED member —
 * true for `string`, `number`, `symbol`, a template-literal pattern and `never`, false for a string
 * literal. `no-empty-object-type` objects that `{}` admits `0` and `""`, which is correct and is
 * precisely the property being used: it is the weakest object type, so assignability to it is the
 * test for "this mapped type demands nothing". It appears only in a type-level position and never
 * types a value.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the weakest object type IS the test; see above
type RequiresNothing = {};

type LooseKeys<T> = KeysOfUnion<T> extends infer K
    ? (K extends PropertyKey ? (RequiresNothing extends Record<K, true> ? K : never) : never)
    : never;

export type KeyTable<T> =
    [KeysOfUnion<T>] extends [never]
        ? ['a key table needs a NON-EMPTY key set; this type declares no keys', T]
        : [LooseKeys<T>] extends [never]
            ? Readonly<Record<KeysOfUnion<T>, true>>
            : ['a key table needs a key set of STRING LITERALS; these keys are not required members', LooseKeys<T>];
