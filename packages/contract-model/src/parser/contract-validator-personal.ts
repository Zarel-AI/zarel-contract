// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `personal` field and the data subject it belongs to (ADR-0153 D1, D2; contracts §9a).
 *
 * A `personal` value is sealed under its subject's key in a column of its own, never in `data`, so
 * the database never reads it: only the application does, after decrypting it. Every declaration
 * that has the DATABASE read a field is therefore refused on a `personal` one, because it would
 * publish and then read nothing — a uniqueness the reflection trigger checks over `data`, a list
 * order, a label the resolver and the reference picker read in SQL, a predicate the world's fact
 * reader prefilters in SQL, a state the state machine stores in `data`, and a relation key the
 * cascade and the back-references join on. The expressions compiled to SQL are the expression
 * engine's to refuse (`sealed` in its lowering, and a stored computed field that reads one): this
 * package does not parse expressions.
 *
 * A `personal` value must also be one an erasure can reach, so it lives only on the data subject
 * entity, on an entity bound to it through a declared, `required` reference, or on `users`, whose
 * record is a subject of its own when nothing binds it (ADR-0153 Amendment 19) — never inferred
 * from the owner, a flow or a value.
 *
 * Judged on the document and, like every pass naming another declaration, again over the contract
 * a publication or a granular edit leaves the tenant holding (`storedContractShapeOf`), so a
 * `PATCH` of `default_sort` naming a `personal` field is refused in the publish's words.
 */

import { isPersonNameField, ValidationError, ownValue, USERS_ENTITY } from '@zarel-ai/core';
import { claimsUnique, get, has, type FieldTypeName } from '../field-types/index.js';
import { iterateGrants, RECORD_ERASE_ACTION, type AuthorizationConfig } from '../domain/types/authorization.js';

/** One field, as the personal-data pass reads it. */
export interface PersonalDataField {
    readonly name: string;
    readonly type: string;
    readonly personal?: boolean | undefined;
    readonly required?: boolean | undefined;
    readonly references?: string | undefined;
    readonly display_field?: string | undefined;
    /** The closed, type-aware block; only its top-level `unique` is read here. */
    readonly constraints?: unknown;
    readonly transitions?: ReadonlyArray<unknown> | undefined;
}

/** What the personal-data pass reads of a contract, and nothing more. */
export interface PersonalDataShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly display_field?: string | undefined;
        readonly default_sort?: ReadonlyArray<{ readonly field: string }> | undefined;
        readonly data_subject?: boolean | undefined;
        readonly subject_field?: string | undefined;
        readonly fields: ReadonlyArray<PersonalDataField>;
    }>;
    readonly actions?: ReadonlyArray<{
        readonly name: string;
        readonly preconditions?: ReadonlyArray<{
            readonly entity?: string | undefined;
            readonly field?: string | undefined;
        }> | undefined;
    }> | undefined;
    /** Read for one thing: a grant of `erase` names an entity whose records are subjects of their own. */
    readonly authorization?: AuthorizationConfig | undefined;
}

/**
 * The formats that mark a value as one that identifies a person. A field of one of them, or of type `address`,
 * declares `personal: true` or `personal: false` and is never left to a default: the classification is the
 * author's, written down, and a business address such as `support@…` says `false` and says it on purpose.
 */
const PERSON_IDENTIFYING_FORMATS: ReadonlySet<string> = new Set(['email', 'phone', 'identity_document']);

function formatOf(constraints: unknown): unknown {
    return typeof constraints === 'object' && constraints !== null ? ownValue(constraints as Record<string, unknown>, 'format') : undefined;
}

/** Why the database never reads a `personal` value — the clause every refusal of this pass ends on. */
const SEALED = 'a `personal` value is sealed outside `data` and read only by the application, so the database cannot read it';

function isReferential(type: string): boolean {
    try {
        return get(type as FieldTypeName).meta.referential;
    } catch {
        return false; // an unknown type is the schema's to refuse
    }
}

function isInstantKeyed(type: string): boolean {
    return has(type) && get(type).meta.uniqueKey === 'instant';
}

/**
 * Every refusal the personal-data pass gives `contract`, collected rather than thrown, as
 * `entityReferenceViolations` collects its own.
 */
export function personalDataViolations(contract: PersonalDataShape): string[] {
    const errors: string[] = [];
    const entitiesByName = new Map(contract.entities.map((e) => [e.name, e]));
    const isPersonal = (entityName: string, fieldName: string): boolean =>
        entitiesByName.get(entityName)?.fields.some((f) => f.name === fieldName && f.personal === true) ?? false;
    // A person's name is sealed outside `data` too, under their own key, whatever its entity declares (ADR-0153 Amendment 15).
    const isSealed = (entityName: string, fieldName: string): boolean => isPersonal(entityName, fieldName) || isPersonNameField(entityName, fieldName);

    // The data subject entity: at most one, and every binding names it.
    const subjects = contract.entities.filter((e) => e.data_subject === true);
    if (subjects.length > 1) {
        errors.push(
            `Entities ${subjects.map((e) => `'${e.name}'`).join(', ')} each declare data_subject: one entity is the ` +
            'data subject, so a record of any other is bound to a subject by one declared field.',
        );
    }
    const subject = subjects.length === 1 ? subjects[0] : undefined;

    for (const entity of contract.entities) {
        if (entity.subject_field !== undefined) {
            const origin = `Entity '${entity.name}': subject_field '${entity.subject_field}'`;
            const binding = entity.fields.find((f) => f.name === entity.subject_field);
            if (subjects.length === 0) {
                errors.push(`${origin} binds its records to a data subject, and no entity declares data_subject.`);
            } else if (!binding) {
                errors.push(`${origin} does not exist on the entity.`);
            } else if (subject) {
                if (binding.type !== 'reference' || binding.references !== subject.name) {
                    errors.push(
                        `${origin} must be a 'reference' to the data subject entity '${subject.name}', and it is ` +
                        `${binding.type === 'reference' ? `a reference to '${binding.references ?? '?'}'` : `of type '${binding.type}'`}.`,
                    );
                }
                if (binding.required !== true) {
                    errors.push(`${origin} must be required: a record that names no subject holds data no erasure reaches.`);
                }
            }
        }

        // `users` bound to no subject is a subject of its own (ADR-0153 Amendment 19), so an erasure reaches its values.
        const bound = entity.data_subject === true || entity.subject_field !== undefined || entity.name === USERS_ENTITY;
        for (const field of entity.fields) {
            // A `users` value is held only by its keyed digest (ADR-0153 Amendment 7), which compares
            // spellings: an instant-keyed `unique` is the one a digest cannot hold.
            if (entity.name === 'users' && claimsUnique(field.constraints) && isInstantKeyed(field.type)) {
                errors.push(`Entity 'users', field '${field.name}' is unique and keyed by its instant: a person is found by a digest of what they type, which compares spellings and not moments.`);
            }
            if (field.personal !== true) continue;
            const origin = `Entity '${entity.name}', field '${field.name}' is personal`;
            if (!bound) {
                errors.push(
                    `${origin}, and the entity is neither the data subject nor bound to it: declare data_subject on it, ` +
                    'or subject_field naming its required reference to the data subject, so an erasure can reach the value.',
                );
            }
            if (claimsUnique(field.constraints)) {
                errors.push(`${origin} and unique: ${SEALED} to hold it unique.`);
            }
            if (isReferential(field.type)) {
                errors.push(`${origin} and of the referential type '${field.type}': ${SEALED} to join on it.`);
            }
            if (field.transitions !== undefined && field.transitions.length > 0) {
                errors.push(`${origin} and driven by a state machine: ${SEALED} to hold or move its state.`);
            }
            // A `users` record's `name` is sealed under the person's own key, which dies with their subject, and
            // found by its keyed digest, so no subject's key can take it (`chk_users_are_their_key`, ADR-0153 Amendment 15).
            if (entity.name === 'users' && field.name === 'name') {
                errors.push(`${origin}, and it is what a person signs in by: it is already sealed under that person's own key, and found by a digest, so it is declared without \`personal\`.`);
            }
        }

        for (const { field } of entity.default_sort ?? []) {
            if (isSealed(entity.name, field)) {
                errors.push(`Entity '${entity.name}': default_sort field '${field}' is personal: ${SEALED} to order a list by it.`);
            }
        }
        if (entity.display_field !== undefined && isPersonal(entity.name, entity.display_field)) {
            errors.push(
                `Entity '${entity.name}': display_field '${entity.display_field}' is personal: ${SEALED} to resolve ` +
                'or search a label by it.',
            );
        }
        for (const field of entity.fields) {
            if (field.display_field === undefined || field.references === undefined) continue;
            if (isPersonal(field.references, field.display_field)) {
                errors.push(
                    `Entity '${entity.name}', field '${field.name}': display_field '${field.display_field}' of ` +
                    `'${field.references}' is personal: ${SEALED} to resolve or search a label by it.`,
                );
            }
        }
    }

    // The predicates the world's fact reader asks the database (a SQL prefilter over `data`).
    for (const action of contract.actions ?? []) {
        (action.preconditions ?? []).forEach((pre, index) => {
            if (pre.entity === undefined || pre.field === undefined || !isSealed(pre.entity, pre.field)) return;
            errors.push(
                `Action '${action.name}': preconditions[${index}] reads '${pre.entity}.${pre.field}', which is personal: ` +
                `${SEALED} to find a record satisfying it.`,
            );
        });
    }
    errors.push(...eraseGrantViolations(contract));
    return errors;
}

/**
 * Whether each record of the entity is a data subject of its own: it declares `data_subject`, or it is `users` bound to
 * no subject (ADR-0153 Amendment 19). The one entity kind an erasure takes, and so the one `erase` is granted on.
 */
export function isOwnSubjectEntity(entity: { readonly name: string; readonly data_subject?: boolean | undefined; readonly subject_field?: string | undefined }): boolean {
    return entity.data_subject === true || (entity.name === USERS_ENTITY && entity.subject_field === undefined);
}

/**
 * A grant of `erase` names an entity an erasure takes (ADR-0157): on any other the door answers not-found whoever
 * asks, so the grant would be stored and grant nothing.
 */
function eraseGrantViolations(contract: PersonalDataShape): string[] {
    const ownSubjects = new Set(contract.entities.filter(isOwnSubjectEntity).map((entity) => entity.name));
    const errors: string[] = [];
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records' || grant.action !== RECORD_ERASE_ACTION || ownSubjects.has(grant.name)) continue;
        errors.push(`Role '${grant.role}' holds 'erase' on 'records/${grant.name}', whose records are not data subjects of their own: an erasure takes a record of the entity that declares data_subject${ownSubjects.size > 0 ? ` (${[...ownSubjects].map((name) => `'${name}'`).join(', ')})` : ''}.`);
    }
    return errors;
}

/**
 * A field that identifies a person (type `address`, or `format: email|phone|identity_document`) declares
 * `personal: true`, or `personal: false` when it is a business value: the classification is
 * written down, never defaulted. Judged over the DOCUMENT alone, because only a document tells an absent
 * `personal` from a declared `false`: storage holds one boolean, so the stored shape cannot, and a stored
 * `false` would read as undeclared on the next publish.
 */
export function unclassifiedPersonalFieldViolations(contract: PersonalDataShape): string[] {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        for (const field of entity.fields) {
            if (field.personal === undefined && requiresPersonalClassification(entity.name, field)) {
                const format = formatOf(field.constraints);
                const byType = has(field.type) ? get(field.type).IdentifiesPerson : undefined;
                errors.push(
                    `Entity '${entity.name}', field '${field.name}' ${byType !== undefined ? byType.refusalPhrase : `has format '${String(format)}'`}, ` +
                    'which identifies a person: declare `personal: true`, or `personal: false` when it is a business value.',
                );
            }
        }
    }
    return errors;
}

/**
 * Whether a field identifies a person by its type or format, and so must carry a written `personal`. The one
 * predicate the validator refuses on and the exporter writes `personal: false` by, so a download-and-republish
 * of a business value stays a document the validator accepts.
 */
export function requiresPersonalClassification(entityName: string, field: Pick<PersonalDataField, 'name' | 'type' | 'constraints'>): boolean {
    // A person's name is classified by the platform, sealed under their own key whatever it declares, and declares no `personal`.
    if (isPersonNameField(entityName, field.name)) return false;
    const format = formatOf(field.constraints);
    return (has(field.type) && get(field.type).IdentifiesPerson !== undefined) || (typeof format === 'string' && PERSON_IDENTIFYING_FORMATS.has(format));
}

/** {@link unclassifiedPersonalFieldViolations}, thrown as one `ValidationError`. */
export function validatePersonalFieldClassification(contract: PersonalDataShape): void {
    const errors = unclassifiedPersonalFieldViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}

/** {@link personalDataViolations}, thrown as one `ValidationError` — the publish's form. */
export function validatePersonalData(contract: PersonalDataShape): void {
    const errors = personalDataViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * What a write changes about one PUBLISHED field, as the rule below reads it. The caller states the
 * facts it already decides with its own predicates — a retype, a `required` added, a narrowed
 * vocabulary (asked of the field-type registry, never by comparing option lists here) — and hands
 * the two `constraints` blocks, which this compares by key.
 */
export interface PublishedFieldChange {
    readonly entity: string;
    readonly field: string;
    readonly personal: { readonly before: boolean; readonly after: boolean };
    readonly retyped: boolean;
    readonly requiredAdded: boolean;
    readonly vocabularyNarrowed: boolean;
    readonly constraints: { readonly before: unknown; readonly after: unknown };
}

/**
 * A value's text with every object's keys in one order, so two spellings of one block compare equal:
 * a JSONB column hands an object back with its keys reordered, and a re-publish of an unchanged
 * document must not read as a change.
 */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (typeof value === 'object' && value !== null) {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(ownValue(value as Record<string, unknown>, key))}`).join(',')}}`;
    }
    return JSON.stringify(value) ?? 'null';
}

function constraintEntries(block: unknown): ReadonlyMap<string, string> {
    if (typeof block !== 'object' || block === null) return new Map();
    return new Map(Object.entries(block).map(([key, value]) => [key, canonical(value)]));
}

/**
 * Whether `after` only withdraws constraints `before` declared — every key it keeps, it keeps with
 * the same value. Withdrawing a constraint cannot make a stored value invalid, so it needs no census.
 */
function onlyWithdrawsConstraints(before: unknown, after: unknown): boolean {
    const was = constraintEntries(before);
    return [...constraintEntries(after)].every(([key, value]) => was.get(key) === value);
}

/**
 * A published field's classification, and a `personal` field's tightening (ADR-0153 Amendment 1, D1;
 * contracts §9a).
 *
 * The classification does not change once published: the field's stored values are where the old
 * one put them — in `data`, or sealed outside it — and a publish moves no value. And a `personal`
 * field's type, vocabulary, constraints and `required` are not tightened: the census a publish runs
 * over stored values (ADR-0150 D3) reads `data`, and a sealed value is not there, so a census would
 * answer "nothing blocks this" over values it never read. Loosening needs no census and is admitted.
 * Either way the author declares a new field.
 */
export function publishedFieldChangeRefusals(change: PublishedFieldChange): string[] {
    const origin = `Entity '${change.entity}', field '${change.field}'`;
    if (change.personal.before !== change.personal.after) {
        return [
            `${origin} is published ${change.personal.before ? '' : 'not '}personal, and a publish cannot ` +
            `${change.personal.after ? 'make it personal' : 'withdraw personal from it'}: its stored values are where its ` +
            'classification put them, and a publish moves none. Declare a new field.',
        ];
    }
    if (!change.personal.after) return [];
    const tightened = [
        ...(change.retyped ? ['its type'] : []),
        ...(change.vocabularyNarrowed ? ['its vocabulary'] : []),
        ...(onlyWithdrawsConstraints(change.constraints.before, change.constraints.after) ? [] : ['its constraints']),
        ...(change.requiredAdded ? ['required'] : []),
    ];
    if (tightened.length === 0) return [];
    return [
        `${origin} is personal, and this publish changes ${tightened.join(', ')}: ${SEALED} to census its stored ` +
        'values, so a personal field is not tightened once published. Declare a new field.',
    ];
}

/** What a write changes about one PUBLISHED entity's subject declaration, as the rule below reads it. */
export interface PublishedSubjectChange {
    readonly entity: string;
    /** Whether the entity holds a published `personal` field — values already sealed under the binding in force. */
    readonly holdsPersonal: boolean;
    readonly before: { readonly data_subject: boolean; readonly subject_field: string | undefined };
    readonly after: { readonly data_subject: boolean; readonly subject_field: string | undefined };
}

/**
 * The subject declaration of an entity that holds a published `personal` field, or of `users`, does not change
 * (ADR-0153 D2, Amendment 19): its values are sealed under the keys of the subjects the declaration in force names,
 * and a publish moves no value, so re-pointing it would leave each value under a key an erasure of its
 * new subject never destroys, and an erasure of the old one destroying data the contract now gives
 * another. A record moved to another subject is re-sealed by its own write; a whole entity is not.
 */
export function publishedSubjectChangeRefusals(change: PublishedSubjectChange): string[] {
    const isPeople = change.entity === USERS_ENTITY;
    if (!change.holdsPersonal && !isPeople) return [];
    const unchanged = change.before.data_subject === change.after.data_subject
        && change.before.subject_field === change.after.subject_field;
    if (unchanged) return [];
    const describe = (side: PublishedSubjectChange['before']): string => (side.data_subject
        ? 'data_subject'
        : side.subject_field !== undefined ? `subject_field '${side.subject_field}'` : 'no subject');
    // Every person's own key is linked to the subject their record is, its own when the contract names
    // none (ADR-0153 Amendment 19), and a publish moves no link: re-pointing the entity would leave each
    // person erasable only through a subject the contract no longer gives them.
    if (isPeople) {
        return [
            `Entity '${change.entity}' is the tenant's people, so its subject declaration cannot change from ` +
            `${describe(change.before)} to ${describe(change.after)} once published: each person's key is linked to the ` +
            'subject the declaration in force gives them, and a publish moves none.',
        ];
    }
    return [
        `Entity '${change.entity}' holds a published personal field, so its subject declaration cannot change from ` +
        `${describe(change.before)} to ${describe(change.after)}: its values are sealed under the keys of the subjects ` +
        'the declaration in force names, and a publish moves none. Declare a new entity, or new personal fields.',
    ];
}
