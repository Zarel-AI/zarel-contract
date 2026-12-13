// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Does this object OWN this key — the only honest way to ask it of a bag.
 *
 * `key in bag` is the spelling that reads right and answers a different question: `in` walks the
 * PROTOTYPE CHAIN, so `'constructor' in bag` is `true` for a bag that owns no such key. Where the
 * keys are a set somebody else chose — a request body, an MCP tool argument, a tenant's YAML, an
 * event payload — that is the wrong question, and it is wrong in the direction that ships: a
 * column named after an `Object.prototype` member reads as PRESENT on every request, so a
 * required-key screen stops refusing it as missing, an empty-body screen calls a body naming
 * nothing a body naming a mutable column (`200` over a write that did not happen), and a
 * per-property judge hands `Object.prototype.valueOf` to a schema.
 *
 * IT LIVES IN THE KERNEL because the question is asked at every boundary, not only at the HTTP
 * one. It was written in `contract-api`'s `key-table.ts`, where it came to have 20 call sites — 17
 * converted from `in` across three review rounds, `isCreateError` in a fourth, and two
 * written as `hasKey` from the start. (Those are three different sets, and the three numbers that
 * appear in that review trail all count one of them.) A later census found thirty-four
 * index-signature sites across twelve packages — the LLM's composite-write arguments in
 * `record-service`, the event payload in the matching engine, the retired-key walk in the contract
 * parser, the subscription patch in `runtime-api`. A helper in a Layer-3 binary is a helper those
 * cannot import.
 *
 * IT NARROWS, and that is what makes it a drop-in rather than a trade. `in` is also the operator
 * that narrows a type, which is why a bare `boolean` helper was recorded as unable to replace
 * it. Measured against `in` under `noUncheckedIndexedAccess`:
 *
 *     declare const bag: Record<string, string>;
 *     if ('id' in bag)        takesString(bag.id);   // ok
 *     if (hasKey(bag, 'id'))  takesString(bag.id);   // ok — same narrowing
 *     takesString(bag.id);                           // error: string | undefined
 *
 * `Record<K, unknown>` — the shape `Object.hasOwn` is typed with in lib.es2022 — does NOT: it
 * widens the value to `unknown`. The mapped conditional keeps `T`'s own value type where `T`
 * declares one and falls back to `unknown` where it does not.
 *
 * THE TWO GUARDS IN THE RETURN TYPE ARE THE WHOLE DIFFICULTY, and the first draft had neither.
 * A predicate is only a drop-in if it narrows no MORE than `in` does, and a mapped type over an
 * unconstrained `K` narrows more in two ways that both compile:
 *
 *   · A WIDE key (`K` inferred as `string`) makes `{ [P in K]: … }` an index signature, which
 *     grafts one onto `T` and switches off typo detection for the rest of the block —
 *     `if (hasKey(row, k)) row.typoed` compiled clean where `if (k in row) row.typoed` is an
 *     error. `string extends K` catches exactly that, and `unknown` intersects away to `T`.
 *   · A UNION key asserts EVERY member is present rather than the one that was tested:
 *     `for (const key of ['resolved_by', 'resolved_at'] as const) if (hasKey(input, key))` made
 *     `input` carry both. The conditional distributes over `K`, so the guard yields a UNION of
 *     single-key shapes — which is what `in` gives. Live at `redact-confirmation-token.ts`; found
 *     by review, not by the compiler, because narrowing too much is never an error at the site.
 *     The `state-machine.ts` site this used to name as well is gone. It named
 *     `refuseUnsettableKeys`, a helper that was WITHDRAWN before it shipped; the screen those two
 *     loops became is `serverOwnedKeyRefusal` (`http-runtime-core`), which calls this
 *     function with a table typed `ReadonlyArray<readonly [key: string, reason: string]>` — a wide
 *     `string` key, so it takes the `string extends K` branch above and never distributes.
 *
 * `Object.hasOwn` is also not available: eleven packages here target ES2020, including both API
 * planes.
 */
export function hasKey<T extends object, K extends PropertyKey>(
    body: T,
    key: K,
): body is T & (
    string extends K ? unknown
        : number extends K ? unknown
            : symbol extends K ? unknown
                : K extends PropertyKey ? { [P in K]: P extends keyof T ? T[P] : unknown } : never
) {
    return Object.prototype.hasOwnProperty.call(body, key);
}

/**
 * What `bag` ITSELF holds for `key`, or `undefined` when it holds nothing — `bag[key]` with the
 * prototype chain cut off.
 *
 * The read {@link hasKey} guards, written once. Where the key is a name somebody else chose — a
 * field an expression names, a `{{record.<field>}}` template, a query parameter — `bag[key]`
 * answers `Object` for `constructor` and `Object.prototype` for `__proto__` on a bag that owns
 * neither, so an absent field reads as present. The bag express builds for a query string
 * has `Object.prototype` on its chain, so `?toString=` ABSENT answered with a function and its
 * reader refused it as a structured value — a 400 for a filter the caller never sent. The four
 * query readers read through this one function: hand-copied prologues are how `queryList`'s
 * reading of `''` drifted away from its siblings'.
 */
export function ownValue<V>(bag: Readonly<Record<string, V>>, key: string): V | undefined;
export function ownValue(bag: object, key: PropertyKey): unknown;
export function ownValue(bag: object, key: PropertyKey): unknown {
    return hasKey(bag, key) ? (bag as Record<PropertyKey, unknown>)[key] : undefined;
}

/**
 * Is this value a plain JSON object — not `null`, not an array?
 *
 * IT LIVES HERE FOR THE REASON {@link hasKey} DOES: the question is asked at every boundary, not
 * only at the HTTP one, and it was answered by two byte-identical private copies — one per API
 * plane's `helpers/request-shapes.ts`. A third was about to be written inside
 * `http-runtime-core`'s server-owned-key screen, in a change whose whole argument is that
 * one predicate should have one home. Both planes now re-export this, so their 19 importers are
 * untouched and a change of mind about what counts as a body — null-prototype objects, class
 * instances — is made once.
 *
 * IT IS ALSO `hasKey`'s PRECONDITION. `hasKey` takes `T extends object`, so a caller holding an
 * `unknown` body narrows with this first; the two are used together at every seam that screens a
 * key by name.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
