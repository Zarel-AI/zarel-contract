// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ A COLLIDING TOOL NAME IS REFUSED AT PUBLISH ══════════════════════════════════════════════
 *
 * The check existed and worked, and ran against the wrong party. `TenantToolCatalogSchema`'s
 * collision `superRefine` is reached only from `contractToToolCatalog`, whose only caller is
 * `buildToolCatalogProjection` — so a contract whose composed tool names collide was ACCEPTED at
 * publish, stored, and refused later, at projection, against whoever read next.
 * `ToolCatalogProjectionError` then fails the WHOLE tool surface for that tenant, not the
 * colliding tool: the same blast radius already fixed at registration, relocated.
 *
 * ══ THE WITNESS, WHICH IS NOT HYPOTHETICAL ══════════════════════════════════════════════════
 *
 * `list` is a record verb and `list_<entity>_<field>_pending_approval_requests` is a
 * state-machine name, so the two families overlap:
 *
 *   state machine on `a.b`                                  list_a_b_pending_approval_requests
 *   record `list` on entity `a_b_pending_approval_requests` list_a_b_pending_approval_requests
 *
 * `a_b_pending_approval_requests` is 31 characters, lowercase, starts with a letter and has no
 * `__` — `EntityNameSchema` accepts it. The author got a 2xx.
 *
 * ══ WHAT THIS FILE IS, AND WHAT IT IS NOT ═══════════════════════════════════════════════════
 *
 * It is a CALLER. The rule is `toolNameCollisions`, stated once beside the vocabulary it reads;
 * the emissions come from `composedToolEmissions`, which composes the same two families from the
 * contract. A second implementation here would repeat, one level up, the drift between two seams
 * that this file exists to close.
 *
 * It does NOT cover the fixed workflow/management families or action aliases. Those have their
 * own seams — `EntitySchema`'s `ENTITY_NAMES_A_TOOL_NAME_CLAIMS` for an entity name that shadows
 * one, and `validateActionSurface` for an alias that does. The projection-time check has
 * the same scope, which is what keeps the two ends comparable.
 *
 * ══ IT READS THE SUBMITTED DOCUMENT, AND THAT IS NOW ITS WHOLE JOB ══════════════════════════
 *
 * This function checks the DOCUMENT IN HAND. That is exactly right for a self-contained
 * contract — a CLI validation, an assistant stage, a fixture — and it was never enough for a
 * publish, which stores something else. Three doors sat between the two:
 *
 *   1. `upsert` PRESERVES what a fragment omits, and it is the default mode. With entity `aa`
 *      and its transitions on `b` already stored, a fragment declaring only
 *      `aa_b_pending_approval_requests` with `list` granted validates CLEAN here and collides
 *      once merged. The widest door.
 *   2. IT RAN BEFORE THE SEAM NARROWED THE DOCUMENT. `contributedDeclarationRefusals` refuses a
 *      contributed declaration the document names, so a declaration that never
 *      reaches storage could still trigger this refusal — a 4xx on a publish that would have been
 *      clean. Note the polarity: door 2 is a FALSE refusal, and no ADDITIONAL check can remove
 *      one, which is why the publish path had to STOP asking this function rather than gain a
 *      second opinion.
 *
 *      THIS DOOR WAS ATTRIBUTED TO `applyCeiling`, AND THE CODE DISAGREES.
 *      `stripAuthorizationCeiling` governs `config` on-paths and runtime resources only — records,
 *      llm-service and flow grants "are NEVER stripped", per its own header, and `verdict()` is
 *      called on no other kind — so a `records/<entity>` grant reaches storage as authored and
 *      the ceiling cannot produce this refusal. Measured: the door is
 *      real, its stated cause is not.
 *   3. THE CAPABILITY LAYER WAS INVISIBLE. `composeContract` unions contributed entities with
 *      the tenant's, so a name colliding only ACROSS the two layers published clean.
 *
 * All three wanted the one thing this seam cannot have — the contract as it will actually be
 * STORED AND COMPOSED. `composeContract` lives in `tenant-context`, a Layer-2 runtime package a
 * Layer-0 parser cannot import, so it was never going to be reachable from here.
 *
 * ══ SO THE PUBLISH PATH STOPPED ASKING THIS FUNCTION ════════════════════════════════════════
 *
 * `ContractImportService` re-reads the tenant's effective contract INSIDE the import
 * transaction, AFTER the write, and runs the same `toolNameCollisions` over it
 * (`EffectiveContractPort`). A collision rolls that transaction back into the same 422,
 * carrying the same prose — `describeToolNameCollision`, exported below for exactly that caller,
 * because a second wording of one refusal is this file's own defect one level up.
 *
 * Exact by construction: it reads what will actually be STORED, so doors 1 and 3 cannot exist,
 * and it reads that AFTER `contributedDeclarationRefusals` has run, so door 2 cannot either. (Not
 * "after the ceiling" — see the correction under door 2 above; the ceiling was never what opened
 * it.)
 *
 * `validateContract(contract, { effectiveContractRules: 'deferred' })` is how the publish path says
 * so, and DEFERRED is not DROPPED: the import seam passes it only when that port is wired, so a
 * composition root that forgets the port keeps this check instead of losing both. Fewer checks
 * than before this option existed is the one outcome the option must not be able to produce.
 *
 * ══ THE GUARD IS RETAINED, AND THIS IS THE SENTENCE THAT SAYS SO ════════════════════════════
 *
 * `TenantToolCatalogSchema`'s `superRefine` stays exactly where it was and runs on the COMPOSED
 * contract. This narrows what reaches it; it REPLACES NOTHING. A later reader deleting that
 * projection check as redundant would reopen every door above at once.
 *
 * ══ THE DUPLICATE-DECLARATION CASE IS GONE ══════════════════════════════════════════════════
 *
 * This rule used to be the first thing that noticed two entities sharing a name, and carried a
 * second remediation for it. The authoring collections now refuse a repeated `name` themselves,
 * so that document never reaches here. See `describeToolNameCollision`.
 *
 * ══ AND NEITHER END KNOWS ABOUT THE ALIAS EXEMPTION ═════════════════════════════════════════
 *
 * The registrar withholds the generic `<verb>_<entity>` when an exposed action alias covers the
 * pair, so a withheld generic cannot collide with anything. Both seams emit it anyway — this one
 * from the granted verbs, the projection's from `entity.actions`. Deliberately NOT fixed on one
 * side: honouring it here alone would make a contract publish clean and die at projection, which
 * is the same disagreement between publish and projection, from the other direction. Both ends
 * or neither.
 */

import { declared, InfrastructureError, ValidationError } from '@zarel-ai/core';
import { composedToolEmissions, isActionAliasSource, toolNameCollisions, type ToolNameCollision } from '../schemas/mcp-tool-names.js';
import type { SystemContract } from './contract-schema.js';

/**
 * ONE SOURCE TWICE WAS A CASE THIS FUNCTION HANDLED, AND THE SHAPE HAS SINCE BEEN REMOVED.
 *
 * It carried a second message for a name emitted twice by the SAME source, because "rename the
 * entity that produces the second one" is actively wrong when the second one is that same entity
 * declared twice — and `main` accepted two entities both named `orders`, so this rule was what
 * first noticed. The uniqueness rule now sits where it belongs, on the collections themselves,
 * and that branch became unreachable rather than merely unlikely.
 *
 * UNREACHABLE BY CONSTRUCTION, not by inspection of today's contracts. A source is
 * `entity-crud:<entity>` or `state-machine:<entity>.<field>`; within one of those, the names come
 * from distinct verb prefixes and three distinct templates, so one source cannot repeat a name.
 * Two sources can only share a string if two entities share a name, or two fields of one entity
 * do — and `uniqueNames` now refuses both, before a `SystemContract` exists for this function to
 * be handed. `toolNameCollisions` keeps reporting same-source repeats: it is exported, it takes
 * arbitrary emissions, and what a shared rule sees is not this caller's to narrow.
 */
/**
 * WHAT TO RENAME DEPENDS ON WHAT EMITTED IT, and a fixed sentence got that wrong the moment a
 * third emitter class was added. `action-alias:` collisions were told to "rename the entity, the
 * field, or the transition surface", which sends the author to rename a state field — invasive,
 * and it renames a published tool surface — when the fix is to rename the action.
 */
function remediationFor(source: string): string {
    if (isActionAliasSource(source)) return 'rename that action';
    if (source.startsWith('state-machine:')) return 'rename the entity or the field whose transitions emit it';
    return 'rename that entity';
}

/**
 * EXPORTED for the publish-time caller, which runs the same rule over the EFFECTIVE
 * contract and has to refuse in the same words. It is prose over a `ToolNameCollision` and
 * touches no contract, so both ends share it without either importing the other.
 */
export function describeToolNameCollision(c: ToolNameCollision): string {
    // THE REMOVED CASE, ASSERTED RATHER THAN ASSUMED. The argument for deleting it is that
    // `uniqueNames` refuses two entities (or two fields of one entity) sharing a name, so one
    // source cannot repeat a tool name — but that holds for a `SystemContract` the SCHEMA
    // produced, and this function and `validateContract` are both exported to callers who may
    // assemble one from DB rows or a per-section merge instead. If such a caller ever arrives,
    // the surviving sentence would read `emitted by two sources — entity-crud:orders and
    // entity-crud:orders`, which is self-contradictory and tells the author to rename a name
    // that is already correct. Failing loudly is what keeps a dead branch dead.
    //
    // THAT CALLER SET HAS WIDENED, NOT NARROWED: `ContractImportService` now runs this
    // rule over the tenant's stored rows composed with the capability layer, which is exactly a
    // `SystemContract` the schema did not produce. The throw is the right answer there too — a
    // same-source repeat in composed storage is a bug in the composition, not something to tell
    // an author to rename.
    if (c.sources[0] === c.sources[1]) {
        // An InfrastructureError, not a ValidationError: no author can fix it, so it answers as the
        // platform's fault, and in our own class its words survive.
        throw new InfrastructureError(
            'A tool name was emitted twice by one source. That is only reachable for a SystemContract that did not come through SystemContractSchema, whose `uniqueNames` rules make it impossible. Parse the contract before validating its tool names.',
            { tool: declared(c.name), source: declared(c.sources[0]) },
        );
    }
    return `Tool name '${c.name}' violates rule "unique-tool-name": it is emitted by two sources — `
        + `${c.sources[0]} and ${c.sources[1]}. The MCP namespace is flat, so only one of them can `
        + 'be registered and the tenant\'s whole tool surface fails to build. To keep '
        + `${c.sources[0]}, ${remediationFor(c.sources[1])}; to keep ${c.sources[1]}, `
        + `${remediationFor(c.sources[0])}.`;
}

/**
 * The same refusal, for the caller that checked the EFFECTIVE contract.
 *
 * ONE HOME FOR THE PROSE. `describeToolNameCollision` was exported so the publish path would not
 * write a second wording of this refusal; a publish-specific preamble composed at the call site
 * would have reintroduced exactly that, one package away from the vocabulary it describes, where
 * later edits to the wording would not find it.
 *
 * THE PREAMBLE IS EMITTED ONCE, not per name. It says which contract collided, and that is a
 * property of the publish, not of any one collision — repeating it per name would restore at
 * name-granularity the repetition `toolNameCollisions`' one-record-per-name dedup removes.
 *
 * It is needed at all because `describeToolNameCollision` tells the author to rename one of two
 * sources, and for door 1 NEITHER source appears in the document they sent. Advice to rename
 * something you cannot see is worse than no advice.
 */
export function describeEffectiveContractCollisions(
    collisions: ReadonlyArray<ToolNameCollision>,
): string[] {
    if (collisions.length === 0) return [];
    return [
        'This publish would store a contract whose MCP tool names collide. The collision is in '
        + 'the contract AS IT WOULD BE STORED — the rows this publish preserves, plus what the '
        + 'capability layer contributes — so a source named below need not appear in the document '
        + 'you sent.',
        ...collisions.map(describeToolNameCollision),
    ];
}

export function validateToolNameCollisions(contract: SystemContract): void {
    const collisions = toolNameCollisions(composedToolEmissions(contract));
    if (collisions.length === 0) return;

    throw new ValidationError(collisions.map(describeToolNameCollision));
}
