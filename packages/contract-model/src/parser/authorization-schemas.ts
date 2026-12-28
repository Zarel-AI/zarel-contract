// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import { ownValue } from '@zarel-ai/core';
import {
    ALL_AUTHORIZATION_ACTIONS,
    actionsOfPath,
    FLOW_ANSWER_ACTION,
    RECORD_ERASE_ACTION,
    CONTRACT_SECTION_NAMES,
    OPERATIONAL_ON_PATH_PATTERNS,
    qualifiersFor,
    qualifiersOfPath,
    WRITTEN_QUALIFIERS,
    RECORD_OWNER_ASSIGNMENT_ACTION,
    RECORD_SYNC_ACTION,
    RECORD_AVAILABILITY_ACTION,
    classifyOnPath,
    renamedSectionGuidance,
    type OnPathKind,
    type AuthorizationQualifierName,
} from '../domain/types/authorization.js';
import { recordConditionIssue } from '../domain/types/authorization-conditions.js';
import { RUNTIME_RESOURCES, retiredSystemActionGuidance, runtimeVerbOf } from '../domain/types/runtime-resources.js';
import { CANONICAL_LOCALE, SUPPORTED_LOCALES } from './locale.js';
import { TransitionEndpointsSchema } from './transition-ref-schema.js';
import { selectorOf } from './selector-schema.js';
import { PolicyRoleSchema, isPseudoRole } from './reserved-roles.js';

// Role-centric, path-addressed
// authorization, authored as a LIST whose every map key comes from a closed,
// schema-declared vocabulary:
//
//   authorization:
//     - role: platform_admin
//       grants:
//         - on: records/orders
//           actions:
//             - create
//             - update: { fields: { kind: only, only: [{ field: status }] } }
//
// `role` and `on` are VALUES. That is what lets the published JSON Schema state
// the vocabulary statically: the role pattern, the on-path enum-plus-family-
// patterns, and the closed action enum are all expressible only once they stop
// being map keys. The one remaining map — the attenuated `{action: qualifiers}`
// form — is keyed by an ENUM, so it is closed too.
//
// zod validates STRUCTURE; the superRefine validates the SEMANTICS the base
// schema cannot express: each action is valid for its on-path's family, each
// qualifier is applicable to that family, `when` matches the family's condition
// shape, and nothing is declared twice at any of the three levels.

const ContractAuthorizationRoleSchema = PolicyRoleSchema;

const [FIRST_LOCALE, ...OTHER_LOCALES] = SUPPORTED_LOCALES;
// The closed locale set as the non-empty tuple `z.enum` needs, so the published schema states the vocabulary.
const LOCALE_TAGS: readonly [string, ...string[]] = [FIRST_LOCALE ?? CANONICAL_LOCALE, ...OTHER_LOCALES];

// ── Statement structure (semantics enforced in the superRefine below) ────────
const TransitionRefInFieldSchema = z.string().refine((e) => TransitionEndpointsSchema.safeParse(e).success, 'a transition is written "<from>-><to>", inside the field it moves');

/** A transition a grant opens: its `<from>-><to>`, and the boolean field of the record that qualifies taking it. */
const TransitionEntrySchema = z.object({ transition: TransitionRefInFieldSchema, when: z.string().optional() }).strict();

/** The transitions of ONE state field: every one, or the ones listed (`none` would be a field listed that moves nothing). */
const FieldTransitionsSchema = selectorOf(TransitionEntrySchema, { emptyMessage: 'a field\'s `transitions` must name at least one transition', none: false });

/** One field a grant keeps; a field with a state machine carries the transitions it opens, inside it. */
const FieldEntrySchema = z.object({ field: z.string().min(1), transitions: FieldTransitionsSchema.optional() }).strict();

/** One state field an `approve` decides the transitions of, `none` where the grant decides checks only. */
const ApprovedFieldSchema = z.object({ field: z.string().min(1), transitions: FieldTransitionsSchema }).strict();

const QualifiersSchema = z.object({
    // A qualifier is a SELECTOR: a block whose `kind` names what it selects. An absent one used to be the widest grant, which
    // no value could write; the statement carries every one its action takes (`refineStatement`).
    fields: selectorOf(FieldEntrySchema, { emptyMessage: 'a `fields` must name at least one field', none: false }).optional(),
    // `.min(1)` — a `scope` that names NO plane is refused rather than read as the default.
    //
    // `effectiveLlmScope` and `llmServicesStore.write` both read an empty list as "unspecified"
    // and substitute `[runtime]`, so `{"use":{"scope":[]}}` persisted a RUNTIME-plane grant from
    // a body that named no plane — and the write answered `{"use":{"scope":[]}}` while a read of
    // that row answers a bare `use`. Absent already means the default and says so; an empty list
    // is a caller stating something the surface then ignores.
    scope: z.array(z.enum(['contract', 'runtime'])).min(1, 'a `scope` must name at least one plane').optional(),
    // A records grant's `when` is the name of a boolean field of the record.
    when: z.string().optional(),
    // `labels` only (admitted by the on-path, `qualifiersOfPath`): the locales a label write is confined to.
    locales: selectorOf(z.enum(LOCALE_TAGS), { emptyMessage: 'a `locales` must name at least one locale', none: false }).optional(),
    // `approve` on `records/<entity>` only: the transitions whose approval the grant decides, grouped by field; and (below) the checks.
    transitions: selectorOf(ApprovedFieldSchema, { emptyMessage: 'a `transitions` must name at least one field', none: true }).optional(),
    checks: selectorOf(z.string().min(1), { emptyMessage: 'a `checks` must name at least one check', none: true }).optional(),
    // `update` on a credential kind whose services name a provider: the providers a credential may be written for.
    providers: selectorOf(z.string().min(1), { emptyMessage: 'a `providers` must name at least one provider', none: false }).optional(),
}).strict();

/** The closed action vocabulary, from the single family table. */
const ActionNameSchema = z.enum(ALL_AUTHORIZATION_ACTIONS as readonly [string, ...string[]]);

/**
 * A bare action, or a single-key `{action: qualifiers}` attenuation.
 *
 * `partialRecord` rather than `record`: in Zod 4 an enum-keyed `z.record` is
 * EXHAUSTIVE (it demands every member), which would require a statement to name
 * all 20 actions at once. `partialRecord` keeps the one-key form working while
 * still emitting `propertyNames: {enum: [...]}` — a genuinely closed key space,
 * which is what the closed-vocabulary rule requires of the only map left in this section.
 * The exactly-one-key rule is enforced in `refineStatement`.
 */
const StatementSchema = z.partialRecord(ActionNameSchema, QualifiersSchema, {
    error: (issue) => {
        // An action is always a map: the bare word (and a bare `- action:` with no value) is refused naming its successor.
        if (issue.code === 'invalid_type') {
            return `a grant statement is a map from its action to the qualifiers the action takes, \`all\` for the whole set: \`- ${typeof issue.input === 'string' ? issue.input : '<action>'}: { fields: { kind: all } }\` for an action that takes \`fields\`, \`: {}\` for one that takes none`;
        }
        // An action the `system` root held until ADR-0157 is told where it went, or that nothing enforced it. It is
        // answered HERE because the closed key space refuses the name before any refinement of the statement reads it.
        // zod reports a name outside an enum-keyed record as `unrecognized_keys`, which its type for this map leaves out.
        const refused: { readonly code: string; readonly keys?: ReadonlyArray<string> } = issue;
        if (refused.code === 'unrecognized_keys') {
            const retired = (refused.keys ?? []).map(retiredSystemActionGuidance).filter((guidance) => guidance !== undefined);
            if (retired.length > 0) return retired.join(' ');
        }
        return undefined;
    },
});

/**
 * The on-path, statically expressed: the closed config-section enum, the bare
 * `system` root, and one pattern per operational family.
 *
 * Exactly as strict as {@link classifyOnPath}, never more or less: the patterns are the ones
 * `OPERATIONAL_ON_PATH_PATTERNS` derives from the same templates, so a one-name family takes any
 * non-empty `<name>` and `mcp/` takes exactly `<namespace>/<tool>`.
 */
const OPERATIONAL_ON_PATH_ARMS = OPERATIONAL_ON_PATH_PATTERNS.map((pattern) => z.string().regex(pattern));

const OnPathSchema = z.union([
    z.enum(CONTRACT_SECTION_NAMES),
    // The runtime resources, from their one declaration (ADR-0157): a literal each, as a section is.
    z.enum(RUNTIME_RESOURCES.map((resource) => resource.path) as [string, ...string[]]),
    // DERIVED from the prefix table, never enumerated here. Three prefixes were listed by
    // hand and a fourth (`channels/`) reached the canonical source
    // without reaching this union — so a valid grant parsed in TypeScript and was REJECTED
    // by the published `schema.json`, which is GENERATED from this union and is the
    // artifact third-party tooling reads. The closed-vocabulary gate does not see it: that
    // gate pins the config-section vocabulary, not the operational prefixes.
    ...(OPERATIONAL_ON_PATH_ARMS as [z.ZodString, ...z.ZodString[]]),
], {
    // A path a section had that no arm takes (`api_keys`) is told the section's path here, where it is refused:
    // the grant's own refinement never runs on an `on` the union refused. One that an arm does take
    // (`channels/credentials`, a channel's item path) is told there.
    error: (issue) => (typeof issue.input === 'string' ? renamedSectionGuidance(issue.input) : undefined),
});

const GrantSchema = z.object({
    on: OnPathSchema,
    actions: z.array(StatementSchema).min(1, 'an on-path must grant at least one action'),
    // A section retired after production is answered with its migration by `retired-keys.ts`, on
    // the raw document, BEFORE this schema runs: a `.superRefine` here could not, because `on` fails
    // the union first and ZodEffects skips the refinement.
}).strict();

const RoleAuthorizationSchema = z.object({
    role: ContractAuthorizationRoleSchema,
    grants: z.array(GrantSchema).min(1, 'a role entry must carry at least one grant'),
}).strict();

type Statement = z.infer<typeof StatementSchema>;

function refineStatement(
    statement: Statement,
    kind: OnPathKind,
    onPath: string,
    path: (string | number)[],
    ctx: z.RefinementCtx,
): void {
    const [action, ...rest] = Object.keys(statement);
    if (action === undefined || rest.length > 0) {
        ctx.addIssue({ code: 'custom', path, message: 'a grant statement must name exactly one action' });
        return;
    }
    const qualifiers = ownValue(statement, action) as Record<string, unknown> | undefined;

    const admitted = actionsOfPath(kind, onPath);
    if (!admitted.includes(action)) {
        // A runtime resource admits its own verbs, so the refusal names them: `read` is a verb of the family and not of every path.
        ctx.addIssue({ code: 'custom', path, message: kind === 'runtime'
            ? `"${action}" is not a verb of "${onPath}", which admits ${admitted.map((verb) => `"${verb}"`).join(', ')}`
            : `"${action}" is not a valid action for a ${kind} on-path` });
        return;
    }

    if (!qualifiers) return;
    const allowed = new Set(qualifiersOfPath(kind, onPath));
    const forAction = new Set(qualifiersFor(kind, action, onPath));
    // The grant says what it allows, always: a qualifier the action takes is written, `all` for the whole set.
    for (const q of WRITTEN_QUALIFIERS) {
        if (forAction.has(q) && qualifiers[q] === undefined) {
            ctx.addIssue({ code: 'custom', path: [...path, action, q], message: `"${action}" on a ${kind} on-path takes \`${q}\`: write \`${q}: { kind: all }\` for every one, or \`{ kind: only, only: [...] }\` for the ones it is confined to` });
        }
    }
    for (const q of Object.keys(qualifiers)) {
        if (!allowed.has(q as AuthorizationQualifierName)) {
            ctx.addIssue({ code: 'custom', path: [...path, q], message: `qualifier "${q}" is not applicable to a ${kind} on-path` });
        } else if (!forAction.has(q as AuthorizationQualifierName)) {
            ctx.addIssue({ code: 'custom', path: [...path, q], message: `qualifier "${q}" is not applicable to "${action}" on a ${kind} on-path` });
        }
    }
    // A transition's `when` names ONE boolean field of the record, as the grant's does. A transition lives inside the field it
    // moves, on an `update` only; an `approve` decides them grouped by field.
    const checkTransitions = (selector: unknown, at: (string | number)[]): void => {
        const chosen = selector as { kind?: string; only?: ReadonlyArray<{ when?: string }> } | undefined;
        chosen?.only?.forEach((entry, index) => {
            if (ownValue(entry as Record<string, unknown>, 'when') === undefined) return;
            const issue = recordConditionIssue(entry.when);
            if (issue !== undefined) ctx.addIssue({ code: 'custom', path: [...at, 'only', index, 'when'], message: issue });
        });
    };
    const fieldsSelector = qualifiers.fields as { kind?: string; only?: ReadonlyArray<{ field: string; transitions?: unknown }> } | undefined;
    fieldsSelector?.only?.forEach((entry, index) => {
        if (entry.transitions === undefined) return;
        if (action !== 'update') {
            ctx.addIssue({ code: 'custom', path: [...path, action, 'fields', 'only', index, 'transitions'], message: `\`transitions\` inside a field qualifies an 'update' grant, not '${action}'` });
            return;
        }
        checkTransitions(entry.transitions, [...path, action, 'fields', 'only', index, 'transitions']);
    });
    const approved = qualifiers.transitions as { kind?: string; only?: ReadonlyArray<{ transitions?: unknown }> } | undefined;
    approved?.only?.forEach((entry, index) => checkTransitions(entry.transitions, [...path, action, 'transitions', 'only', index, 'transitions']));
    // A grant whose selectors grant nothing is refused as granting nothing.
    if (action === 'approve' && kind === 'records' && (qualifiers.transitions as { kind?: string } | undefined)?.kind === 'none' && (qualifiers.checks as { kind?: string } | undefined)?.kind === 'none') {
        ctx.addIssue({ code: 'custom', path: [...path, action], message: '"approve" decides no transition and no check: it grants nothing' });
    }
    if (qualifiers.when !== undefined) {
        if (kind === 'records') {
            // The grant holds no logic — `when: <field>` names a boolean field of the record.
            const issue = recordConditionIssue(qualifiers.when);
            if (issue !== undefined) ctx.addIssue({ code: 'custom', path: [...path, 'when'], message: issue });
        } else {
            ctx.addIssue({ code: 'custom', path: [...path, 'when'], message: `\`when\` names a boolean field of a record: a ${kind} on-path takes none` });
        }
    }
}

/**
 * Why a pseudo-role can never hold this action, or `undefined` when it may. `owner` and `public` are
 * held by every record owner and every visitor, so an action that reaches past the caller's own rows
 * granted to either is granted to everyone: the two forms of the authority to create a record owned
 * by someone else, the authority to import a tenant snapshot — whose `clean` mode deletes every
 * record of the tenant first — the authority to issue a credential code, which sets another
 * person's password, and the authority to answer a flow callback, which resumes a run someone else
 * started on the payload it sends. A runtime resource's are stated in its declaration, beside its verbs.
 *
 * And one refusal of `owner` alone: an external tool call names no row, so "your own rows" grants
 * nothing there, and a grant that grants nothing must not be stored as if it did. `public` holds an
 * `mcp` grant like any other role (`authorization.md` §6).
 */
export function pseudoRoleRefusal(kind: OnPathKind, action: string | undefined, role: string, onPath: string): string | undefined {
    if (kind === 'mcp' && role === 'owner') return 'calls a tool and names no row';
    // A runtime resource states its own refusals, beside its verbs (ADR-0157).
    if (kind === 'runtime') return action === undefined ? undefined : runtimeVerbOf(onPath, action)?.refusedToPseudoRoles;
    if (kind === 'records' && action === RECORD_ERASE_ACTION) return 'destroys a data subject\'s key, which nothing undoes';
    if (kind === 'flows' && action === FLOW_ANSWER_ACTION) return 'resumes a run someone else started';
    if (kind === 'records' && action === RECORD_OWNER_ASSIGNMENT_ACTION) return 'names another record owner';
    if (kind === 'records' && action === RECORD_AVAILABILITY_ACTION && role === 'owner') return 'reads no row of its own: a free time is no one\'s, so \'owner\' scopes nothing here (grant it to a role, or to \'public\')';
    if (kind === 'records' && action === RECORD_SYNC_ACTION) return 'writes the mirror of an external system, and only an integration does';
    return undefined;
}

/**
 * V3 PLUS THE PER-STATEMENT SEMANTICS, over ONE grant's `actions` array — the unit both
 * doors into these tables submit.
 *
 * IT IS A FUNCTION AND NOT A SCHEMA because the two doors disagree about what surrounds it
 * and agree about nothing else: the YAML door reaches it three levels down inside
 * `AuthorizationSchema`'s superRefine and needs the issue `path` to keep pointing at
 * `[entry, 'grants', n, 'actions', m]`; the HTTP door submits a bare array and wants the
 * path rooted at `['actions']`. A schema would fix the path; a function that takes the
 * prefix cannot.
 *
 * `onPath` is carried only to word the duplicate message the way the YAML door always
 * worded it. `kind` is what actually decides anything.
 */
export function refineStatements(
    statements: ReadonlyArray<Statement>,
    kind: OnPathKind,
    onPath: string,
    pathPrefix: ReadonlyArray<string | number>,
    ctx: z.RefinementCtx,
): void {
    const seenActions = new Set<string>();
    statements.forEach((statement, statementIndex) => {
        const stmtPath = [...pathPrefix, statementIndex];
        refineStatement(statement, kind, onPath, stmtPath, ctx);
        const action = Object.keys(statement)[0];
        if (action !== undefined) {
            if (seenActions.has(action)) {
                ctx.addIssue({
                    code: 'custom',
                    path: stmtPath,
                    message: `duplicate grant of "${action}" on "${onPath}"`,
                });
            }
            seenActions.add(action);
        }
    });
}

/**
 * THE STATEMENTS ARRAY OF ONE GRANT, judged for one family — the whole verdict the HTTP
 * grant routes need, and the same one `AuthorizationSchema` reaches for a document.
 *
 * This exists because the HTTP door had its OWN copy. `parseActions` in
 * `authorization-grants.ts` re-derived the action set and the qualifier set from
 * `AUTHORIZATION_FAMILIES` correctly and then stopped: it checked qualifier KEYS and never
 * their VALUES, so `{update: {fields: "oops"}}` was accepted and persisted as the four
 * single-character field names `["o","o","p","s"]`, `{use: {scope: ["nope"]}}` answered 200
 * and persisted NOTHING, and a `when` naming a key outside the closed vocabulary was stored
 * for the fail-closed evaluator to reject forever. Every one of those is refused by this
 * module and was refused by it the whole time — the two doors write the same four tables.
 *
 * A factory rather than a table of six: `refineStatement` is already keyed by `kind`, so a
 * seventh family costs nothing here.
 */
export const grantStatementsSchema = (
    kind: OnPathKind,
    onPath: string,
): z.ZodType<Statement[]> => z
    .array(StatementSchema)
    .min(1, 'an on-path must grant at least one action')
    .superRefine((statements, ctx) => refineStatements(statements, kind, onPath, [], ctx));

/**
 * The role-centric authorization block. The array shape gives
 * `[{role, grants: [{on, actions[]}]}]`; the superRefine classifies each on-path
 * by closed-set membership and validates actions/qualifiers/conditions per
 * canonical family, plus the single-key rule and the three uniqueness rules
 * (V1/V2/V3) that the map form used to provide implicitly.
 */
export const AuthorizationSchema = z
    .array(RoleAuthorizationSchema)
    .superRefine((auth, ctx) => {
        // V1 — a role may appear at most once. Under the map form this was free;
        // as a list it must be stated, or the last entry would silently win.
        const seenRoles = new Set<string>();
        auth.forEach((entry, entryIndex) => {
            if (seenRoles.has(entry.role)) {
                ctx.addIssue({
                    code: 'custom',
                    path: [entryIndex, 'role'],
                    message: `duplicate authorization entry for role "${entry.role}"`,
                });
            }
            seenRoles.add(entry.role);

            // V2 — an on-path may appear at most once within one role's grants.
            const seenOnPaths = new Set<string>();
            entry.grants.forEach((grant, grantIndex) => {
                const grantPath = [entryIndex, 'grants', grantIndex];
                if (seenOnPaths.has(grant.on)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [...grantPath, 'on'],
                        message: `duplicate grant on "${grant.on}" for role "${entry.role}"`,
                    });
                }
                seenOnPaths.add(grant.on);

                // A path a section had until ADR-0157 is told the section's path, whatever it grants: it parses
                // as a channel's item path, and no channel can be declared under it.
                const renamed = renamedSectionGuidance(grant.on);
                if (renamed !== undefined) {
                    ctx.addIssue({ code: 'custom', path: [...grantPath, 'on'], message: renamed });
                    return;
                }

                const kind = classifyOnPath(grant.on);
                if (kind === null) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [...grantPath, 'on'],
                        message: `"${grant.on}" is not a known authorization on-path`,
                    });
                    return;
                }

                // V3 — an action may appear at most once within one grant. Delegated, so
                // the HTTP door and this one share the rule rather than each spelling it.
                refineStatements(grant.actions, kind, grant.on, [...grantPath, 'actions'], ctx);

                // An approver approves what they can read. A document states each grant
                // WHOLE, so it is judged here. The HTTP door is not: its PATCH merges actions into the
                // grant already stored, so `[approve]` there may complete a stored `read`; what any
                // door leaves stored is held by the database at commit (ZA012, 422).
                if (kind === 'config') {
                    const named = new Set(grant.actions.map((statement) => Object.keys(statement)[0]));
                    if (named.has('approve') && !named.has('read')) {
                        ctx.addIssue({
                            code: 'custom',
                            path: [...grantPath, 'actions'],
                            message: `"approve" on "${grant.on}" needs "read" on it too: an approver approves what they can read`,
                        });
                    }
                }

                // The authority to name ANOTHER owner is never a pseudo-role's. `public` is every
                // principal, the anonymous visitor included, so granting it would let any visitor
                // plant a row in anyone's `owner` scope; `owner` is "your own rows", which owns
                // nothing of anyone else's. The database refuses the row too (the policy tables'
                // CHECKs). The granular HTTP door applies this same function at its write seam, where
                // the role is in hand, so it refuses with this message before the database is asked.
                if (isPseudoRole(entry.role)) {
                    grant.actions.forEach((statement, statementIndex) => {
                        const action = Object.keys(statement)[0];
                        const refusal = pseudoRoleRefusal(kind, action, entry.role, grant.on);
                        if (refusal !== undefined) {
                            ctx.addIssue({
                                code: 'custom',
                                path: [...grantPath, 'actions', statementIndex],
                                message: `"${action}" ${refusal}, which a pseudo-role ("${entry.role}") can never hold`,
                            });
                        }
                    });
                }
            });
        });
    });
