// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

/**
 * ONE rendering of a Zod refusal into a sentence its author reads: the `message` of an error
 * envelope, or a publication's refusal. It lives here and not in `http-runtime-core`, which
 * only the HTTP binaries may import, and it reads the issues' shape, so `core` needs no `zod`.
 *
 * WHY IT IS HERE AND NOT AT EACH SEAM. A change closed four runtime-plane write bodies with
 * `.strict()` schemas, and the first revision wrote the same `issues.map(…).join(', ')`
 * expression at three of them and a fourth spelling — a bare `error.message`, which is a JSON
 * blob of the whole issue array — at the last. Four renderings of one refusal on one plane is
 * how `contract-api` came to need `fromZod` in `declaration-write-shapes.ts`; this is that
 * function's home for the runtime plane.
 *
 * AND IT FIXES WHAT THE COPIES SHARED. A root-level issue — an unrecognized key, or a body that
 * is an array — has an EMPTY path, so `${path.join('.')}: ${message}` rendered
 * `": Unrecognized key: \"trace\""`, leading colon and all. A path is a prefix when there is one
 * and nothing when there is not.
 *
 * ONE THING THIS RENDERER DOES NOT DECIDE, and it is visible in every message it wrote: the
 * seams name the key INSIDE the sentence too (`'user_name is required'`), so a property-level
 * issue renders `user_name: user_name is required`. The prefix and the sentence are two authors,
 * and neither is wrong on its own. Left as it is rather than trimmed here, because trimming at
 * the renderer would leave a bare `is required` for any seam that relied on the sentence standing
 * alone, and the fix belongs at the seams — all of them at once, not one group's worth.
 */
export function zodRefusalMessage(issues: ReadonlyArray<{
    readonly path: ReadonlyArray<PropertyKey>;
    readonly message: string;
}>): string {
    return issues
        .map((i) => (i.path.length > 0 ? `${i.path.map(String).join('.')}: ${i.message}` : i.message))
        .join(', ');
}
