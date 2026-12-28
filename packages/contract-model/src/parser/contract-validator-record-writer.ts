// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An entity's records have exactly one writer (`entities[].records.writer`, spec 20261216-200929-contract-provenance,
 * FR-008), and this is the publish's pass over what each writer refuses, keyed by the writer. Judged over a document at
 * the YAML door and over the contract as it would be stored at every other (`effectiveRecordWriterRefusals`). The
 * database holds the same rule at every write of a record (`runtime.za_record_door()`) and at every write grant
 * (`contract.za_record_grant_names_its_writer`); this pass names the refusal first, in the author's terms.
 *
 * **Any writer but `grants`.** No role holds a grant that writes its records: `create`, `update`, `delete` and
 * `assign_owner` are the governed path's, and that path does not write this entity. `sync` is granted only on an entity
 * the sync door writes, and only to a role.
 *
 * **`capability`.** Stated only by the bundle of the capability that contributes the entity, never by a tenant's
 * declaration. A tenant may grant it `read` and `list`, nothing else: its other grants are the bundle's own, never a row
 * of the tenant's `authorization`, so a tenant's grant could only add a write the capability did not make or hand one to
 * a role it did not name (the payments ledger: a clerk handed `update` would set a payment `succeeded`).
 *
 * **`data_file`.** A restore of the tenant's data file writes each row to what the file states, so a row changes by a
 * reviewed change to the file and nothing else. A row's value moves without a transition when the file moves it, so a
 * field the state machine governs has no place on one. Nobody is there to answer a check that asks a human when a deploy
 * restores the file, and a `binding` binds what an actor writes, which a file has no actor for: a restore could honour
 * neither, so both are refused, and a `strategy: write` computed field, which would write over a value the file states.
 *
 * **`sync`** (ADR-0152 D6). A mirror's truth is its external system's. A rule Zarel enforced on the mirror would make it
 * diverge from its source without anyone seeing it, so the rules belong on the entities that read it through `assert`,
 * and the mirror is written through one verb, by one door. No synced row is ever in a person's `owner` scope: a row is
 * the key identity's that synced it, and no event names a person, so every grant to `owner` on one is refused too: a
 * person's `owner` read would reach none of its rows and answer empty with no error.
 *
 * `users` holds the people who sign in, which the tenant manages at runtime: written by grants alone.
 */
import { ValidationError } from '@zarel-ai/core';
import {
    iterateGrants,
    RECORD_OWNER_ASSIGNMENT_ACTION,
    RECORD_SYNC_ACTION,
    RECORD_WRITE_ACTIONS,
    type AuthorizationConfig,
} from '../domain/types/authorization.js';
import { recordWriterOf, syncOf, type EntityRecords, type RecordWriter } from '../domain/types/schema.js';
import type { Producer } from '../domain/provenance/producer-rule.js';
import { FIELD_TYPE_DEFINITIONS } from '../field-types/index.js';
import { asksAHuman } from './approval-schemas.js';
import { isPseudoRole, type PseudoRoleName } from './reserved-roles.js';

interface RecordWriterField {
    readonly name: string;
    readonly type: string;
    readonly constraints?: unknown;
    readonly transitions?: unknown;
    readonly binding?: unknown;
    readonly compute?: { readonly strategy?: string } | null | undefined;
    /** Opened only by the grant its contributing capability declares (`FieldRecord.opened_by_name`). */
    readonly opened_by_name?: true | undefined;
}

export interface RecordWriterShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        /** Whose declaration it is: only a capability's states the `capability` writer. Absent: the tenant's. */
        readonly producer?: Producer | undefined;
        readonly records?: EntityRecords | undefined;
        readonly checks?: ReadonlyArray<{ readonly name: string; readonly approved_by?: 'nobody' | 'actor' | 'others' | undefined }> | undefined;
        readonly fields: readonly RecordWriterField[];
    }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

/** The pseudo-role whose grants reach only the actor's own rows, which no person's synced row is. */
const OWNER_PSEUDO_ROLE = 'owner' satisfies PseudoRoleName;

/** What a read of a synced record reports, so no field of one may be named it. */
export const SYNCED_AT_FIELD = 'synced_at';

/** What a tenant may grant on a capability's entity: a read. */
const READ_ACTIONS: ReadonlySet<string> = new Set(['read', 'list']);

/** Who writes the records of an entity whose writer is not `grants`, as a refusal names it. */
const WRITTEN_BY: Readonly<Record<Exclude<RecordWriter, 'grants'>, string>> = {
    data_file: 'only a restore of the tenant\'s data file writes',
    sync: 'only the sync door writes, through \'sync\'',
    capability: 'only the capability that contributes it writes',
};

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

const hasTransitions = (field: RecordWriterField): boolean => Array.isArray(field.transitions) && field.transitions.length > 0;
const hasBinding = (field: RecordWriterField): boolean => field.binding !== undefined && field.binding !== null;

function dataFileRefusals(entity: RecordWriterShape['entities'][number], origin: string): string[] {
    const errors: string[] = [];
    for (const field of entity.fields) {
        if (hasTransitions(field)) {
            errors.push(`${origin}, and its field '${field.name}' declares transitions: a restore moves a value of the file without one.`);
        }
        if (hasBinding(field)) {
            errors.push(`${origin}, and its field '${field.name}' declares a binding: a restore writes what the file states, and has no actor to bind.`);
        }
        if (field.compute?.strategy === 'write') {
            errors.push(`${origin}, and its field '${field.name}' is a \`strategy: write\` computed field: the file states every value it owns, and a value written over it would differ from the file at every restore.`);
        }
    }
    for (const check of entity.checks ?? []) {
        if (asksAHuman(check)) {
            errors.push(`${origin}, and its check '${check.name}' asks a human (a \`confirmation\` or an \`approval\`): no one is there to answer it when a deploy restores the file.`);
        }
    }
    return errors;
}

function syncFieldRefusal(field: RecordWriterField): string | undefined {
    if (field.type === 'reference' || field.type === 'reference[]') {
        return `is a '${field.type}': an event names its relations by external keys no Zarel reference resolves, so relations run from Zarel entities to this one`;
    }
    if (hasTransitions(field)) return 'declares transitions';
    if (hasBinding(field)) return 'declares a binding: the rule belongs on the entity that reads this mirror through `assert`';
    if (field.compute?.strategy === 'write') return 'is a `strategy: write` computed field, and an event states the whole of what is stored';
    return undefined;
}

function syncRefusals(entity: RecordWriterShape['entities'][number], origin: string): string[] {
    const errors: string[] = [];
    const sync = syncOf(entity);
    if (sync === undefined) {
        errors.push(`${origin} and states no records.sync: {key, source} naming what it mirrors.`);
    } else {
        const key = entity.fields.find((f) => f.name === sync.key);
        if (!key) {
            errors.push(`${origin}: key '${sync.key}' does not exist on the entity.`);
        } else if (!holdsUnique(key.constraints)) {
            errors.push(`${origin}: key '${key.name}' must carry an unconditional constraints.unique: true, because it names one record of the external system.`);
        } else if (key.compute != null) {
            errors.push(`${origin}: key '${key.name}' is computed, and an event states its key.`);
        } else if (!isStatedBySubject(key.type)) {
            errors.push(`${origin}: key '${key.name}' is a '${key.type}', and an event's \`subject\`, which names the key, is one piece of text.`);
        }
    }
    if ((entity.checks ?? []).length > 0) {
        errors.push(`${origin} and checks: its truth is the external system's, so the rule belongs on the entity that reads this mirror through \`assert\`.`);
    }
    for (const field of entity.fields) {
        if (field.name === SYNCED_AT_FIELD) errors.push(`${origin}, and its field '${SYNCED_AT_FIELD}' is the name a read reports when it was synced.`);
        const refusal = syncFieldRefusal(field);
        if (refusal) errors.push(`${origin}, and its field '${field.name}' ${refusal}.`);
    }
    return errors;
}

/** Every refusal of the record-writer pass, collected, as `personalDataViolations` collects its own. */
export function recordWriterViolations(contract: RecordWriterShape): string[] {
    const errors: string[] = [];
    const writers = new Map<string, RecordWriter>();
    const openedByName = new Map<string, ReadonlySet<string>>();
    for (const entity of contract.entities) {
        const writer = recordWriterOf(entity);
        writers.set(entity.name, writer);
        openedByName.set(entity.name, new Set(entity.fields.filter((field) => field.opened_by_name === true).map((field) => field.name)));
        const origin = `Entity '${entity.name}' declares records.writer: ${writer}`;
        if (writer === 'capability' && (entity.producer ?? 'tenant') !== 'capability') {
            errors.push(`${origin}: only the capability that contributes an entity states that writer, never a tenant's declaration.`);
        }
        if (writer !== 'sync' && entity.records?.sync !== undefined) {
            errors.push(`Entity '${entity.name}' states records.sync, which only an entity of records.writer: sync states.`);
        }
        if (writer !== 'grants' && entity.name === 'users') {
            errors.push(`${origin}: 'users' holds the people who sign in, which the tenant manages at runtime through its grants.`);
        }
        if (writer === 'data_file') errors.push(...dataFileRefusals(entity, origin));
        if (writer === 'sync') errors.push(...syncRefusals(entity, origin));
    }
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records') continue;
        // A field its capability opens by name is opened by that capability's own grant alone: a tenant grant naming it
        // would let a tenant role set it (a channel binding born verified to any party, with no proof).
        const named = (grant.fields ?? []).filter((field) => openedByName.get(grant.name)?.has(field) === true);
        if (named.length > 0) {
            errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}' naming ${named.map((f) => `'${f}'`).join(', ')}, which only the capability that contributes the entity opens: a tenant grant may not name it.`);
        }
        const writer = writers.get(grant.name) ?? 'grants';
        if (grant.action === RECORD_SYNC_ACTION) {
            if (writer !== 'sync') {
                errors.push(`Role '${grant.role}' holds 'sync' on 'records/${grant.name}', and that entity's records are not written by sync.`);
            }
            if (isPseudoRole(grant.role)) {
                errors.push(`'sync' on 'records/${grant.name}' cannot be granted to '${grant.role}': only an integration writes a mirror.`);
            }
            continue;
        }
        if (writer === 'grants') continue;
        if (RECORD_WRITE_ACTIONS.has(grant.action) || grant.action === RECORD_OWNER_ASSIGNMENT_ACTION) {
            errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}', whose records ${WRITTEN_BY[writer]} (records.writer: ${writer}): a write grant names only an entity its grants write.`);
        } else if (writer === 'capability' && !READ_ACTIONS.has(grant.action)) {
            errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}', whose records ${WRITTEN_BY.capability}: a tenant may grant it read and list, nothing else.`);
        } else if (writer === 'sync' && grant.role === OWNER_PSEUDO_ROLE) {
            errors.push(`'${grant.action}' on 'records/${grant.name}' cannot be granted to '${OWNER_PSEUDO_ROLE}': a synced row is the identity's that synced it, never a person's, so grant it to a role.`);
        }
    }
    return errors;
}

/** {@link recordWriterViolations}, thrown as one `ValidationError`: the publish's form. */
export function validateRecordWriters(contract: RecordWriterShape): void {
    const errors = recordWriterViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
