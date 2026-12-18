// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Who produced a declaration, and the one rule each producer follows (spec 20261216-200929-contract-provenance,
 * FR-001, FR-002, QI-001, QI-002).
 *
 * A stored declaration row carries one `producer`. Every behaviour that depends on who produced a declaration
 * (who may write it, whether an export carries it, which part of the version digests it, whether the model sees
 * it, whether a REPLACE keeps it, whether a copy carries it, how a change upstream reaches the tenant) is
 * answered HERE and nowhere else: by `PRODUCER_RULES`, read through the predicates below. This module is the
 * rule module QI-001's census exempts; a read of a producer anywhere else is the drift the census refuses.
 *
 * The catalog half lives here too: which declaration kinds hold a producer (`producers` in the declaration-kind
 * catalog) and which inherit their parent row's (`producerFrom`). The DDL is rendered from it
 * (`codegen/producer-ddl-artifacts.ts`), so the catalog is the one source of which tables carry the column.
 */

import { DECLARATION_KINDS, type DeclarationKind } from '../../parser/declaration-kinds.js';
import type { ContributedNameSet } from '../../parser/contributed-names.js';
import { CONTRIBUTED_NAMES } from './contributed-names.generated.js';

/** Every producer, as a value, so the rule and its census can range over it. */
export const PRODUCERS = ['tenant', 'capability', 'platform', 'parent', 'derived'] as const;

/**
 * Who produced a declaration.
 *
 * - `tenant`: the tenant's own contract, written through publication.
 * - `capability`: a capability bundle; the row is a name stub and the content is the bundle's.
 * - `platform`: the platform's own row for this tenant (the owner role, the plan envelope).
 * - `parent`: lent by the tenant's parent through the parent's door.
 * - `derived`: a function of another declaration, composed by the loader and never stored.
 */
export type Producer = (typeof PRODUCERS)[number];

/**
 * Every behaviour of a rule, with the values it admits. The keys ARE the behaviours: `ProducerRule` is derived
 * from this record, so a behaviour added here is a behaviour every producer must state, by the type.
 */
export const PRODUCER_BEHAVIOURS = {
    /** What the database holds: the row, a name stub whose content is the bundle, or nothing. */
    stored: ['row', 'stub', 'none'],
    /** The one writer of a stored row, or `none` for a declaration nobody writes. */
    writer: ['contract_plane', 'capability', 'platform', 'parent_door', 'none'],
    /** What an export carries: the declaration whole, its name only, or nothing. */
    exported: ['whole', 'name', 'none'],
    /** Which part of the version digest covers it. */
    versionPart: ['base', 'produced'],
    /** Whether a model-facing projection shows it: as declared, never, or as its source is shown. */
    modelFacing: ['as_declared', 'never', 'as_source'],
    /** What a REPLACE does with it: the document restates it, the REPLACE keeps it, or it is re-derived. */
    keptByReplace: ['restated', 'kept', 'rederived'],
    /** What a copy into another tenant does with it. */
    carriedByCopy: ['carried', 'not_carried', 'rederived'],
    /** How a change upstream reaches the tenant. */
    propagation: ['publication', 'code', 'owner_seed', 'parent'],
} as const;

export type ProducerBehaviour = keyof typeof PRODUCER_BEHAVIOURS;

/** One producer's answer to every behaviour. */
export type ProducerRule = {
    readonly [B in ProducerBehaviour]: (typeof PRODUCER_BEHAVIOURS)[B][number];
};

/** The writer of a stored declaration row, as the database tells it from the connection (`set_producer_on_insert`). */
export type ProducerWriter = Exclude<ProducerRule['writer'], 'none'>;

/**
 * The rule, once. Exhaustive by `satisfies`: a producer with no rule, or a rule missing a behaviour, does not
 * compile (QI-002).
 */
export const PRODUCER_RULES = {
    tenant: {
        stored: 'row',
        writer: 'contract_plane',
        exported: 'whole',
        versionPart: 'base',
        modelFacing: 'as_declared',
        keptByReplace: 'restated',
        carriedByCopy: 'carried',
        propagation: 'publication',
    },
    capability: {
        stored: 'stub',
        writer: 'capability',
        exported: 'none',
        versionPart: 'produced',
        modelFacing: 'never',
        keptByReplace: 'kept',
        carriedByCopy: 'not_carried',
        propagation: 'code',
    },
    platform: {
        stored: 'row',
        writer: 'platform',
        // The name only, so the owner role round-trips; its grants are stripped on import.
        exported: 'name',
        versionPart: 'base',
        modelFacing: 'never',
        keptByReplace: 'kept',
        carriedByCopy: 'not_carried',
        propagation: 'owner_seed',
    },
    parent: {
        stored: 'row',
        writer: 'parent_door',
        exported: 'none',
        versionPart: 'base',
        // A lent service is used by the model.
        modelFacing: 'as_declared',
        keptByReplace: 'kept',
        carriedByCopy: 'not_carried',
        propagation: 'parent',
    },
    derived: {
        stored: 'none',
        writer: 'none',
        exported: 'none',
        versionPart: 'produced',
        modelFacing: 'as_source',
        keptByReplace: 'rederived',
        carriedByCopy: 'rederived',
        propagation: 'code',
    },
} as const satisfies { readonly [P in Producer]: ProducerRule };

/** Whether `writer` may write a stored declaration `producer` produced. */
export function writableBy(producer: Producer, writer: ProducerWriter): boolean {
    return PRODUCER_RULES[producer].writer === writer;
}

/** What an export carries of a declaration `producer` produced. */
export function exported(producer: Producer): ProducerRule['exported'] {
    return PRODUCER_RULES[producer].exported;
}

/** Which part of the version digest covers a declaration `producer` produced. */
export function versionPart(producer: Producer): ProducerRule['versionPart'] {
    return PRODUCER_RULES[producer].versionPart;
}

/**
 * Whether a declaration of a serialized model was produced by code: it names a producer whose rule puts it in the
 * version's `produced` part. A value that names no producer is the tenant's row, and in the base.
 */
export function inProducedPart(declaration: { readonly producer?: unknown }): boolean {
    const { producer } = declaration;
    return typeof producer === 'string' && (PRODUCERS as readonly string[]).includes(producer) && versionPart(producer as Producer) === 'produced';
}

/**
 * Whether a model-facing projection may show a declaration `producer` produced. A derived declaration is shown as
 * its source is, so its source's producer is required for it, and refused for every other producer.
 */
export function modelFacing(producer: Exclude<Producer, 'derived'>): boolean;
export function modelFacing(producer: 'derived', source: Exclude<Producer, 'derived'>): boolean;
export function modelFacing(producer: Producer, source?: Exclude<Producer, 'derived'>): boolean {
    const answer = PRODUCER_RULES[producer].modelFacing;
    if (answer === 'as_source') return source !== undefined && modelFacing(source);
    return answer === 'as_declared';
}

/**
 * Whether the database holds a declaration `producer` produced whole (`stored: 'row'`), as opposed to a name stub whose
 * content is a bundle's or nothing at all. The tenant layer's loaders read these rows; a stub's content is composed in.
 */
export function storedWhole(producer: Producer): boolean {
    return PRODUCER_RULES[producer].stored === 'row';
}

/**
 * Whether a composed declaration was derived by the loader from another (its rule stores nothing): a transition, a grant
 * or a check that carries `producer`. One that names none is its parent's, and stored.
 */
export function derivedByTheLoader(declaration: { readonly producer?: Producer | undefined }): boolean {
    return declaration.producer !== undefined && PRODUCER_RULES[declaration.producer].stored === 'none';
}

/** The declarations of `list` a document authored or a row holds: what an authoring view shows, the derived left out. */
export function withoutDerived<D extends { readonly producer?: Producer | undefined }>(list: readonly D[]): D[] {
    return list.filter((declaration) => !derivedByTheLoader(declaration));
}

/** Whether a REPLACE keeps a stored declaration `producer` produced (it is not the document's to restate). */
export function keptByReplace(producer: Producer): boolean {
    return PRODUCER_RULES[producer].keptByReplace === 'kept';
}

/** Whether a copy into another tenant carries a declaration `producer` produced. */
export function carriedByCopy(producer: Producer): boolean {
    return PRODUCER_RULES[producer].carriedByCopy === 'carried';
}

/** How a change upstream reaches the tenant's declaration `producer` produced. */
export function propagation(producer: Producer): ProducerRule['propagation'] {
    return PRODUCER_RULES[producer].propagation;
}

/**
 * Whether a row that depends on a declaration `producer` produced is closed to the tenant plane with it.
 *
 * A CHILD row (`childTables`: a field, a template) is part of its parent's declaration, so every parent the tenant
 * plane may not write closes it. A row of a kind that INHERITS its producer (`producerFrom`: a grant to a role, a
 * role's label, a grant on a lent service) is its parent's only where the parent's rule stores the declaration whole
 * (`stored: 'row'`): the owner envelope's grants are the platform's and a lent service's grant is the parent's, while
 * a capability's row is a name stub, so a grant a tenant gives a contributed role is the tenant's own.
 */
export function closesDependents(producer: Producer, relation: 'child' | 'inheriting'): boolean {
    if (writableBy(producer, 'contract_plane')) return false;
    return relation === 'child' || PRODUCER_RULES[producer].stored === 'row';
}

/** The producers whose rule answers `predicate`, in `PRODUCERS` order: the set a query selects rows by. */
export function producersWhere(predicate: (producer: Producer) => boolean): readonly Producer[] {
    return PRODUCERS.filter(predicate);
}

// ── The catalog: which kinds hold a producer, which inherit one ─────────────────────────────────

/** A kind whose table holds a `producer` column: the kinds whose rows may be produced by someone but the tenant. */
export type ProducerKind = DeclarationKind & { readonly producers: readonly Producer[] };

/** Whether a kind's own table holds a `producer` column. */
export function holdsProducer(kind: DeclarationKind): kind is ProducerKind {
    return kind.producers !== undefined;
}

/** Every kind whose table holds a `producer` column, in catalog order. */
export function producerKinds(): readonly ProducerKind[] {
    return DECLARATION_KINDS.filter(holdsProducer);
}

/**
 * The producers a row of `kind` may hold. A kind with no `producers` is wholly the tenant's; a kind that inherits
 * (`producerFrom`) answers its parent's set.
 */
export function producersOf(kind: DeclarationKind): readonly Producer[] {
    if (kind.producers !== undefined) return kind.producers;
    const from = kind.producerFrom;
    if (from !== undefined) {
        const parent = DECLARATION_KINDS.find((candidate) => candidate.kind === from.kind);
        if (parent === undefined) throw new Error(`Declaration kind '${kind.kind}' inherits its producer from '${from.kind}', which the catalog does not hold.`);
        return producersOf(parent);
    }
    return ['tenant'];
}

/**
 * The producers a row of `kind` may hold that answer `predicate`, in `PRODUCERS` order: the set a query over that kind's
 * table selects rows by (`whereIn('producer', …)`). Asked of the kind, so it never names a producer the table's CHECK
 * refuses.
 */
export function producersOfWhere(kind: DeclarationKind, predicate: (producer: Producer) => boolean): readonly Producer[] {
    const admitted = producersOf(kind);
    return PRODUCERS.filter((producer) => admitted.includes(producer) && predicate(producer));
}

/**
 * {@link producersOfWhere} of the kind whose table is `table` (`contract.entities`, `contract."llm/services"` as the
 * catalog spells it): what a repository or a loader that knows its table asks. Refused for a table no kind owns.
 */
export function producersOfTableWhere(table: string, predicate: (producer: Producer) => boolean): readonly Producer[] {
    const kind = DECLARATION_KINDS.find((candidate) => candidate.table === table);
    if (kind === undefined) throw new Error(`No declaration kind owns the table '${table}'.`);
    return producersOfWhere(kind, predicate);
}

/**
 * The roles and entities the installed capabilities contribute, as the generated manifest beside this module renders
 * them from the installed bundles (`npm run gen:contributed-names`). The answer for a judge that cannot import the
 * installed set — the offline validator and the assistant's stage-time judge; a tenant's own contributed declarations
 * are its rows, which the rule reads as every other producer's.
 */
export function installedContributedNames(): ContributedNameSet {
    return CONTRIBUTED_NAMES;
}

/**
 * The producers of the tenant's OWNER role: a role the platform seeds as the owner envelope (`propagation: 'owner_seed'`).
 * The one answer to "which role is the owner's" — the owner is named by each tenant, so no name finds it.
 */
export function ownerRoleProducers(): readonly Producer[] {
    const role = DECLARATION_KINDS.find((kind) => kind.kind === 'role');
    if (role === undefined) throw new Error('The declaration-kind catalog holds no role kind.');
    return producersOfWhere(role, (producer) => propagation(producer) === 'owner_seed');
}

/**
 * The declarations of `list` a model-facing projection may show (QI-005): each asks its producer's `modelFacing`. A
 * derived declaration is shown as its source is, and one that names no source is shown to nobody.
 */
export function modelFacingOnly<D extends { readonly producer: Producer; readonly derivedFrom?: Exclude<Producer, 'derived'> | undefined }>(list: readonly D[]): D[] {
    return list.filter((declaration) => declaration.producer === 'derived'
        ? declaration.derivedFrom !== undefined && modelFacing('derived', declaration.derivedFrom)
        : modelFacing(declaration.producer));
}

/** The kinds a capability bundle may contribute: those whose rows a capability may produce. */
export function contributableKinds(): readonly ProducerKind[] {
    return producerKinds().filter((kind) => kind.producers.includes('capability'));
}

/**
 * The column values selecting the rows of `kind` one producer produced. Refused for a producer the kind admits no
 * row of, so a reader cannot ask a table for rows its CHECK makes impossible and read the empty answer as truth.
 */
export function rowsProducedBy(kind: DeclarationKind, producer: Producer): { readonly producer: Producer } {
    if (!holdsProducer(kind) || !kind.producers.includes(producer)) {
        throw new Error(`Declaration kind '${kind.kind}' holds no row produced by '${producer}'.`);
    }
    return { producer };
}
