// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ THE MCP TOOL-NAME VOCABULARY, IN ONE PLACE ═══════════════════════════════════════════════
 *
 * Every name the MCP surface registers is either COMPOSED from a tenant's own contract — a record
 * verb over an entity, a state-machine pair over an (entity, field) — or FIXED in code. Both
 * halves were written down repeatedly, in packages that cannot see each other, and there is a
 * sixth reader: the contract validator has to refuse an action name that shadows one.
 *
 * ══ THE CENSUS THAT PUT THIS HERE, MEASURED 2026-09-05 ═══════════════════════════════════════
 *
 * The record verb → tool prefix map existed FIVE times, and the copies DISAGREED:
 *
 *   cognitive-engine  `VERB_TOOL_PREFIX`            5 keys, typed `Record<EntityAction, string>`
 *   tenant-context    `TOOL_PREFIX`                 5 keys, `satisfies Record<RecordOperationVerb, …>`
 *   mcp-server        `RECORD_VERB_TOOL_PREFIX`     5 keys
 *   flow-engine       `ACTION_TYPE_TO_TOOL_PREFIX`  6 keys — plus `search`, `Record<string, string>`
 *   flow-engine       an inline literal in `capability-handlers.ts`   6 keys
 *
 * The state-machine templates existed three times (`contract-to-catalog`,
 * `derive-state-machine-tool-name`, `state-machine-tool-generator`). This is the shape an earlier
 * fix spent four review rounds on, in a larger population: seams that answer one question and drift.
 *
 * ══ WHY LAYER 0, WHICH IS NOT WHERE RUNTIME VOCABULARY USUALLY LIVES ═════════════════════════
 *
 * Because the AUTHOR is who must not collide with it. A contract that names an action
 * `get_flow_instance` is refused at publish, and the refusal has to name the
 * family it collided with — so the authoring layer legitimately holds this, exactly as it already
 * holds `RESERVED_INTENT_NAMESPACES` next door for the same reason.
 *
 * ══ WHAT `search` IS DOING IN flow-engine AND NOT HERE ═══════════════════════════════════════
 *
 * It is not a contract verb. `ACTION_VERBS` is the closed set an action's `type` may take, and
 * `validateActionSurface` refuses anything else. flow-engine's `resolveToolNameByType` takes a
 * RAW string off an LLM-produced plan step (`plan-step-executor.ts`), which is a different
 * vocabulary with a wider domain. It derives the shared half from here and states its own extra
 * where a reader can see it, rather than keeping a fifth copy in which the difference is invisible.
 */

import { compareCodeUnits } from '@zarel-ai/core';
import { actionsOfTransitions } from '../parser/transition-actions.js';
import { CONFIRMATION_OUTCOME_TOOL } from '../domain/confirmation.js';
import {
    classifyOnPath,
    onPathName,
    type AuthorizationStatement,
} from '../domain/types/authorization.js';
import { ACTION_VERBS, ENTITY_ACTIONS, type ActionVerb, type EntityAction } from './intent.js';

/**
 * The MCP tool-name prefix for each record verb. `read` is `get` and `list` is `list`: they are
 * DIFFERENT tools, and synthesising one from the other is forbidden.
 *
 * `satisfies` rather than a bare annotation, so the map is total over `EntityAction` by
 * construction — a new verb fails to compile here rather than silently yielding `undefined_entity`
 * at whichever call site reaches it first.
 */
export const RECORD_VERB_TOOL_PREFIX = {
    create: 'create',
    read: 'get',
    list: 'list',
    update: 'update',
    delete: 'delete',
    availability: 'availability',
} as const satisfies Record<EntityAction, string>;

/** A declared verb narrowed to one that has a record-tool form, or `undefined`. */
export function asRecordVerb(verb: string): EntityAction | undefined {
    // `Object.hasOwn` and NOT `in`: `in` walks the prototype chain, so `'toString' in
    // RECORD_VERB_TOOL_PREFIX` is true and the lookup hands back a Function that a template
    // literal would stringify into a tool name. Every seam that reads this map made that mistake
    // or was one line away from it; making the narrowing available is what stops the sixth.
    return Object.hasOwn(RECORD_VERB_TOOL_PREFIX, verb) ? verb as EntityAction : undefined;
}

/** An action's declared `type` narrowed to a verb an action may take, or `undefined`. */
export function asActionVerb(type: string): ActionVerb | undefined {
    return (ACTION_VERBS as ReadonlyArray<string>).includes(type) ? type as ActionVerb : undefined;
}

/** The generic MCP tool name for `(entity, verb)` — `get_orders`, `create_bookings`. */
export function recordToolName(entityName: string, verb: EntityAction): string {
    return `${RECORD_VERB_TOOL_PREFIX[verb]}_${entityName}`;
}

/**
 * The two state-machine tool names for one `(entity, field)` transition surface: the request and the
 * pending listing. Returned together because they are one family: a caller that needed only one of
 * them still had to know the other exists, which is how three copies came to be written.
 *
 * THERE IS NO DECISION TOOL. An approval request is decided only by a person acting directly on an
 * authenticated surface (`regulatory.md` §3), never by a tool the model calls, so no name is
 * composed for one and no tool is registered under it.
 */
export function stateMachineToolNames(entityName: string, fieldName: string): {
    readonly request: string;
    readonly listPending: string;
} {
    return {
        request: `request_${entityName}_${fieldName}_transition`,
        listPending: `list_${entityName}_${fieldName}_pending_approval_requests`,
    };
}

/**
 * FIXED tool names, registered in code for every tenant regardless of contract.
 *
 * They live here rather than in `mcp-server` because an author must not collide with them and
 * `mcp-server` is a Layer-3 binary the authoring layer cannot import. `mcp-server` imports these.
 */
export const WORKFLOW_TOOL_NAMES = [
    'list_state_machine_events',
    'replay_workflow',
    'get_flow_instance',
] as const;

export const MANAGEMENT_TOOL_NAMES = [
    'assign_role', 'set_role_expiry', 'revoke_role',
    'recompute_entity',
] as const;

/** Fixed names only the direct transport registers: a tenant's action may not take one either. */
export const DIRECT_TRANSPORT_TOOL_NAMES = [CONFIRMATION_OUTCOME_TOOL] as const;

/** The contract shape both readers need: entity names, their fields, and the record grants. */
export interface ContractShape {
    readonly entities?: ReadonlyArray<{
        readonly name: string;
        readonly fields?: ReadonlyArray<{ readonly name: string; readonly transitions?: ReadonlyArray<{ readonly name?: string | undefined; readonly as?: string | undefined; readonly writes?: ReadonlyArray<string> | undefined }> | undefined }>;
    }>;
    readonly authorization?: ReadonlyArray<{
        readonly grants?: ReadonlyArray<{ readonly on: string; readonly actions?: ReadonlyArray<AuthorizationStatement> }>;
    }>;
    /**
     * Declared actions. Only `expose_as_mcp_tool` ones matter here, and only for the COLLISION
     * half — see `aliasedRecordPairs`.
     */
    readonly actions?: ReadonlyArray<{
        readonly name: string;
        readonly entity: string;
        readonly type: string;
        readonly expose_as_mcp_tool?: boolean;
    }>;
}

/** `(entity, verb)` as one comparable string. The pair is the identity; the composed name is not. */
const pairKey = (entity: string, verb: EntityAction): string => `${entity}\u0000${verb}`;

/** The prefix of the `source` an exposed action's alias is emitted with. */
const ACTION_ALIAS_SOURCE = 'action-alias:';

/** Was this emission an exposed action's alias? A collision report names an action as its remedy. */
export const isActionAliasSource = (source: string): boolean => source.startsWith(ACTION_ALIAS_SOURCE);

/** The `source` an exposed action's alias is emitted with, on every seam that emits one. */
export const actionAliasSource = (aliasName: string): string => `${ACTION_ALIAS_SOURCE}${aliasName}`;

/** One `(entity, verb)` whose generic tool an exposed action replaces, and the name it replaces it with. */
export interface AliasedRecordPair {
    readonly entity: string;
    readonly verb: ActionVerb;
    readonly alias_name: string;
}

/**
 * THE PAIRS WHOSE GENERIC TOOL IS WITHHELD.
 *
 * `mcp-server`'s registrar computes `genericPairs = grantedRecordPairs \ aliasedPairs`: when an
 * action with `expose_as_mcp_tool: true` covers `(entity, verb)`, the alias REPLACES the generic
 * `<verb>_<entity>` and that tool is never registered. A name nothing registers cannot collide
 * with anything, and both collision seams counted it anyway — so a contract with no runtime
 * collision was refused at publish and again at projection.
 *
 * DERIVED THE SAME WAY THE REGISTRAR DERIVES IT, and the two clauses are its clauses:
 * `expose_as_mcp_tool === true`, and an `action.type` that is an ACTION verb — `asActionVerb`, the
 * shared narrowing, rather than a fourth hand-rolled `Object.hasOwn`. The registrar's third
 * clause, that the pair be GRANTED, is not restated: an entity-CRUD emission exists only for a
 * granted verb, so a pair that reaches this filter is granted by construction.
 */
export function aliasedRecordPairs(contract: ContractShape): AliasedRecordPair[] {
    const pairs: AliasedRecordPair[] = [];
    // An action a transition names with `as` is exposed as the tool of its name, beside the declared ones.
    const derived = actionsOfTransitions(contract);
    for (const action of [...(contract.actions ?? []), ...derived]) {
        if (action.expose_as_mcp_tool !== true) continue;
        const verb = asActionVerb(action.type);
        if (verb === undefined) continue;
        // ONE ROW PER ACTION, NOT PER PAIR, AND THAT IS THE SECOND VERSION OF THIS FUNCTION.
        // The first returned a `Map` keyed by the pair, so TWO exposed actions covering one
        // `(entity, verb)` kept only the LAST — and the registrar builds `actionAliases` as an
        // ARRAY and registers BOTH. Measured: with a self-named alias and a second one on the same
        // pair, the overwritten name left the census entirely and the contract was ACCEPTED, while
        // `registerActionAliasTools` still registered it beside the state-machine tool of the same
        // name. A key that collapses rows is the wrong shape for a census whose whole job is to
        // count what is registered.
        pairs.push({ entity: action.entity, verb, alias_name: action.name });
    }
    // SORTED, like the `transitions` array it rides beside in the catalog. Two builds over one
    // contract that differ by row order alone are spurious churn in any snapshot or hash of it —
    // and so are two HOSTS: code-unit order, never the host's collation.
    return pairs.sort((a, b) => compareCodeUnits(a.entity, b.entity)
        || compareCodeUnits(a.verb, b.verb)
        || compareCodeUnits(a.alias_name, b.alias_name));
}

/** The alias names replacing each `(entity, verb)`'s generic tool — the walk's withheld map. */
export function aliasNamesByPair(pairs: readonly AliasedRecordPair[]): Map<string, string[]> {
    const byPair = new Map<string, string[]>();
    for (const pair of pairs) {
        const key = pairKey(pair.entity, pair.verb);
        const names = byPair.get(key);
        if (names) names.push(pair.alias_name); else byPair.set(key, [pair.alias_name]);
    }
    return byPair;
}

/**
 * WHICH VERBS EACH ENTITY GRANTS, keyed the way the on-path spells it. A statement is either the
 * bare verb (`create`) or the attenuated single-key map (`{ update: { fields: { kind: only, only: [{ field: ... }] } } }`), and
 * both forms grant the verb — the qualifier narrows the fields, never the existence of the tool.
 */
function recordGrantsByEntity(contract: ContractShape): Map<string, Set<string>> {
    const grantedVerbs = new Map<string, Set<string>>();
    for (const roleEntry of contract.authorization ?? []) {
        for (const grant of roleEntry.grants ?? []) {
            // THE CANONICAL ON-PATH VOCABULARY, NOT A FOURTH SPELLING OF IT. `classifyOnPath`
            // tests the CONFIG sections first, which is what makes `channels/keys` the
            // section rather than a channel named `keys` — a hazard a
            // `startsWith('records/')` written here would not know about the day a config
            // section is added under an operational prefix. `onPathName` strips it and rejects a
            // bare root. Re-spelling either in this file is the defect its own header censuses.
            if (classifyOnPath(grant.on) !== 'records') continue;
            const entityName = onPathName(grant.on);
            if (entityName === undefined) continue;
            let verbs = grantedVerbs.get(entityName);
            if (!verbs) { verbs = new Set<string>(); grantedVerbs.set(entityName, verbs); }
            // NOT `statementAction`, AND THAT IS A DECISION. It answers "which ONE action does
            // this statement name?" by reading `Object.keys(s)[0]` — right for a statement the
            // schema has already accepted, since the grammar admits exactly one. This function
            // answers a different question: which names are TAKEN. Under-reserving is the failure
            // mode that matters (it is what lets the alias-shadowing rule miss a shadow), and
            // `composedToolNames` is exported from the authoring barrel to callers who have not
            // been through `SystemContractSchema`. So every key is read, and `null` is skipped
            // rather than handed to `Object.keys` — measured: `statementAction(null)` throws a
            // raw TypeError where every other seam here produces a `ValidationError`.
            for (const statement of grant.actions ?? []) {
                if (typeof statement === 'string') { verbs.add(statement); continue; }
                if (typeof statement !== 'object' || statement === null) continue;
                for (const key of Object.keys(statement)) verbs.add(key);
            }
        }
    }
    return grantedVerbs;
}

interface ComposedTool {
    /** The MCP name this declaration composes. */
    readonly name: string;
    /** Machine-shaped emitter id, which is what a collision report pairs — `entity-crud:orders`. */
    readonly source: string;
    /** Prose for a refusal an author has to act on — ``the `list` tool for entity `orders` ``. */
    readonly label: string;
}

/**
 * ONE WALK, TWO CONSUMERS — the composition itself, stated once.
 *
 * Shadowing needs `name -> prose label` (what an action alias may not shadow) and collisions need
 * `{name, source}` (what a collision report pairs). Those are two READINGS of one composition: the
 * granted record verbs and the state-machine pair, over the same entities, under the same
 * conditions. Written as two walks — which is how they were first written, in this file, by the
 * change that centralised the vocabulary — they are two seams answering one question, and a rule
 * corrected in one would go on being wrong in the other. That is the census at the top of this
 * file, arriving inside the file that removes it.
 *
 * The two exported functions below are projections of this generator and hold nothing of their
 * own except the fixed families, which only one of them reserves.
 *
 * ══ IT READS `authorization`, AND THE FIRST TWO DRAFTS DID NOT ══════════════════════════════
 *
 * Draft one reserved all five verbs for every entity. That was wider than the registrar, which
 * gates each record tool on the verbs the entity actually grants — so it would have refused
 * contracts that publish today. A security review measured it.
 *
 * Draft two "fixed" that by reading `entity.policies`. THAT KEY DOES NOT EXIST: the authoring
 * `EntitySchema` is `.strict()` and carries name/fields/display_field/
 * checks/default_sort. Record grants live at the `authorization` root, as
 * `{ role, grants: [{ on: 'records/<entity>', actions: [...] }] }`. So `declared` was always
 * empty and the record half of that rule NEVER FIRED — an over-reservation turned into a no-op,
 * with a test suite that fabricated the missing key with `as never` and passed. A code review
 * caught it by running the shipped validator against a real contract, which is what neither draft
 * did.
 *
 * The lesson is in the signature: it takes the CONTRACT, not a shape a caller assembles, so there
 * is nothing for a caller to get wrong on its behalf.
 */
function* walkComposedTools(contract: ContractShape, withheld: ReadonlyMap<string, string[]>): Generator<ComposedTool> {
    const grantedVerbs = recordGrantsByEntity(contract);
    const entities = contract.entities ?? [];
    // BOTH FAMILIES IN THE ORDER THE PROJECTION EMITS THEM — every entity's CRUD first, then every
    // transition surface. Not cosmetic: a collision report names its sources FIRST-SEEN then
    // second, and the refusal tells the author to rename "the second one". Interleaving per entity
    // made that advice depend on DECLARATION ORDER — list the sibling entity first and the same
    // contract was refused advising a rename of the transition surface (a state field, far more
    // invasive) while the projection-side message for the identical collision named them the other
    // way round. One collision, one remediation, whichever end reports it.
    for (const entity of entities) {
        // ONLY THE VERBS THE ENTITY GRANTS, which is the rule the registrar uses:
        // `EntityToolGenerator.registerEntityTools` gates each record tool on `actionSet.has(verb)`
        // and that set is built from the entity's granted actions. Reserving a verb nothing
        // registers refuses a contract that publishes today.
        const granted = grantedVerbs.get(entity.name) ?? new Set<string>();
        for (const verb of ENTITY_ACTIONS) {
            if (!granted.has(verb)) continue;
            // AN ALIAS REPLACES THE GENERIC — IT DOES NOT DELETE IT. `withheld` is empty
            // for the reservation reading below and the alias map for the collision one; the two
            // questions differ, and that difference is stated at each caller rather than guessed.
            //
            // THE ALIAS NAME IS EMITTED IN THE GENERIC'S PLACE, and dropping the pair instead was
            // a hole this change opened and a security review found. `validateActionSurface`
            // EXEMPTS an action named after the generic it replaces — `update_orders` covering
            // `(orders, update)` registers once, so refusing it would reject a legal contract. So
            // an action may legally be called `list_aa_b_pending_approval_requests`; withhold
            // the pair and emit nothing, and that name vanishes from the collision census while
            // `registerActionAliasTools` still registers it — beside the state-machine tool of the
            // same name. Duplicate `server.registerTool`, the SDK throws, and the tenant's whole
            // MCP surface fails to build: exactly the blast radius the collision check removes.
            //
            // Emitting the alias name keeps the census equal to what is REGISTERED. Where the
            // alias is self-named the emitted string is unchanged and this behaves as before the
            // exemption; where it differs, the generic stops being counted and the alias starts,
            // which is also what the registrar does.
            const aliasNames = withheld.get(pairKey(entity.name, verb));
            if (aliasNames !== undefined) {
                // EVERY alias on the pair, because the registrar registers every one of them.
                for (const aliasName of aliasNames) {
                    yield {
                        name: aliasName,
                        source: actionAliasSource(aliasName),
                        // `label` is required by `ComposedTool` and unread on this branch: only
                        // `composedToolNames` reads labels, and it passes an EMPTY withheld map by
                        // design (see below), so this branch is unreachable from there. Stated
                        // rather than faked, because a plausible sentence nobody can ever see is
                        // how a reader comes to believe a refusal carries it.
                        label: `the \`${aliasName}\` action tool`,
                    };
                }
                continue;
            }
            yield {
                name: recordToolName(entity.name, verb),
                source: `entity-crud:${entity.name}`,
                label: `the \`${verb}\` tool for entity \`${entity.name}\``,
            };
        }
    }
    for (const entity of entities) {
        for (const field of entity.fields ?? []) {
            if (!Array.isArray(field.transitions) || field.transitions.length === 0) continue;
            const pair = stateMachineToolNames(entity.name, field.name);
            const source = `state-machine:${entity.name}.${field.name}`;
            const label = `a state-machine tool for \`${entity.name}.${field.name}\``;
            for (const name of [pair.request, pair.listPending]) yield { name, source, label };
        }
    }
}

/**
 * Every tool name a contract's own declarations compose, plus the fixed families — the exact set
 * an exposed action name may not shadow. The composition is `walkComposedTools`; what is
 * stated here is the label reading and the fixed families, which the collision half does not
 * reserve and says why.
 */
export function composedToolNames(contract: ContractShape): Map<string, string> {
    const names = new Map<string, string>();
    // NO ALIAS EXEMPTION ON THIS READING, DELIBERATELY. This reading asks what an action alias may
    // not shadow, and withholding depends on the alias set — an alias would then license its own
    // name, which is circular. Reserving a name nothing registers only ever REFUSES more, and the
    // conservative direction is the safe one for a rule about shadowing.
    for (const { name, label } of walkComposedTools(contract, new Map())) names.set(name, label);
    // THE FIXED FAMILIES LAST, AND THEY WIN THE LABEL. `Map.set` overwrites, and a composed name
    // can equal a fixed one — an entity called `flow_instance` composes `get_flow_instance`. The
    // refusal fires either way because the KEY is what it reads, but the message should name the
    // family the author CANNOT rename: platform surface is not negotiable, their entity name is.
    for (const name of WORKFLOW_TOOL_NAMES) names.set(name, 'a workflow tool');
    for (const name of MANAGEMENT_TOOL_NAMES) names.set(name, 'a runtime-management tool');
    for (const name of DIRECT_TRANSPORT_TOOL_NAMES) names.set(name, 'a tool of the direct transport');
    return names;
}

/** One tool name and what emitted it, which is the pair a collision report has to name. */
export interface ToolNameEmission {
    readonly name: string;
    readonly source: string;
}

export interface ToolNameCollision {
    readonly name: string;
    readonly sources: readonly [string, string];
}

/**
 * THE COLLISION RULE, STATED ONCE.
 *
 * Two sources emitting one MCP name is a conflict: the flat namespace has no room for both, and
 * whichever registrar runs second either throws or silently loses. The rule was written inside
 * `TenantToolCatalogSchema`'s `superRefine`, which runs at PROJECTION — against whoever reads
 * next, not against the author who published. Moving the CALL to the publish path needed the rule
 * to be callable from both, and a second implementation at the parser would have been the same
 * defect, one level up: two seams answering "do these names collide?".
 *
 * It takes EMISSIONS rather than a contract or a catalogue, because those are the two shapes that
 * differ. What each seam composes is its own; what counts as a collision is not.
 */
export function toolNameCollisions(emissions: Iterable<ToolNameEmission>): ToolNameCollision[] {
    const seen = new Map<string, string>();
    const collisions = new Map<string, ToolNameCollision>();
    for (const { name, source } of emissions) {
        const prior = seen.get(name);
        if (prior === undefined) {
            seen.set(name, source);
            continue;
        }
        // ONE RECORD PER COLLIDING NAME, not one per repeat. A name emitted k times used to
        // produce k-1 records, every one of them pairing the same first source — so three
        // entities sharing a name handed the author the identical 300-character paragraph twice
        // in one refusal. The FIRST pair is kept because it is the one whose sources differ
        // earliest; a later repeat adds no information the author does not already have.
        if (!collisions.has(name)) collisions.set(name, { name, sources: [prior, source] });
    }
    return [...collisions.values()];
}

/**
 * What a CONTRACT composes, as emissions — the publish-time half of the collision check.
 *
 * Deliberately the same two families the projection-time check covers: entity-CRUD and
 * state-machine. The fixed workflow/management names are NOT here, and that is not an oversight —
 * an entity name that would shadow one is refused by `EntitySchema` itself
 * (`ENTITY_NAMES_A_TOOL_NAME_CLAIMS`), and an ACTION name that would is refused by
 * `validateActionSurface`. Three rules, three seams, none of them this one.
 */
export function composedToolEmissions(contract: ContractShape): ToolNameEmission[] {
    // ONE ARRAY, AND AN ARRAY RATHER THAN THE GENERATOR — both halves were review findings, in
    // opposite directions, and this is the shape that answers both.
    //
    // It first spread the generator and then `.map`ped it into fresh `{name, source}` objects,
    // which allocated twice per tool name to discard a `label` the rule already ignores.
    // Returning the GENERATOR removed that and introduced something worse: a generator is
    // SINGLE-USE, while `Iterable` promises re-iterability by convention. Measured on the built
    // dist with a colliding contract as the witness — first spread 5 emissions, second spread 0, and
    // `toolNameCollisions` over the consumed value reported NO COLLISIONS for a colliding
    // contract. Today's one call site consumes it once; the whole point of an exported helper is
    // the next one.
    //
    // `ComposedTool` is structurally a `ToolNameEmission`, so the spread needs no rebuild.
    return [...walkComposedTools(contract, aliasNamesByPair(aliasedRecordPairs(contract)))];
}
