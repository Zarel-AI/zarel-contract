// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

/**
 * THE DEEPEST A VALUE A CALLER HANDS IN MAY NEST, and where 32 comes from.
 *
 * A parser bounds nesting only where its own recursion gives out, so a caller can hand in a value
 * nothing downstream can walk: stored JSON is walked RECURSIVELY, and no walker bounds itself.
 * Measured on node 22 with an otherwise empty stack, each overflows at:
 *
 *   yaml `stringify`, which renders a contract as YAML                        632 levels
 *   a recursive zod schema (`z.lazy`) over nested property definitions        821 property levels
 *   a walk shaped like a template resolver over a flow step's input          3810 levels
 *   `JSON.stringify`                                                          4165 levels
 *
 * A caller already deep in a request has less stack than that. The other side is what contracts
 * declare: the deepest value a shipped contract holds under a JSON column is 5 levels, and the
 * deepest whole contract document is 9. So 32 is about six times the deepest column value and about
 * a twentieth of yaml's 632.
 */
export const MAX_JSON_DEPTH = 32;

/**
 * The children a walk descends into. A YAML document can hold a `Map` (`!!omap`, a mapping with
 * non-scalar keys) or a `Set` (`!!set`), whose members `Object.values` does not see: a `Map`'s keys
 * are children as much as its values are.
 */
function childrenOf(value: object): unknown[] {
    if (value instanceof Map) return [...value.keys(), ...value.values()];
    if (value instanceof Set) return [...value];
    return Object.values(value);
}

/**
 * Whether `value` nests more than `limit` levels: a scalar is 0, `{}` and `[]` are 1, `{"a": []}` is
 * 2. `limit` is a non-negative integer, or this throws `RangeError`.
 *
 * ITERATIVE, so it cannot overflow on the value it exists to refuse, and DEPTH-FIRST with one
 * iterator per open level, so it holds at most `limit` levels at once rather than a queue of every
 * node in the value. Each open level is still one copy of that level's children, so a 2 MB array of
 * 700 000 empty objects is copied once, beside the 700 000 its parser built. It stops descending at
 * the limit, so it walks no deeper than the answer needs. A RECURSIVE walk is safe only while it
 * stops at a small limit: one that recursed over the whole depth before comparing overflowed on a
 * 10 000-level body.
 *
 * A value can reach one object twice (a YAML alias, or any shared reference). One on the open path
 * means the value contains itself, which nests deeper than any limit. One walked before, and found
 * shallow enough with at least as many levels to spare as it has now, is not walked again: a chain
 * of aliases each naming the previous one twice reaches its first node by exponentially many paths,
 * and is walked once per node and level instead.
 */
export function nestsDeeperThan(value: unknown, limit: number): boolean {
    if (!Number.isInteger(limit) || limit < 0) {
        throw new RangeError(`nestsDeeperThan: limit must be a non-negative integer, got ${String(limit)}`);
    }
    if (value === null || typeof value !== 'object') return false;
    if (limit === 0) return true;
    const onPath = new Set<object>([value]);
    /** The most levels an object had to spare below it when it was last walked whole. */
    const spared = new Map<object, number>();
    const open: { readonly node: object; readonly children: Iterator<unknown> }[] = [
        { node: value, children: childrenOf(value)[Symbol.iterator]() },
    ];
    for (let top = open.at(-1); top !== undefined; top = open.at(-1)) {
        const step = top.children.next();
        if (step.done === true) {
            spared.set(top.node, Math.max(spared.get(top.node) ?? 0, limit - open.length));
            onPath.delete(top.node);
            open.pop();
            continue;
        }
        const child = step.value;
        if (child === null || typeof child !== 'object') continue;
        if (open.length === limit || onPath.has(child)) return true;
        const before = spared.get(child);
        if (before !== undefined && limit - open.length - 1 >= before) continue;
        onPath.add(child);
        open.push({ node: child, children: childrenOf(child)[Symbol.iterator]() });
    }
    return false;
}

/** How many keys `nameKeys` names, and how many characters of each: a key is the caller's text. */
const NAMED_AT_MOST = 5;
const NAME_CHARS = 64;

/**
 * The own enumerable keys of `record` whose value nests more than `limit` levels (an array's are its
 * indices), for a refusal that names where the depth is. A refusal of ten thousand deep keys must not
 * come back the size of what it refused, so `nameKeys` names at most `NAMED_AT_MOST` of them, each
 * cut to `NAME_CHARS`.
 */
export function keysNestedDeeperThan(record: object, limit: number): string[] {
    return Object.entries(record).filter(([, value]) => nestsDeeperThan(value, limit)).map(([key]) => key);
}

/** `` `a`, `b` and 2 more ``: keys a refusal names, at most `NAMED_AT_MOST` of them, each cut to `NAME_CHARS`. */
export function nameKeys(keys: readonly string[]): string {
    const named = keys.slice(0, NAMED_AT_MOST).map((k) => `\`${k.length > NAME_CHARS ? `${k.slice(0, NAME_CHARS)}…` : k}\``);
    const more = keys.length > NAMED_AT_MOST ? ` and ${keys.length - NAMED_AT_MOST} more` : '';
    return `${named.join(', ')}${more}`;
}

/** `` `a` nests `` or `` `a`, `b` and 2 more nest ``: the subject of a refusal over the keys `keysNestedDeeperThan` found. */
export function describeDeepKeys(keys: readonly string[]): string {
    return `${nameKeys(keys)} ${keys.length === 1 ? 'nests' : 'nest'}`;
}

/**
 * Why a parsed request BODY is refused for depth, or `null` when it is not (http-surface §4).
 *
 * Every property of the body is held to `MAX_JSON_DEPTH`, so the refusal can name where the depth
 * is; a scalar body, or none, has nothing under it to walk. Every binary that parses a JSON body asks
 * this directly after its parser and answers the message as the caller's 400 in its own envelope —
 * one bound, one walk and one message, whatever the envelope.
 */
export function deepBodyRefusal(body: unknown): string | null {
    if (body === null || typeof body !== 'object') return null;
    const deep = keysNestedDeeperThan(body, MAX_JSON_DEPTH);
    if (deep.length === 0) return null;
    return `${describeDeepKeys(deep)} deeper than ${MAX_JSON_DEPTH} levels, the most a request body accepts under one `
        + 'property. A stored value is walked recursively when it is written, rendered and run, and one this deep '
        + 'overflows the stack.';
}
