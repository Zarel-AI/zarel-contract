// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A contract key retired AFTER contracts declaring it reached production is rejected with a message
 * that names its SUCCESSOR — for the authors who wrote it, working from stale templates, copied
 * examples or older documentation, who deserve a pointer instead of "unknown key".
 *
 * ## Why this is a raw-document pass and not a schema marker
 *
 * A `z.undefined({ error: '…' })` marker would publish an accept-anything JSON Schema for the key,
 * stating the opposite of the parser. Running over the raw tree gives directed messages with NO
 * footprint in the published schema at all.
 *
 * ## Mostly empty until something retires after production
 *
 * `RETIRED_KEYS` holds the four retired guard keys (`effect`, `confirm_roles`, `timeout_seconds`,
 * `remind_every_seconds`), `approval.roles`, `confirmation.roles`, a transition's `allowed_roles`, `from` and `to`, a grant's `edges:` and a check's `{ transition }` trigger an action's `effects.triggers` and an action's `enforcement`; the other tables below are empty: nothing else a production contract declared has been retired yet. A key the
 * schema no longer has is otherwise just unknown, and every level of the contract refuses an unknown
 * key — the root included (`SystemContractSchema` is `.strict()`), so a retired name is refused, never
 * silently dropped. An entry is added here, with its guidance, when a key that production contracts
 * carry is retired, and its test names it.
 */

import { hasKey, ownValue } from '@zarel-ai/core';

import { RETIRED_GUARD_KEYS } from './approval-schemas.js';

/** A retired key, addressed by path. `[]` matches any array index. */
export interface RetiredKey {
    /** Path to the retired key, from the document root. */
    readonly path: ReadonlyArray<string>;
    /** What replaced it, in the author's terms. */
    readonly guidance: string;
}

const ARRAY = '[]';

/** The carriers of a guard, from the document root: an edge, an entity check, an external tool's check. */
const TRANSITION_SITE: ReadonlyArray<string> = ['entities', ARRAY, 'fields', ARRAY, 'transitions', ARRAY];
const GUARD_SITES: ReadonlyArray<ReadonlyArray<string>> = [
    TRANSITION_SITE,
    ['entities', ARRAY, 'checks', ARRAY],
    ['mcp_servers', ARRAY, 'allowed_tools', ARRAY, 'checks', ARRAY],
];

/**
 * Every key a contract once declared and no longer may, with the guidance that names its successor.
 *
 * Holds only the retired guard keys, by the maintainer's ruling that a refused old key is named. Otherwise EMPTY, and on purpose: an entry belongs here only once something a PRODUCTION contract declared is
 * retired, because only then does an author exist who wrote it and needs to be told where it went.
 * Until then a key the schema no longer has is simply unknown, and the root schema refuses an
 * unknown key (`.strict()`), so a retired name is never silently dropped. Everything retired so far
 * was retired in the lab, before any contract reached production (maintainer, 2026-10-13).
 */
const GO_AHEAD_GUIDANCE = 'The go-ahead has one home, a check, in two keys: `approved_by: nobody | actor | others` (default `nobody`: refused) and, with `others`, '
    + '`approvers: <n ≥ 1>`, `approval_timeout_seconds`, `approval_reminder_seconds`. `confirmation: true` is `approved_by: actor`; '
    + '`confirmation: { except: [role] }` is `approved_by: actor` with `expression: not actor.has_role(\'role\')`; '
    + '`approval: { quorum: n }` is `approved_by: others` with `approvers: n`; who signs is an `approve` grant with `checks: [<check>]`.';

const TRANSITION_GO_AHEAD_GUIDANCE = 'A transition carries no rule: no `approval`, no `confirmation`. What happens before an edge is taken is a check, '
    + '`checks: [{ name: …, on: [{ kind: transition, transition: <field>.<from>-><to> }], approved_by: actor | others, message: … }]`; who may take the edge is an `update` grant '
    + 'with `transitions:` — an actor without it is refused, there is no implicit request.';

const ALLOWED_ROLES_GUIDANCE = 'Who takes a transition is an `update` grant on `records/<entity>` with `transitions:` (`- update: { transitions: [<field>.<from>-><to>] }`); '
    + 'with no `transitions:` the grant opens every transition, so scope it with `fields:` or `transitions:`.';

const TRANSITION_NAME_GUIDANCE = 'A transition is named `<from>-><to>`: `- name: open->paid`, and a grant, a check, a label and a state-machine rule reach it as '
    + '`<field>.<from>-><to>`; the states are read off the name, never declared as `from` and `to`.';

const GRANT_EDGES_GUIDANCE = 'A grant names the transitions it opens inside the field they move: `{ field: <field>, transitions: { kind: only, only: [{ transition: <from>-><to> }] } }`, never `edges:`.';

const CHECK_EDGE_GUIDANCE = 'A check fires on a transition as `{ kind: transition, transition: <field>.<from>-><to> }`, never `{ edge: … }`.';

const EFFECTS_TRIGGERS_GUIDANCE = 'An action\'s `effects` has only `writes`: `triggers` emitted nothing. What happens when an action runs is an `events.rules` entry (`on: record.updated`, a webhook `emit`).';

const ACTION_ENFORCEMENT_GUIDANCE = 'An action\'s own `preconditions` always bind: there is no `advisory` posture to declare. Delete the key; to let a rule not block, do not declare it.';

const PROCESS_MODEL_GUIDANCE = 'The process model is deleted: a record\'s state is the transitions\' and the checks\', and what an action may do is its grants\' and its preconditions\'. '
    + 'There is no tenant-wide phase to declare, scope an action to, or grant on.';

const PHASES_GUIDANCE = 'A `phases` gate is deleted with the process model: what gates a write is the record\'s own transition (`<field>.<from>-><to>`) and its checks.';

const TRANSITION_ACTIONS_GUIDANCE = 'A transition names the action that takes it with `as: <action>` (one name), and `writes: [<field>, …]` lists the other fields it may change; an `actions:` list on a transition, and an `update` action that only moves state, are deleted.';

const TRANSITION_RULES_GUIDANCE = 'A transition carries no `rules`: a condition on taking it is a check, `checks: [{ name: …, on: [{ kind: transition, transition: <field>.<from>-><to> }], expression: …, message: … }]`, judged by the same floor as every check.';

const QUOTA_HARD_GUIDANCE = 'A quota entry says how it is enforced in words: `enforcement: soft | hard` (default `soft`); `hard: true` is `enforcement: hard`, and a soft entry writes nothing or `enforcement: soft`. '
    + 'An entry that declares no cap writes `caps: []`, unlimited.';

const RETIRED_KEYS: ReadonlyArray<RetiredKey> = [
    // A quota entry's `hard: true` is `enforcement: hard`.
    { path: ['quotas', ARRAY, 'hard'], guidance: QUOTA_HARD_GUIDANCE },
    // A guard declares human-in-the-loop in two blocks, `confirmation:` and `approval:`. The four
    // keys below sat on the top level of a transition, an entity check and an external tool's check.
    ...GUARD_SITES.flatMap((site) => Object.entries(RETIRED_GUARD_KEYS).map(([key, guidance]): RetiredKey => ({
        path: [...site, key],
        guidance,
    }))),
    // The go-ahead of a check is `approved_by`/`approvers`; a transition carries no rule.
    ...GUARD_SITES.slice(1).flatMap((site) => ['approval', 'confirmation'].map((key): RetiredKey => ({
        path: [...site, key],
        guidance: GO_AHEAD_GUIDANCE,
    }))),
    ...['approval', 'confirmation'].map((key): RetiredKey => ({
        path: [...TRANSITION_SITE, key],
        guidance: TRANSITION_GO_AHEAD_GUIDANCE,
    })),
    // Who takes a transition is the grants' to say, never a list on the transition.
    { path: ['entities', ARRAY, 'fields', ARRAY, 'transitions', ARRAY, 'allowed_roles'], guidance: ALLOWED_ROLES_GUIDANCE },
    // A rule on a transition is a check that fires on it.
    { path: ['entities', ARRAY, 'fields', ARRAY, 'transitions', ARRAY, 'rules'], guidance: TRANSITION_RULES_GUIDANCE },
    // The transition IS the action: `as`, never a list of actions that may take it.
    { path: ['entities', ARRAY, 'fields', ARRAY, 'transitions', ARRAY, 'actions'], guidance: TRANSITION_ACTIONS_GUIDANCE },
    // The transition ruling (2026-12-07): a transition is named `<from>-><to>`, so it declares no `from` and `to`.
    ...['from', 'to'].map((key): RetiredKey => ({
        path: ['entities', ARRAY, 'fields', ARRAY, 'transitions', ARRAY, key],
        guidance: TRANSITION_NAME_GUIDANCE,
    })),
    // A grant's `edges:` is `transitions:`, and a check's `{ transition }` trigger is `{ transition }`.
    ...['update', 'approve'].map((action): RetiredKey => ({
        path: ['authorization', ARRAY, 'grants', ARRAY, 'actions', ARRAY, action, 'edges'],
        guidance: GRANT_EDGES_GUIDANCE,
    })),
    { path: ['entities', ARRAY, 'checks', ARRAY, 'on', ARRAY, 'edge'], guidance: CHECK_EDGE_GUIDANCE },
    // An action's `effects.triggers` emitted nothing: what an action sets in motion is an `events.rules` entry.
    { path: ['actions', ARRAY, 'effects', 'triggers'], guidance: EFFECTS_TRIGGERS_GUIDANCE },
    // An action's `enforcement` (`strict|advisory`) is deleted: an action's own rules always bind. `constraints[].enforcement` is another key and stays.
    { path: ['actions', ARRAY, 'enforcement'], guidance: ACTION_ENFORCEMENT_GUIDANCE },
    // The process model, and the `phases` an action or an external tool was gated by, are deleted.
    { path: ['process_model'], guidance: PROCESS_MODEL_GUIDANCE },
    { path: ['actions', ARRAY, 'phases'], guidance: PHASES_GUIDANCE },
    { path: ['mcp_servers', ARRAY, 'allowed_tools', ARRAY, 'phases'], guidance: PHASES_GUIDANCE },
];

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Every occurrence of `path` present in `document`, as the VALUE found there and the concrete
 * authored location naming it (array wildcards resolved to the indices the author wrote).
 *
 * The value comes with the location because a retired precondition operator is a member of the
 * node this walk lands on, so re-descending the rendered string to fetch it would be a second
 * walk that could disagree with the first.
 */
function locateNodes(document: unknown, path: ReadonlyArray<string>): Array<{ where: string; node: unknown }> {
    const found: Array<{ where: string; node: unknown }> = [];
    const walk = (node: unknown, remaining: ReadonlyArray<string>, rendered: string): void => {
        const [head, ...tail] = remaining;
        if (head === undefined) {
            found.push({ where: rendered, node });
            return;
        }
        if (head === ARRAY) {
            if (!Array.isArray(node)) return;
            node.forEach((child, i) => walk(child, tail, `${rendered}[${i}]`));
            return;
        }
        if (!isRecord(node) || !hasKey(node, head)) return;
        walk(ownValue(node, head), tail, rendered === '' ? head : `${rendered}.${head}`);
    };
    walk(document, path, '');
    return found;
}

/** Where `path` occurs, rendered as authored locations — the half {@link findRetiredKeys} needs. */
function locate(document: unknown, path: ReadonlyArray<string>): string[] {
    return locateNodes(document, path).map((found) => found.where);
}

/**
 * Directed errors for every retired key present in a raw contract document.
 * Empty when the document is clean.
 */
export function findRetiredKeys(document: unknown, retiredKeys: ReadonlyArray<RetiredKey> = RETIRED_KEYS): string[] {
    if (!isRecord(document)) return [];
    const errors: string[] = [];
    for (const retired of retiredKeys) {
        for (const where of locate(document, retired.path)) {
            errors.push(`\`${where}\` is no longer part of the contract schema.\n${retired.guidance}`);
        }
    }
    return errors;
}

/**
 * A retired section name appearing as a grant's `on:` VALUE, answered with its migration.
 *
 * It lives HERE, not in a `.superRefine` on the grant object, because that refinement CANNOT RUN:
 * `on` is a `z.union` over the section vocabulary; a retired name fails the union, ZodObject aborts,
 * and ZodEffects skips the refinement — measured against zod 4.4.3.
 */
/** A section once grantable and now retired (`process_model`). */
const RETIRED_ON_PATHS: Readonly<Record<string, string>> = {
    process_model: PROCESS_MODEL_GUIDANCE,
};

export function findRetiredOnPaths(
    document: unknown,
    retiredOnPaths: Readonly<Record<string, string>> = RETIRED_ON_PATHS,
): string[] {
    if (!isRecord(document)) return [];
    const roles = document['authorization'];
    if (!Array.isArray(roles)) return [];
    const errors: string[] = [];
    roles.forEach((role, roleIndex) => {
        if (!isRecord(role)) return;
        const grants = role['grants'];
        if (!Array.isArray(grants)) return;
        grants.forEach((grant, grantIndex) => {
            if (!isRecord(grant)) return;
            const on = grant['on'];
            if (typeof on !== 'string') return;
            // `ownValue`, not a bare index: an object literal resolves `toString` to
            // `Object.prototype.toString`, which would refuse `on: toString` with a function as guidance.
            const section = on.split('/')[0] ?? '';
            const guidance = ownValue(retiredOnPaths, section);
            if (guidance !== undefined) {
                errors.push(
                    `\`authorization[${roleIndex}].grants[${grantIndex}].on: ${on}\` names a section `
                    + `that is no longer part of the contract schema.\n${guidance}`,
                );
            }
        });
    });
    return errors;
}

/**
 * A retired precondition operator, refused with where its rule went instead of the closed enum's list
 * of the operators that remain.
 *
 * TWO SITES, because two surfaces reach the SAME evaluator: `actions[].preconditions` and
 * `mcp_servers[].allowed_tools[].preconditions`, which `external-tool-as-action-adapter.ts` turns into
 * an `ActionDefinitionRuntime` for `evaluateGatekeeper`. Its `op` is a bare `z.string()`, so a closed
 * enum alone would not refuse a retired operator there.
 */
/** A precondition operator once declared and now retired (the three that read a record's state). */
const STATE_PRECONDITION_GUIDANCE = 'A record\'s state is the transitions\' and the checks\': a state a write needs is a transition (`<field>.<from>-><to>`) '
    + 'or a check `on: [{ kind: transition, transition: … }]` over `persisted`. Only `entity_exists` (owner-scoped or not) remains an action precondition.';
const RETIRED_PRECONDITION_OPS: Readonly<Record<string, string>> = {
    entity_state: STATE_PRECONDITION_GUIDANCE,
    entity_state_not: STATE_PRECONDITION_GUIDANCE,
    field_present: STATE_PRECONDITION_GUIDANCE,
};

/** The `preconditions[]` carriers, from the document root. `[]` matches any array index. */
const PRECONDITION_SITES: ReadonlyArray<ReadonlyArray<string>> = [
    ['actions', ARRAY, 'preconditions'],
    ['mcp_servers', ARRAY, 'allowed_tools', ARRAY, 'preconditions'],
];

/**
 * Directed errors for every retired precondition operator in a raw contract document.
 *
 * Walks with {@link locateNodes}, which resolves array wildcards to the indices the author
 * wrote, so the message names the precondition to edit rather than the section it lives in.
 */
export function findRetiredPreconditionOps(
    document: unknown,
    retiredOps: Readonly<Record<string, string>> = RETIRED_PRECONDITION_OPS,
): string[] {
    if (!isRecord(document)) return [];
    const errors: string[] = [];
    for (const site of PRECONDITION_SITES) {
        for (const { where, node } of locateNodes(document, site)) {
            errors.push(...findRetiredOpsInPreconditions(node, where, retiredOps));
        }
    }
    return errors;
}

/**
 * The same judgement over ONE `preconditions` array, so the guidance has one author.
 *
 * Exported because the YAML document is not the only publish door: `POST`/`PUT`/`PATCH
 * /v1/contract/actions` writes one declaration and never builds a document, so
 * {@link findRetiredPreconditionOps}'s walk cannot reach it. That door used to answer a retired
 * operator with the closed enum's own `Invalid option: expected one of …` — the four survivors and
 * no successor, which is exactly the outcome this pass exists to prevent, on a surface the census
 * of SITES missed because it enumerated the two places `preconditions` appears in a document
 * rather than the two ways a declaration reaches the database.
 *
 * `where` is the caller's own rendering of the location, because the two doors disagree about it:
 * a document says `actions[0].preconditions`, a REST body says `preconditions`.
 */
export function findRetiredOpsInPreconditions(
    node: unknown,
    where: string,
    retiredOps: Readonly<Record<string, string>> = RETIRED_PRECONDITION_OPS,
): string[] {
    if (!Array.isArray(node)) return [];
    const errors: string[] = [];
    node.forEach((rule, index) => {
        if (!isRecord(rule)) return;
        const op = rule['op'];
        if (typeof op !== 'string') return;
        // `hasKey` and not a bare index: the table is an object literal, so
        // `op: toString` resolves to `Object.prototype.toString` — not `undefined` — and this
        // pass would refuse the publish with a stringified native function as its guidance.
        // Worse, it runs BEFORE zod, so it would PRE-EMPT the closed enum's own
        // `Invalid option: expected one of …`, which is the message a typo'd operator should
        // get. Measured on `op: toString`, `constructor`, `valueOf`, `__proto__`.
        if (!hasKey(retiredOps, op)) return;
        const guidance = ownValue(retiredOps, op);
        errors.push(
            `\`${where}[${index}].op: ${op}\` names an operator that is no longer part of `
            + `the contract schema.\n${guidance}`,
        );
    });
    return errors;
}

/** The retired paths this module rejects — exported so the gate derives, never enumerates. */
export const RETIRED_KEY_PATHS: ReadonlyArray<string> = RETIRED_KEYS.map((r) => r.path.join('.'));

/** The retired operators this module rejects — exported so the test derives, never enumerates. */
export const RETIRED_PRECONDITION_OP_NAMES: ReadonlyArray<string> = Object.keys(RETIRED_PRECONDITION_OPS);
