// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ A NAME DECLARED TWICE IS REFUSED, AND THE RULE IS WRITTEN ONCE ══════════════════════════
 *
 * A contract is a set of NAMED declarations, and every consumer keys them by that name: the
 * entity catalog, the role resolver, the flow registry, the MCP tool composer. Declaring one
 * name twice is not a contract with two things in it — it is a contract whose meaning depends on
 * which reader wins, and the readers do not agree. Some take the first, some the last, and
 * `mode=upsert` overwrites one with the other on the way to storage.
 *
 * ══ THE CENSUS THAT PUT THIS HERE, MEASURED 2026-09-08 ══════════════════════════════════════
 *
 * The rule already existed FOURTEEN times, each written by hand at its own declaration with its
 * own message, and was ABSENT from ten more collections of exactly the same shape. The absent ten
 * were not the obscure corners: `entities[].name`, `entities[].fields[].name`, `roles[].name` and
 * `flows[].name` are the four most load-bearing name spaces the language has.
 *
 * Measured BEHAVIOURALLY — a document per collection, through the shipped validator — and not by
 * reading the schemas, because reading them gave the wrong answer in both directions. Three of
 * the four arrays a `.refine(` regex called "guarded" carry a refinement about something else
 * (`default_phase`, a trigger's type), and the one real uniqueness rule near `fields` sits on the
 * PARENT object and is about `checks`. Two collections the same regex could not see at all —
 * `capabilities[]`, a discriminated union, and `events.rules[]` — turned out to hold the rule.
 *
 * ══ WHY THE FOURTEEN ARE LEFT ALONE ═════════════════════════════════════════════════════════
 *
 * Because they work, their messages are asserted by suites that name them, and rewriting a
 * correct refusal to change its wording is churn a reader cannot distinguish from a fix. What
 * removes the drift is not one spelling of the CHECK — it is one spelling of the QUESTION, and
 * `tests/fitness/every-name-keyed-collection-refuses-a-duplicate.test.ts` is where that lives: it
 * derives the collections from the schema itself and requires each one to refuse, however it
 * refuses. A fifteenth hand-written rule passes that gate; an eleventh gap does not.
 */

import { z } from 'zod';

/**
 * Refuse a collection that declares one `name` twice.
 *
 * Takes the ARRAY schema rather than the element, so every `.min()` / `.max()` a declaration
 * already carries is applied before this wraps it — chaining them AFTER a refinement is not
 * possible, and a helper that took the element would have had to re-offer each of them. The
 * return type is the one the CHECKER gives for what `superRefine` hands back — the spelling
 * a reader reaches for first, `z.ZodType<output<T>, input<T>>`, does not typecheck against it, and
 * the cast that would silence that is the one thing this file must not contain.
 *
 * `label` names the thing for the author (`entity`, `field`, `flow`); `scope` says where
 * uniqueness is required, because these are not all tenant-wide — a field name must be unique
 * within its entity and says so, rather than implying the tenant.
 */
export function uniqueNames<T extends { name: string }>(
    array: z.ZodArray<z.ZodType<T>>,
    label: string,
    scope: string,
): z.ZodArray<z.ZodType<T, unknown, z.core.$ZodTypeInternals<T, unknown>>> {
    return uniqueBy(array, 'name', label, scope);
}

/**
 * The same rule over a collection whose identity key is spelled something other than `name`.
 *
 * THERE IS EXACTLY ONE OTHER SPELLING IN THE LANGUAGE TODAY, and it was found by censusing the
 * schema for identity keys rather than by reading the issue: `channels[].templates[].id`, which
 * accepted a duplicate, and `mcp_servers[].namespace`, which already carries a hand-written rule.
 * Two collections, one gap. A key named `id` is a name in every way that matters here —
 * `import-channels.ts` maps it straight to `template_id` in the `channels/templates` aggregate,
 * so a repeat either violates that key or silently keeps whichever row wins, which is the
 * "which reader wins" failure this whole file exists to remove.
 */
export function uniqueBy<K extends string, T extends Record<K, string>>(
    array: z.ZodArray<z.ZodType<T>>,
    key: K,
    label: string,
    scope: string,
): z.ZodArray<z.ZodType<T, unknown, z.core.$ZodTypeInternals<T, unknown>>> {
    return array.superRefine((rows, ctx) => {
        // NO GUARD ON `rows`, AND THE FIRST VERSION HAD ONE WITH A FALSE REASON ATTACHED.
        // It read `if (!Array.isArray(rows)) return;` and a paragraph claiming a caller could hand
        // this an optional array whose default had not been applied. Measured on the pinned zod:
        // `{ fields: 'nope' }` reports only `expected array` and this callback NEVER RUNS — zod
        // skips an array-level check when the array itself, or any element, fails to parse. So
        // `rows` is always a parsed array and every element's key is always a string. A guard for
        // an unreachable state is what this codebase forbids; a COMMENT asserting a mechanism that
        // does not exist is worse, because the next reader believes it.
        //
        // The same measurement has a consequence worth stating rather than hiding: a duplicate is
        // NOT reported alongside an unrelated element error in the same collection. Give one field
        // a bad `type` and a duplicated `name`, and only the type comes back; fix it, republish,
        // and only then does the duplicate. That is zod's short-circuit, not a choice made here,
        // and `unique-names.test.ts` pins it so it is a known property rather than a surprise.
        const firstIndex = new Map<string, number>();
        rows.forEach((row, index) => {
            const value = row[key];
            const first = firstIndex.get(value);
            if (first === undefined) { firstIndex.set(value, index); return; }
            ctx.addIssue({
                code: 'custom',
                // THE PATH NAMES THE SECOND OCCURRENCE, not the array, so an editor that maps a
                // Zod path to a source range highlights the declaration the author should delete.
                // The message names the FIRST, which is the one they should keep.
                path: [index, key],
                message: `Duplicate ${label} ${key} '${value}' (also at index ${first}). `
                    + `${label.charAt(0).toUpperCase()}${label.slice(1)} ${key}s must be unique ${scope}.`,
            });
        });
    });
}
