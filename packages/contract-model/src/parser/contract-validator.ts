// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Contract Cross-Validation (extracted from ContractParser.parse)
 *
 * Pure functions that validate cross-entity references, state machine
 * consistency and action entity references.
 */

import { ValidationError } from '@zarel-ai/core';
import { classifyOnPath, iterateGrants, type AuthorizationConfig } from '../domain/types/authorization.js';
import { get, type FieldTypeName } from '../field-types/index.js';
import type { SystemContract } from './contract-schema.js';
import { PSEUDO_ROLE_NAMES } from './reserved-roles.js';
import {
    CrossRootReferenceCollector,
    PATH_IS_THE_COORDINATE,
    reportStructuralThenUnresolved,
} from './reference-error.js';
import {
    validateFlowStepActionRefs,
    validateCreateStepsStateNoOwner,
    validateCreateStepsStateNoLaterState,
    validateCapabilityNames,
    validateCapabilitySchemaRefs,
    validateCapabilityUsage,
    validateEventDefinitions,
    validateFlowDAGs,
    validateFlowStepCapabilities,
    validateHeadlessFlowReachability,
    validateHeadlessFlowsCallNoLlm,
    validateTriggerPayloadReads,
    validateValidationStepInputs,
    validateSchemaDerivations,
} from './contract-validator-flow.js';
import { validateActionDeclarations, validateActionSurface } from './contract-validator-action-surface.js';
import { validateToolNameCollisions } from './contract-validator-tool-names.js';
import { validateConfirmGuardHygiene, type ConfirmGuardShape } from './contract-validator-confirm-guards.js';
import { validateExternalToolCapabilities } from './contract-validator-external-tool.js';
import { validateHeadlessFlowConfirms } from './contract-validator-headless-confirm.js';
import { validateRecordConditions } from './contract-validator-record-condition.js';
import { checkActionHygiene, type ActionHygieneWarning } from './contract-validator-action-hygiene.js';
import { checkCheckHygiene, type CheckHygieneWarning } from './contract-validator-check-hygiene.js';
import { checkReadListGovernance, type ReadListGovernanceWarning } from './contract-validator-readlist-governance.js';
import { validateOptionsFrom } from './resolve-field-options.js';
import { mcpToolInputReferenceViolations } from './mcp-server-validators.js';
import { validateComputedFieldDisclosure } from './contract-validator-computed-disclosure.js';
import { validateWebhookPayloads } from './contract-validator-webhook-payload.js';
import { initialStateOf } from './field-value-domain.js';
import { validatePersonalData, validatePersonalFieldClassification } from './contract-validator-personal.js';
import { validateSyncedEntities } from './contract-validator-synced.js';
import { validateAvailability } from './contract-validator-availability.js';
import { validateSeedOwnedEntities } from './contract-validator-seed-owned.js';
import { validateFieldDefaults } from './contract-validator-field-defaults.js';
import { NO_CONTRIBUTED_NAMES, type ContributedNameSet } from './contributed-names.js';

export type ContractHygieneWarning = ActionHygieneWarning | CheckHygieneWarning | ReadListGovernanceWarning;
export {
    validateFlowStepActionRefs,
    validateCapabilityNames,
    validateCapabilitySchemaRefs,
    validateCapabilityUsage,
    validateEventDefinitions,
    eventRuleViolations,
    flowViolations,
    validateFlowDAGs,
    validateFlowStepCapabilities,
    validateHeadlessFlowReachability,
    validateSchemaDerivations,
} from './contract-validator-flow.js';
export type { EventRuleShape, FlowShape } from './contract-validator-flow.js';

/** One field, as the entity reference passes read it. */
export interface EntityReferenceField {
    readonly name: string;
    readonly type: string;
    readonly references?: string | undefined;
    readonly display_field?: string | undefined;
    readonly compute?: { readonly strategy: string } | undefined;
    /** The initial state of a field carrying `transitions`; the stored column is text. */
    readonly default?: unknown;
    readonly options?: ReadonlyArray<string> | undefined;
    readonly transitions?: ReadonlyArray<{
        readonly from: unknown;
        readonly to: unknown;
        /** The state's lifetime; the clock takes the transition as an assumable role the grants open it to. */
        readonly after?: { readonly span: string } | { readonly field: string; readonly unit: string } | undefined;
    }> | undefined;
}

/**
 * What the entity reference passes read — `references` targets, entity and field `display_field`,
 * `default_sort`, and `transitions[]`: the state machine their field's
 * `default` and `options` must admit — and nothing more. A parsed document (`SystemContract`) is one
 * as it stands; a stored contract becomes one through `storedContractShapeOf`, so the
 * contract a granular edit leaves the tenant holding is judged by these same passes, in these same
 * words.
 */
export interface EntityReferenceShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly display_field?: string | undefined;
        readonly default_sort?: ReadonlyArray<{ readonly field: string }> | undefined;
        readonly fields: ReadonlyArray<EntityReferenceField>;
    }>;
    readonly roles?: ReadonlyArray<{ readonly name: string; readonly assumable?: boolean | undefined }> | undefined;
}

/**
 * Every refusal the entity reference passes give `contract`, collected rather than thrown: the
 * publish runs them one by one inside `validateContract`, and a stored contract is judged by all of
 * them at once, so an edit that breaks two learns of both.
 */
export function entityReferenceViolations(contract: EntityReferenceShape): string[] {
    const errors: string[] = [];
    for (const pass of [validateReferenceTargets, validateDisplayFields, validateDefaultSorts, validateFieldTransitions]) {
        try {
            pass(contract);
        } catch (e) {
            if (!(e instanceof ValidationError)) throw e;
            errors.push(...e.errors);
        }
    }
    return errors;
}

/** `entities[].fields[].references` resolves into `entities`. */
export function validateReferenceTargets(contract: EntityReferenceShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): void {
    const entityNames = new Set([...contract.entities.map(e => e.name), ...contributed.entities]);
    const unresolved = new CrossRootReferenceCollector();
    contract.entities.forEach((entity, entityIndex) => {
        entity.fields.forEach((field, fieldIndex) => {
            if ((field.type !== 'reference' && field.type !== 'reference[]') || !field.references) return;
            unresolved.require(
                `entities[${entityIndex}].fields[${fieldIndex}].references`,
                field.references, 'entities', entityNames,
                `entity '${entity.name}', field '${field.name}'`,
            );
        });
    });
    unresolved.throwIfAny();
}

/**
 * A field's `options_from` reference resolves into this contract's own entities.
 *
 * Sibling of `validateReferenceTargets`, and deliberately separate: that one resolves a
 * reference to the RECORDS of another entity; this resolves a reference to another entity's
 * SCHEMA. Overloading `references:` with the second meaning was the alternative, and was
 * rejected — one key, one meaning.
 *
 * It lives at the CONTRACT level because `enum[]`'s per-field `DeclarationValidatable` sees
 * only the field: whether `plans` exists, and whether it declares any fields, are questions
 * about the document.
 */
export function validateOptionSources(contract: SystemContract): void {
    const errors: string[] = [];
    contract.entities.forEach((entity) => {
        entity.fields.forEach((field) => {
            const error = validateOptionsFrom(field, contract.entities);
            if (error) errors.push(`entity '${entity.name}': ${error}`);
        });
    });
    if (errors.length > 0) {
        throw new ValidationError(errors);
    }
}

// A `display_field` (entity-level or per-reference override) must name
// an existing, displayable scalar field on the correct entity. Derived from the
// field-type registry (NO inline field-type enumeration): a label
// may only point at a non-referential scalar, which rejects references (there is
// no recursive label resolution) and structured jsonb blobs (currency / address
// / geolocation / reference[]).
function isDisplayableScalarType(typeName: string): boolean {
    let meta;
    try {
        meta = get(typeName as FieldTypeName).meta;
    } catch {
        return false; // unknown type — not displayable
    }
    return !meta.referential && meta.storage !== 'jsonb';
}

export function validateDisplayFields(contract: EntityReferenceShape): void {
    const entitiesByName = new Map(contract.entities.map(e => [e.name, e]));
    const errors: string[] = [];

    const check = (
        targetEntity: EntityReferenceShape['entities'][number],
        fieldName: string,
        origin: string,
    ): void => {
        const target = targetEntity.fields.find(f => f.name === fieldName);
        if (!target) {
            errors.push(
                `${origin}: display_field '${fieldName}' does not exist on entity '${targetEntity.name}'.`,
            );
            return;
        }
        if (!isDisplayableScalarType(target.type)) {
            errors.push(
                `${origin}: display_field '${fieldName}' on entity '${targetEntity.name}' has non-displayable type ` +
                `'${target.type}' (must be a non-referential scalar — not a reference or a structured jsonb type).`,
            );
            return;
        }
        // A computed display field is the sanctioned way to compose a label. A read-strategy one is
        // judged by the computed-value authority, which this parser cannot reach: the expression
        // judgement (`computedDisplayFieldErrors`, expression-engine) admits it when the database can
        // compute it for every row, which is what the reference picker filters it by and the label
        // resolver reads, and refuses it with the reason otherwise.
    };

    for (const entity of contract.entities) {
        if (entity.display_field) {
            check(entity, entity.display_field, `Entity '${entity.name}'`);
        }
        for (const field of entity.fields) {
            if (field.display_field === undefined) continue;
            // Reference-target existence is validated by validateReferenceTargets;
            // only resolve here to locate the field to check (skip if the target is
            // unknown — that error is raised there).
            const targetEntity = field.references ? entitiesByName.get(field.references) : undefined;
            if (!targetEntity) continue;
            check(targetEntity, field.display_field, `Entity '${entity.name}', field '${field.name}'`);
        }
    }

    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * The columns every record row carries outside `data`, which the list query orders by directly.
 * A `default_sort` may name them without the entity declaring them.
 */
const RECORD_COLUMNS_A_LIST_ORDERS_BY: ReadonlySet<string> = new Set(['created_at', 'updated_at']);

/**
 * Every `default_sort` entry names something a list can actually order by. Three ways it
 * cannot, each a declaration that would publish and then take no effect:
 *
 *   - a field the entity does not declare: the read is `data->>'x'`, NULL on every row;
 *   - a json-backed type (derived from the registry's `backing`, never enumerated here): the order
 *     is the text of a JSON document, which is not an order of the values;
 *   - a read-strategy computed field: it is derived above the store, so the store never sees it.
 */
export function validateDefaultSorts(contract: EntityReferenceShape): void {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        for (const { field: fieldName } of entity.default_sort ?? []) {
            if (RECORD_COLUMNS_A_LIST_ORDERS_BY.has(fieldName)) continue;
            const origin = `Entity '${entity.name}': default_sort field '${fieldName}'`;
            const field = entity.fields.find((f) => f.name === fieldName);
            if (!field) {
                errors.push(
                    `${origin} does not exist on the entity. Name a declared field, or ` +
                    `${[...RECORD_COLUMNS_A_LIST_ORDERS_BY].join(' / ')}.`,
                );
                continue;
            }
            if (get(field.type as FieldTypeName).meta.backing === 'json') {
                errors.push(`${origin} has type '${field.type}', which is stored as a JSON document and has no order.`);
                continue;
            }
            if (field.compute && field.compute.strategy !== 'write') {
                errors.push(
                    `${origin} is a read-strategy computed field. It is not stored, so a list cannot order by it; ` +
                    'use compute strategy \'write\' to materialize it.',
                );
            }
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * A field carrying `transitions` is a state machine a record can enter: it declares its initial
 * state as `default`, that state leaves by some transition, and an `enum` field's states are its
 * `options`.
 *
 * Judged by the document AND by the stored contract. A publish runs it over the
 * document whatever `effectiveContractRules` says, because a field's state machine is the field's
 * own and a fragment cannot be wrong about it; the stored contract runs it again
 * ({@link entityReferenceViolations}), because a granular `DELETE` of one transition — the transition
 * leaving the default — writes a field no document check ever sees.
 */
export function validateTransitionStructure(contract: EntityReferenceShape): void {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        for (const field of entity.fields) {
            const error = transitionStructureError(entity.name, field);
            if (error !== undefined) errors.push(error);
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * The first structural defect of one field's state machine, or `undefined`. First-fail within the
 * field, because each check presumes the one before it; across fields every defect is reported, so
 * a stored contract holding two is refused naming both, not one edit at a time.
 */
function transitionStructureError(entityName: string, field: EntityReferenceField): string | undefined {
    // Validate field-level transitions (any field type)
    if (!field.transitions?.length) return undefined;
    const at = `Entity '${entityName}', field '${field.name}'`;

    // Validate default value exists (required for initial state)
    if (field.default === null || field.default === undefined) {
        return `${at}: fields with transitions must have a default value (initial state)`;
    }
    const initial = initialStateOf(field.default);

    // Validate default is reachable (appears in at least one 'from' transition)
    const fromStates = new Set(field.transitions.map(t => String(t.from)));
    if (!fromStates.has(initial)) {
        return `${at}: default value '${initial}' must appear as 'from' in at least one transition (unreachable initial state)`;
    }

    // Validate enum transitions against the declared `options`. The marker below is the
    // sanctioned exclusion: enum state-machine TRANSITION
    // validation is intrinsically about `enum` — a distinct concept from a stored VALUE, not
    // a faculty another type could have — so it stays here, not a capability.
    if (field.type === 'enum') { // field-type:concrete — enum transition-structural
        const validStates = new Set(field.options ?? []);
        if (!validStates.has(initial)) {
            return `${at}: default '${initial}' is not a valid option`;
        }
        for (const t of field.transitions) {
            if (!validStates.has(String(t.from))) {
                return `${at}: transition from '${String(t.from)}' is not a valid option`;
            }
            if (!validStates.has(String(t.to))) {
                return `${at}: transition to '${String(t.to)}' is not a valid option`;
            }
        }
    }
    return undefined;
}

export function validateFieldTransitions(contract: EntityReferenceShape): void {
    validateTransitionStructure(contract);
    validateTimedTransitions(contract);
}

/**
 * A timed transition (`after:`) carries its lifetime on the record: `after.field` is a number field of the entity. WHO takes it is
 * judged beside the grants (`validateTimedTransitionsAreTaken`).
 */
export function validateTimedTransitions(contract: EntityReferenceShape): void {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        for (const field of entity.fields) {
            for (const t of field.transitions ?? []) {
                const lifetimeField = t.after !== undefined && 'field' in t.after ? t.after.field : undefined;
                if (lifetimeField !== undefined) {
                    // The lifetime the record carries: a number field of the same entity, other than the state itself.
                    const lifetime = entity.fields.find((f) => f.name === lifetimeField);
                    if (lifetime === undefined || lifetime.type !== 'number' || lifetime.name === field.name) {
                        errors.push(
                            `'${entity.name}.${field.name}' '${String(t.from)}' → '${String(t.to)}' has \`after.field\` '${lifetimeField}', which is not a \`number\` field of '${entity.name}': `
                            + 'the clock reads the lifetime from the record, so it must be a number the record holds',
                        );
                    }
                }
            }
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * What the root reference passes read — an action's `entity`, the roles a quota
 * caps — and nothing more. A parsed document
 * (`SystemContract`) is one as it stands; a stored contract becomes one through
 * `storedContractShapeOf`, so the contract a granular edit leaves the tenant holding is judged by
 * these same passes, in these same words.
 */
export interface RootReferenceShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly fields: ReadonlyArray<{
            readonly name: string;
            readonly type: string;
            readonly default?: unknown;
            readonly options?: ReadonlyArray<string> | undefined;
            readonly options_from?: string | undefined;
            readonly transitions?: ReadonlyArray<{ readonly to: unknown }> | undefined;
        }>;
    }>;
    readonly roles: ReadonlyArray<{ readonly name: string }>;
    readonly actions?: ReadonlyArray<{ readonly name: string; readonly entity: string }> | undefined;
    readonly schemas?: ReadonlyArray<{ readonly name: string }> | undefined;
    readonly quotas?: ReadonlyArray<{ readonly role: string }> | undefined;
}

/**
 * Every refusal the root reference passes give `contract`, collected rather than thrown, as
 * {@link entityReferenceViolations} collects its own.
 */
export function rootReferenceViolations(contract: RootReferenceShape): string[] {
    const errors: string[] = [];
    for (const pass of [
        validateActionReferences, validateQuotaRoles,
    ]) {
        try {
            pass(contract);
        } catch (e) {
            if (!(e instanceof ValidationError)) throw e;
            errors.push(...e.errors);
        }
    }
    return errors;
}

/** `actions[].entity` resolves into `entities`. */
export function validateActionReferences(contract: RootReferenceShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): void {
    if (!contract.actions) return;
    const entityNames = new Set([...contract.entities.map(e => e.name), ...contributed.entities]);
    const unresolved = new CrossRootReferenceCollector();
    contract.actions.forEach((action, index) => {
        unresolved.require(
            `actions[${index}].entity`, action.entity, 'entities', entityNames,
            `action '${action.name}'`,
        );
    });
    unresolved.throwIfAny();
}

/**
 * `quotas[].role` must name a declared role.
 *
 * This validation DID NOT EXIST at any seam before this one. Parse checked only
 * the role-name pattern and uniqueness, and the import seam inserted straight
 * through, so a quota could silently name a role that does not exist and simply
 * never bind to anything. Under a narrow reading this would have been
 * a ledger entry; the generic scope converts it into new validation.
 *
 * It is a genuine behaviour change — a contract that publishes today may be
 * rejected after — but only for contracts that were already wrong.
 *
 * Pseudo-roles are accepted: `public` is the anonymous principal and
 * capping it is the documented way to bound anonymous conversation, which is the
 * primary use of this section.
 */
export function validateQuotaRoles(contract: RootReferenceShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): void {
    if (!contract.quotas || contract.quotas.length === 0) return;
    const declared = new Set([...contract.roles.map((r) => r.name), ...contributed.roles, ...PSEUDO_ROLE_NAMES]);
    const unresolved = new CrossRootReferenceCollector();
    contract.quotas.forEach((quota, index) => {
        // A quota entry has no identity beyond the role it caps, and that role is
        // already the unresolved name in the message.
        unresolved.require(
            `quotas[${index}].role`, quota.role, 'roles', declared,
            PATH_IS_THE_COORDINATE,
        );
    });
    unresolved.throwIfAny();
}

/** What the `authorization:` passes read of a role and a grant, in a document and in a stored contract. */
export interface AuthorizationRolesShape {
    readonly roles: ReadonlyArray<{ readonly name: string; readonly auto_assign?: boolean | undefined }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

export function validateContractAuthorizationRoles(contract: AuthorizationRolesShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): void {
    if (!contract.authorization) return;

    const roleNames = new Set([...contract.roles.map((role) => role.name), ...contributed.roles]);
    const pseudoRoles = new Set<string>(PSEUDO_ROLE_NAMES);

    // `authorization[].role` resolves into `roles`. Addressed by
    // the AUTHORED index (the block is a list), which is
    // what the author edits; `iterateGrants` flattens that index away.
    //
    // Collected FIRST and reported through the shared ordering chokepoint, exactly
    // as in `validateFieldTransitions` — the pseudo-role rejection below is
    // first-fail, and without the chokepoint it would discard every reference the
    // walk had found in LATER statements.
    const unresolved = new CrossRootReferenceCollector();
    contract.authorization.forEach((statement, index) => {
        if (!statement.grants.some((g) => classifyOnPath(g.on) === 'config')) return;
        if (pseudoRoles.has(statement.role)) return;
        unresolved.require(
            `authorization[${index}].role`, statement.role, 'roles', roleNames,
            `grants on ${statement.grants.map((g) => `'${g.on}'`).join(', ')}`,
        );
    });

    // Config-mutation grants must name a declared tenant role — never a
    // pseudo-role. Operational roots (records/flows/llm/services/system) MAY use
    // `public`/`owner` pseudo-roles AND the tenant's owner role (e.g.
    // `admin`), which is bootstrap-seeded and a document need not declare in its
    // `roles:` — so their role-key membership is validated at the
    // import seam (where `ownerRoleNames` is known), not here at parse time.
    // A pseudo-role here is a CLOSED-SET rejection, not a failed resolution — it
    // names something that exists and is disallowed — so it leads the report, in
    // the leading class the ordering rule defines.
    reportStructuralThenUnresolved(unresolved, () => validateConfigGrantsNameNoPseudoRole(contract));
}

function validateConfigGrantsNameNoPseudoRole(contract: Pick<AuthorizationRolesShape, 'authorization'>): void {
    const pseudoRoles = new Set<string>(PSEUDO_ROLE_NAMES);
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'config') continue;
        if (pseudoRoles.has(grant.role)) {
            throw new ValidationError([
                `Contract authorization section '${grant.onPath}' must not use pseudo role '${grant.role}'. Use a declared tenant role instead.`,
            ]);
        }
    }
}

/**
 * The publish's `authorization:` passes over the contract a publication would leave the tenant
 * holding: a config grant naming no role, a role every person holds that approves a
 * section, a confirm guard nobody can satisfy. Each is a pair of declarations a granular edit writes
 * one half of, and a fragment may hold one half of, so neither sees the rule break.
 *
 * The owner role needs no exception. A stored contract's `roles` holds it beside the tenant's own
 * (`mapRoleRow`), so the stored config grants that name it resolve. A document's need not hold it,
 * which is why a document's operational grants are judged at the import seam.
 */
export function authorizationViolations(contract: AuthorizationRolesShape & ConfirmGuardShape): string[] {
    const errors: string[] = [];
    for (const pass of [validateContractAuthorizationRoles, validateAutoAssignedRolesApproveNothing]) {
        try {
            pass(contract);
        } catch (e) {
            if (!(e instanceof ValidationError)) throw e;
            errors.push(...e.errors);
        }
    }
    return [...errors, ...validateConfirmGuardHygiene(contract)];
}

/**
 * A role every person holds by declaration (`auto_assign`) may not approve a section of the
 * contract: granting a role that approves waits for that section's approvers, and a declaration
 * waits for no one, so the pair would make every person an approver. The runtime also leaves such a
 * role out of who holds it, whatever a fragment publish merged into the stored contract.
 */
export function validateAutoAssignedRolesApproveNothing(contract: AuthorizationRolesShape): void {
    if (!contract.authorization) return;
    const automatic = new Set(contract.roles.filter((role) => role.auto_assign === true).map((role) => role.name));
    if (automatic.size === 0) return;
    const errors: string[] = [];
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind === 'config' && grant.action === 'approve' && automatic.has(grant.role)) {
            errors.push(`Role '${grant.role}' is auto_assign and approves '${grant.onPath}': a role every person holds may not approve the contract.`);
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * WHO JUDGES THE RULES A PUBLISH OWES OVER THE CONTRACT AS STORED: MCP tool-name collisions,
 * read-computed field disclosure, the entity reference passes — a `references`
 * target, an entity or field `display_field`, a `default_sort` field, a grant's role —
 * and the root reference and flow-family passes that name another declaration: an action's
 * `entity`, a
 * quota's `role`, a capability's schema, a step's `capability` or `action`, the
 * owner a creating step states, an orphan capability, and the headless flows' reachability and
 * confirms — an exposed action's alias, which reads the tools the contract composes — and
 * the `authorization:` passes: a config grant's role, an automatic role that approves, and a
 * confirm guard nobody can satisfy.
 *
 * `'document'` (the default) checks the document in hand. Right for a self-contained contract:
 * a CLI validation, an assistant stage, a fixture — anything with no stored contract behind it.
 *
 * `'deferred'` says the CALLER judges them over the EFFECTIVE contract instead — stored rows
 * composed with the capability layer — and is passed by exactly one caller,
 * `ContractImportService.prepareAuthorizedImport`, for BOTH modes. `replace` is not exempt: the
 * effective check reads post-write state, so it is exact there too, and exempting it would leave
 * one publish mode answering a different question for no reason a reader could recover.
 *
 * It exists because the document check is not merely incomplete at publish but WRONG IN BOTH
 * DIRECTIONS: `upsert` preserves what a fragment omits (a collision, or a computed field and the
 * unnamed grant that discloses it, the document cannot see), and the stored contract can hold
 * what makes a refusal false — `contributedDeclarationRefusals` refuses a contributed
 * declaration after this runs, a stored grant can make a reader whole, and a fragment's `references`
 * can name an entity or a role only storage declares. A false refusal is not
 * fixable by adding a second check — only by not making the first one.
 *
 * ONE OPTION FOR EVERY SUCH RULE, because they move for one reason and to one place: a caller that
 * defers one and not another answers two questions about two different contracts. The structural
 * half of the transition pass is not one of them — a field's state machine is the field's own — so
 * it is judged on the document whatever the option says, and over the stored contract as well.
 *
 * A STRING UNION AND NOT A BOOLEAN, deliberately: `skipToolNameCollisions: true` reads as "this
 * publish is allowed to collide", which is the opposite of what it means. The checks are moved,
 * not relaxed, and the value has to say which end owns them.
 */
export interface ValidateContractOptions {
    readonly effectiveContractRules?: 'document' | 'deferred';
    /**
     * The names the installed capabilities contribute, which the offline validator is handed
     * because it cannot compose the bundles. Publish composes them, and passes none.
     */
    readonly contributedNames?: ContributedNameSet;
    /**
     * The tenant's STORED grants, for a caller judging a document that carries none: a
     * contract-assistant draft is delta-only, its `authorization:` holds only what a conversation staged,
     * so a confirm guard's role could never be found authorized and every draft of a contract with a guard
     * answered the same refusals before and after any change. Read ONLY by the confirm-guard pass, as a
     * publish judges it over the stored contract; the passes that resolve a grant's role against the
     * document's `roles` do not read it, because a document's roles need not hold the owner role the
     * stored grants name (`authorizationViolations`).
     */
    readonly storedAuthorization?: AuthorizationConfig;
}

export function validateContract(
    contract: SystemContract,
    options: ValidateContractOptions = {},
): ContractHygieneWarning[] {
    const contributed = options.contributedNames ?? NO_CONTRIBUTED_NAMES;
    // The entity reference passes name what another declaration must answer, so a publish judges
    // them over the contract as stored instead — see `ValidateContractOptions`. A field's
    // state machine is its own, so its structure is judged here either way.
    if (options.effectiveContractRules !== 'deferred') validateReferenceTargets(contract, contributed);
    // An external tool's `reference` argument names an entity too (ADR-0152 D5), deferred the same way.
    if (options.effectiveContractRules !== 'deferred') {
        const toolReferences = mcpToolInputReferenceViolations(contract);
        if (toolReferences.length > 0) throw new ValidationError(toolReferences);
    }
    validateOptionSources(contract);
    // A default is a value of its field's type; the field is its own, so it is judged here either way.
    validateFieldDefaults(contract);
    if (options.effectiveContractRules !== 'deferred') validateDisplayFields(contract);
    if (options.effectiveContractRules !== 'deferred') validateDefaultSorts(contract);
    // A field that identifies a person declares its classification, and only the document tells an absent
    // `personal` from a declared `false`, so this is judged here either way.
    validatePersonalFieldClassification(contract);
    // A `personal` field names its data subject and what reads it across the contract (ADR-0153), so a
    // publish judges it over the contract as stored, like the reference passes.
    if (options.effectiveContractRules !== 'deferred') validatePersonalData(contract);
    // A synced entity's truth is the external system's (ADR-0152 D6).
    if (options.effectiveContractRules !== 'deferred') validateSyncedEntities(contract);
    // A grant of `availability` needs the hours an exclusion's `within` states.
    if (options.effectiveContractRules !== 'deferred') validateAvailability(contract);
    // An entity the data file owns is written by no role.
    if (options.effectiveContractRules !== 'deferred') validateSeedOwnedEntities(contract);
    if (options.effectiveContractRules !== 'deferred') validateFieldTransitions(contract);
    else validateTransitionStructure(contract);
    if (options.effectiveContractRules !== 'deferred') validateActionReferences(contract, contributed);
    // A transition names the actions that may take it, and an update action writing a governed field is
    // named by one of its transitions: two roots, so a publish judges it over the stored contract.
    // A `when.record` names a stored field holding a person. Judged over the stored contract on a publish.
    if (options.effectiveContractRules !== 'deferred') validateRecordConditions(contract);
    // An exposed action's alias is judged against the tools the contract composes, which a fragment
    // does not hold whole, so a publish judges it over the contract as stored; each action's
    // own rules and its section's unique names are judged here either way.
    if (options.effectiveContractRules !== 'deferred') validateActionSurface(contract);
    else validateActionDeclarations(contract);
    // The collision the projection used to find is found here, but the publish path moved WHERE it
    // finds it. Everything else still gets it here, and a publish whose composition root has not
    // wired the effective check gets it here too — see `ValidateContractOptions`.
    if (options.effectiveContractRules !== 'deferred') validateToolNameCollisions(contract);
    // The root reference and flow-family passes that name another declaration are deferred the
    // same way; a flow's own step graph, a schema's own `required` and the uniqueness of a
    // section's names are the declaration's own, judged here either way and over the stored
    // contract as well.
    if (options.effectiveContractRules !== 'deferred') validateSchemaDerivations(contract, contributed);
    if (options.effectiveContractRules !== 'deferred') validateFlowStepActionRefs(contract);
    if (options.effectiveContractRules !== 'deferred') validateCapabilitySchemaRefs(contract);
    validateCapabilityNames(contract);
    if (options.effectiveContractRules !== 'deferred') validateFlowStepCapabilities(contract);
    if (options.effectiveContractRules !== 'deferred') validateCreateStepsStateNoOwner(contract);
    if (options.effectiveContractRules !== 'deferred') validateCreateStepsStateNoLaterState(contract);
    if (options.effectiveContractRules !== 'deferred') validateCapabilityUsage(contract);
    validateFlowDAGs(contract);
    validateEventDefinitions(contract, contributed);
    if (options.effectiveContractRules !== 'deferred') validateQuotaRoles(contract, contributed);
    if (options.effectiveContractRules !== 'deferred') validateHeadlessFlowReachability(contract);
    if (options.effectiveContractRules !== 'deferred') validateHeadlessFlowsCallNoLlm(contract);
    if (options.effectiveContractRules !== 'deferred') validateValidationStepInputs(contract);
    validateTriggerPayloadReads(contract);
    // A config grant may name a role only storage declares, and a fragment may hold one half of an
    // automatic role that approves. A pseudo-role is refused for what the grant itself says.
    if (options.effectiveContractRules !== 'deferred') validateContractAuthorizationRoles(contract, contributed);
    else validateConfigGrantsNameNoPseudoRole(contract);
    if (options.effectiveContractRules !== 'deferred') validateAutoAssignedRolesApproveNothing(contract);
    // A read-strategy field that reads rows some reader of its holder may not read is disclosed
    // only by name, in that reader's grant. A publish judges it over the contract as
    // stored instead — see `ValidateContractOptions`.
    if (options.effectiveContractRules !== 'deferred') validateComputedFieldDisclosure(contract);
    validateWebhookPayloads(contract);
    // A confirm guard nobody can satisfy wedges the
    // write it pauses. Hard error — an advisory would let the dead config ship.
    // Deferred like the rest: the grant that makes a confirm role whole may be only in storage.
    // Who decides a held write is a grant, so the stored grants a delta-only draft carries none of
    // are read by this check and the headless one below alike.
    const grantedContract = options.storedAuthorization === undefined
        ? contract
        : { ...contract, authorization: [...options.storedAuthorization, ...(contract.authorization ?? [])] };
    const confirmGuardErrors = options.effectiveContractRules !== 'deferred' ? validateConfirmGuardHygiene(grantedContract) : [];
    if (confirmGuardErrors.length > 0) {
        throw new ValidationError(confirmGuardErrors);
    }
    // A headless flow step that reaches a confirm fails every time it runs: nobody can be asked.
    const headlessConfirmErrors = options.effectiveContractRules !== 'deferred' ? validateHeadlessFlowConfirms(grantedContract) : [];
    if (headlessConfirmErrors.length > 0) {
        throw new ValidationError(headlessConfirmErrors);
    }
    // An `external_tool` step is called with nobody present: its server, its flow and its `on_unknown`
    // are judged here. Deferred like the rest: it reads servers, roles and grants together, and the
    // effective contract's judge runs it again over what is stored.
    const externalToolErrors = options.effectiveContractRules !== 'deferred' ? validateExternalToolCapabilities(contract) : [];
    if (externalToolErrors.length > 0) {
        throw new ValidationError(externalToolErrors);
    }
    // Soft warnings for action declarations that duplicate
    // entity-layer invariants, and for check-hygiene
    // (unguarded optional-field comparisons; create-only cross-field checks).
    // Returned to the caller; `contract-parser` logs them. Never throws.
    return [
        ...checkActionHygiene(contract), ...checkCheckHygiene(contract),
        ...checkReadListGovernance(contract),
    ];
}
