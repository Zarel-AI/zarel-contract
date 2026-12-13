// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Reading ONE value out of an HTTP query bag, refusing what the surface cannot honour.
 *
 * WHAT WENT WRONG, three times, in three binaries. A query filter is read as
 * `typeof v === 'string' ? v : undefined`, and `undefined` is the value an ABSENT filter has.
 * So a value the surface cannot honour does not narrow and does not refuse — it WIDENS:
 *
 *     GET /runtime/conversation/sessions?status=bogus   -> 200, every session in every status
 *     GET /runtime/conversation/sessions?status=a&status=b -> 200, the same
 *
 * The caller asked for one status and got all of them, with a success code. Fail-open filters
 * read as working, which is why the shape survived a review each time it was written. The rule
 * is stated in three route headers already and enforced by nothing:
 * **a filter the surface cannot honour is a refusal, never a silent widening.**
 *
 * TWO WAYS a value is unhonourable, and both were live:
 *
 *   1. IT IS NOT ONE STRING. Express hands an ARRAY for a repeated key (`?k=a&k=b`) and an
 *      OBJECT for a bracketed one (`?k[$ne]=x`), and every hand-rolled `typeof` coercion in the
 *      repository dropped both. A caller cannot narrow with either, and answering as if the key
 *      were absent returns a SUPERSET of what was asked.
 *   2. IT IS OUTSIDE THE PUBLISHED VOCABULARY. `?status=bogus` names no member of
 *      `enum: [active, expired, cleared]`, and the surface published that enum.
 *
 * WHY THE KERNEL. The two API planes share `http-runtime-core`, but `platform-gateway` is an app
 * and cannot import it (`http-runtime-core-bounded-consumers` in `.dependency-cruiser.cjs` — a
 * further consumer means amending the architecture decision behind that rule), and it carries
 * the same defect on `?type=` and `?slug=`. A second copy for the gateway is the duplication this
 * module removes. What is shared is MECHANICAL — no express type, no status code, no error body
 * — so it belongs where `hasKey` does. Each plane turns a refusal into its own wire shape; the kernel says only what
 * is wrong, which is why the message names no HTTP status.
 *
 * `''` READS AS ABSENT, deliberately and unchanged: `?status=` is how every form on the surface
 * spells "no filter", and all four hand-rolled readers this replaces already agreed on it.
 * Refusing it would be a second behaviour change wearing this one's clothes. It holds for a LIST
 * member too — `?roles=a&roles=` names one role, not two — because a rule that held for three
 * readers and not the fourth is the drift this module exists to stop.
 *
 * Held by `zarel/no-raw-query-bag-read`: a key read off an express query bag any other way is a
 * lint error, so the refusal cannot be reintroduced by hand.
 */
import { ownValue } from './has-key.js';
import { err, isErr, ok, type Result } from './result.js';

/** A query bag: keys somebody else chose, values express typed for us. */
export type QueryBag = Readonly<Record<string, unknown>>;

/**
 * Why one query value cannot be honoured. The plane chooses the status; this is the sentence.
 *
 * `kind` exists because the two refusals are not the same client error and some planes publish a
 * code per error: `?status=pending&status=approved` is an ARITY problem and `?status=bogus` is a
 * VOCABULARY one, and a client that retries with a different member on the first loops forever —
 * the value was never what was wrong. Without the discriminant a caller of `queryEnum` cannot tell
 * them apart, because the shape refusal comes back through it unchanged.
 */
export interface QueryRefusal {
    readonly kind: 'shape' | 'vocabulary';
    readonly key: string;
    readonly message: string;
}

/**
 * The single-value sentence. One vocabulary for one mistake across three binaries — a refusal
 * that differs per resource teaches a caller nothing (`routes/write-screens.ts`).
 */
function refuseShape(key: string): QueryRefusal {
    return {
        kind: 'shape',
        key,
        message: `\`${key}\` must be given at most once, as a single value — a repeated or `
            + 'structured query parameter narrows nothing, and answering as though it were absent '
            + 'would return a superset of what was asked.',
    };
}

/**
 * The value of `key`, or `undefined` when the caller gave none — refusing anything that is not
 * one string. Absent and `''` both mean "no filter".
 */
export function queryValue(bag: QueryBag, key: string): Result<string | undefined, QueryRefusal> {
    const raw = ownValue(bag, key);
    if (raw === undefined) return ok(undefined);
    if (typeof raw !== 'string') return err(refuseShape(key));
    return ok(raw.length > 0 ? raw : undefined);
}

/**
 * The value of `key` as a member of a closed vocabulary, or `undefined` when the caller gave
 * none — refusing anything that is not one string AND anything the vocabulary does not name.
 *
 * The vocabulary is REFUSED rather than cast: `?status=bogus` matches no row, so dropping it
 * answers the whole collection and casting it answers an empty page — and neither is what the
 * caller asked. A closed, enumerable vocabulary makes an unknown member a client error.
 */
export function queryEnum<T extends string>(
    bag: QueryBag,
    key: string,
    vocabulary: readonly T[],
): Result<T | undefined, QueryRefusal> {
    const read = queryValue(bag, key);
    if (isErr(read)) return read;
    const value = read.value;
    if (value === undefined) return ok(undefined);
    if (!(vocabulary as readonly string[]).includes(value)) {
        return err({
            kind: 'vocabulary',
            key,
            message: `\`${key}\` must be one of: ${vocabulary.join(', ')}.`,
        });
    }
    return ok(value as T);
}

/**
 * Each of several keys, refusing on the FIRST that is not one string.
 *
 * A list handler reads six or seven filters, and one refusal check for the set beats seven — the
 * shape this replaces built the whole filter object through per-key coercions, so each key was a
 * separate chance to drop one. Membership and format checks still happen per key afterwards, with
 * their own sentences; this settles only "is it one string".
 */
export function queryEach<K extends string>(
    bag: QueryBag,
    keys: readonly K[],
): Result<Record<K, string | undefined>, QueryRefusal> {
    const out = {} as Record<K, string | undefined>;
    for (const key of keys) {
        const read = queryValue(bag, key);
        if (isErr(read)) return read;
        out[key] = read.value;
    }
    return ok(out);
}

/**
 * EVERY value given for `key`, for a filter that legitimately takes more than one — the
 * `?roles=a&roles=b` shape, where express hands an array and `queryValue` would rightly refuse it.
 *
 * Absent is the empty list. A structured value (`?roles[$ne]=x`), or an array with a structured
 * member, is still a refusal: it names no set of values, so honouring it is impossible and
 * dropping it answers a superset.
 */
export function queryList(bag: QueryBag, key: string): Result<readonly string[], QueryRefusal> {
    const raw = ownValue(bag, key);
    if (raw === undefined) return ok([]);
    if (typeof raw === 'string') return ok(raw.length > 0 ? [raw] : []);
    if (!Array.isArray(raw) || !raw.every((v): v is string => typeof v === 'string')) {
        return err({
            kind: 'shape',
            key,
            message: `\`${key}\` must be given as one value or as repeated values — a structured `
                + 'query parameter names no set of values, and answering as though it were absent '
                + 'would return a superset of what was asked.',
        });
    }
    // `''` IS ABSENT HERE TOO. A member that is the empty string is not a value the caller named,
    // and passing it on narrows to rows whose column defaulted to `''` — the exact reading
    // `receipts-list.ts` warned about for `?trace_id=` before this reader existed.
    return ok(raw.filter((member) => member.length > 0));
}

/**
 * The NESTED bag given for `key` — the `?filters[field]=value` shape express parses into an
 * object — or `undefined` when the caller gave none.
 *
 * A scalar or a list where a nested bag was expected (`?filters=abc`) is refused rather than
 * skipped: the reader that skipped it dropped every filter the caller sent and answered the whole
 * collection with a 200.
 */
export function queryNested(bag: QueryBag, key: string): Result<QueryBag | undefined, QueryRefusal> {
    const raw = ownValue(bag, key);
    if (raw === undefined) return ok(undefined);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return err({
            kind: 'shape',
            key,
            message: `\`${key}\` must be given as \`${key}[name]=value\` — a bare value names no `
                + 'set of filters, and answering as though it were absent would return a superset '
                + 'of what was asked.',
        });
    }
    return ok(raw as QueryBag);
}
