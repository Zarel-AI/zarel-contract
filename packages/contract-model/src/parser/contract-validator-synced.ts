// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0152 D6: an entity that declares `sync` mirrors an external system, whose truth is that system's.
 * A rule Zarel enforced on the mirror would make it diverge from its source without anyone seeing it,
 * so the rules belong on the entities that read it through `assert`, and the mirror is written through
 * one verb, by one door. Judged over a document at the YAML door and over the contract as it would be
 * stored at every other (`effectiveSyncedEntityRefusals`).
 *
 * No synced row is ever in a person's `owner` scope: a row is the key identity's that synced it,
 * and no event names a person, because a mirror's rows are facts about the external system. So
 * `assign_owner` on one is refused, and so is every grant to `owner` on it: a person's `owner` read
 * would reach none of its rows and answer empty with no error. Readers are granted `read` by a role.
 *
 * "An event-rule effect that writes it" has no case here: the effect union (`webhook`, `flow`) holds
 * nothing that writes a record, and a flow's step writes through a grant this pass refuses.
 */
import { ValidationError } from '@zarel-ai/core';
import {
    iterateGrants,
    RECORD_OWNER_ASSIGNMENT_ACTION,
    RECORD_SYNC_ACTION,
    RECORD_WRITE_ACTIONS,
    type AuthorizationConfig,
} from '../domain/types/authorization.js';
import { FIELD_TYPE_DEFINITIONS } from '../field-types/index.js';
import { isPseudoRole, type PseudoRoleName } from './reserved-roles.js';

interface SyncedField {
    readonly name: string;
    readonly type: string;
    readonly constraints?: unknown;
    readonly transitions?: unknown;
    readonly binding?: unknown;
    readonly compute?: { readonly strategy?: string } | undefined;
}

export interface SyncedEntityShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly sync?: { readonly key: string; readonly source: string } | undefined;
        readonly checks?: readonly unknown[] | undefined;
        readonly fields: readonly SyncedField[];
    }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

/** The pseudo-role whose grants reach only the actor's own rows, which no person's synced row is. */
const OWNER_PSEUDO_ROLE = 'owner' satisfies PseudoRoleName;

/** What a read of a synced record reports, so no field of one may be named it. */
export const SYNCED_AT_FIELD = 'synced_at';

/**
 * Whether a value of the type is one piece of text an event's `subject` can state, stored as that text,
 * so the row holding a key is found by it: not an object, a list or a yes/no, and not a temporal type,
 * which a write rewrites into its canonical form.
 */
const isStatedBySubject = (type: string): boolean => {
    const definition = FIELD_TYPE_DEFINITIONS.find((candidate) => candidate.name === type);
    return definition !== undefined && definition.temporal === null && (definition.backing === 'string' || definition.backing === 'number');
};

/** A synced key names ONE record of the external system, so only an unconditional `unique` holds it: a `where` lets two records share the value. */
function holdsUnique(constraints: unknown): boolean {
    return typeof constraints === 'object' && constraints !== null && (constraints as { unique?: unknown }).unique === true;
}

function hasTransitions(field: SyncedField): boolean {
    return Array.isArray(field.transitions) && field.transitions.length > 0;
}

function hasBinding(field: SyncedField): boolean {
    return field.binding !== undefined && field.binding !== null;
}

function fieldRefusal(field: SyncedField): string | undefined {
    if (field.type === 'reference' || field.type === 'reference[]') {
        return `is a '${field.type}': an event names its relations by external keys no Zarel reference resolves, so relations run from Zarel entities to this one`;
    }
    if (hasTransitions(field)) return 'declares transitions';
    if (hasBinding(field)) return 'declares a binding: the rule belongs on the entity that reads this mirror through `assert`';
    if (field.compute?.strategy === 'write') return 'is a `strategy: write` computed field, and an event states the whole of what is stored';
    return undefined;
}

/** Every refusal of the synced-entity pass, collected, as `personalDataViolations` collects its own. */
export function syncedEntityViolations(contract: SyncedEntityShape): string[] {
    const errors: string[] = [];
    const synced = new Set<string>();
    for (const entity of contract.entities) {
        if (entity.sync === undefined) continue;
        synced.add(entity.name);
        const origin = `Entity '${entity.name}' declares sync`;
        if (entity.name === 'users') {
            errors.push(`${origin}: 'users' holds the people who sign in, whose identity no external system's event may write.`);
        }
        const key = entity.fields.find((f) => f.name === entity.sync?.key);
        if (!key) {
            errors.push(`${origin}: key '${entity.sync.key}' does not exist on the entity.`);
        } else if (!holdsUnique(key.constraints)) {
            errors.push(`${origin}: key '${key.name}' must carry an unconditional constraints.unique: true, because it names one record of the external system.`);
        } else if (key.compute != null) {
            errors.push(`${origin}: key '${key.name}' is computed, and an event states its key.`);
        } else if (!isStatedBySubject(key.type)) {
            errors.push(`${origin}: key '${key.name}' is a '${key.type}', and an event's \`subject\`, which names the key, is one piece of text.`);
        }
        if ((entity.checks ?? []).length > 0) {
            errors.push(`${origin} and checks: its truth is the external system's, so the rule belongs on the entity that reads this mirror through \`assert\`.`);
        }
        for (const field of entity.fields) {
            if (field.name === SYNCED_AT_FIELD) errors.push(`${origin}, and its field '${SYNCED_AT_FIELD}' is the name a read reports when it was synced.`);
            const refusal = fieldRefusal(field);
            if (refusal) errors.push(`${origin}, and its field '${field.name}' ${refusal}.`);
        }
    }
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records') continue;
        if (grant.action === RECORD_SYNC_ACTION) {
            if (!synced.has(grant.name)) {
                errors.push(`Role '${grant.role}' holds 'sync' on 'records/${grant.name}', and that entity does not declare sync.`);
            }
            if (isPseudoRole(grant.role)) {
                errors.push(`'sync' on 'records/${grant.name}' cannot be granted to '${grant.role}': only an integration writes a mirror.`);
            }
        } else if (!synced.has(grant.name)) {
            continue;
        } else if (RECORD_WRITE_ACTIONS.has(grant.action)) {
            errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}', a synced entity written only through 'sync'.`);
        } else if (grant.action === RECORD_OWNER_ASSIGNMENT_ACTION) {
            errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}': a synced row is the identity's that synced it, and is never placed in a person's 'owner' scope.`);
        } else if (grant.role === OWNER_PSEUDO_ROLE) {
            errors.push(`'${grant.action}' on 'records/${grant.name}' cannot be granted to '${OWNER_PSEUDO_ROLE}': a synced row is the identity's that synced it, never a person's, so grant it to a role.`);
        }
    }
    return errors;
}

/** {@link syncedEntityViolations}, thrown as one `ValidationError`: the publish's form. */
export function validateSyncedEntities(contract: SyncedEntityShape): void {
    const errors = syncedEntityViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
