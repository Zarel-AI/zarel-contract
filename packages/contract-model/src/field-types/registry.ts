// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-Type Capability Registry — the module assembly (Layer 0).
 *
 * Assembles the per-type capability modules (`types/*.ts`) into the query surface consumers
 * use instead of per-type name literals: `all()` / `get(name)` and — once every type has a
 * module — the derived handler maps (`TYPE_VALIDATORS`, `ZOD_BUILDERS`, `CONSTRAINTS_BY_TYPE`),
 * each `satisfies Record<FieldTypeName, _>` so a missing type is a compile error.
 *
 * Import surface: `vocabulary.ts` + `capabilities.ts` + `types/*.ts` +
 * `@zarel-ai/core` + `zod` only — gated by `field-types-modules-core-zod-only`. No Knex, no SQL
 * execution, no I/O, no LLM, no Layer-≥1 package.
 */
import { z } from 'zod';
import { ownValue } from '@zarel-ai/core';
import type { FieldTypeName } from './vocabulary.js';
import { FIELD_TYPE_NAMES, meta } from './vocabulary.js';
import type { CodedAggregateSql, FieldTypeModule, FieldView } from './capabilities.js';
import { FIELD_TYPE_MODULES } from './types/index.js';

/** All registered modules, in canonical order. */
export function all(): readonly FieldTypeModule[] {
    return FIELD_TYPE_MODULES;
}

/** Name → module index, built once — `get()` is O(1) on the per-write hot path (not a linear scan). */
const MODULE_BY_NAME: ReadonlyMap<string, FieldTypeModule> =
    new Map(FIELD_TYPE_MODULES.map((m) => [m.meta.name, m]));

/**
 * The module for a field-type name. Total over `FieldTypeName` (the compile-time module-coverage
 * check in `types/index.ts` guarantees every name has a module); throws only for a value that cast
 * around the type.
 */
/**
 * Does the registry carry a module for this name?
 *
 * The THROW-FREE companion to `get`, here rather than rebuilt by each caller. A published
 * `field_type` is read out of `contract."entities/fields"`, where a spelling retired by a
 * vocabulary re-cut can survive — so a caller that must not turn that into a 500 needs to ask
 * before it reaches for the module. Two callers were about to build `new Set(all().map(…))` for
 * exactly this; two membership sets over one registry is the shape this package exists to remove.
 */
export function has(name: string): name is FieldTypeName {
    return MODULE_BY_NAME.has(name as FieldTypeName);
}

export function get(name: FieldTypeName): FieldTypeModule {
    const module = MODULE_BY_NAME.get(name);
    if (!module) {
        throw new Error(`field-type registry: no capability module for '${name}'`);
    }
    return module;
}

/**
 * The per-type DECLARATION-shape validators, keyed by name — the SINGLE assembly of the modules'
 * `DeclarationValidatable` rules, consumed by BOTH the contract parser (publish) and
 * field-service (field-creation) so the two never diverge. A type with no declaration rule is absent.
 */
const DECLARATION_VALIDATORS: ReadonlyMap<string, NonNullable<FieldTypeModule['DeclarationValidatable']>> =
    new Map(all().flatMap((m) => (m.DeclarationValidatable ? [[m.meta.name, m.DeclarationValidatable] as const] : [])));

export function declarationValidators(): ReadonlyMap<string, NonNullable<FieldTypeModule['DeclarationValidatable']>> {
    return DECLARATION_VALIDATORS;
}

/**
 * The ONE coded-magnitude handler, folded from every module that declares the capability.
 *
 * Returns `null` when no type declares it, which is the answer a compiler built for a vocabulary
 * with no coded types should get — the port is nullable for exactly that, and REQUIRED so that
 * "there are none" is a decision rather than an omission.
 *
 * With more than one declarer the fold delegates by `owns`, so adding a second coded type is
 * implementing the capability and nothing else. Today there is one.
 */
export function codedMagnitudeHandler(): Omit<NonNullable<FieldTypeModule['CodedMagnitude']>, 'sql'> | null {
    const declarers = all().flatMap((m) => (m.CodedMagnitude ? [m.CodedMagnitude] : []));
    if (declarers.length === 0) return null;
    // ONE declarer is the common case and is handed back whole: the fold below re-ran the shape
    // test for every accessor, so a single coded binary operation asked `owns` six times instead of
    // two — on the per-record write path — and each accessor carried a non-null assertion over a
    // precondition it re-derived rather than held.
    if (declarers.length === 1) return declarers[0];
    // `magnitudeOf` and `unitOf` are asked only of a value `owns` accepted (`applyMagnitude` in
    // expression-core). A value no declarer owns is a caller that skipped that question, and it is
    // refused by name rather than as a TypeError on `undefined`.
    const ownerOf = (value: unknown): Omit<NonNullable<FieldTypeModule['CodedMagnitude']>, 'sql'> => {
        const owner = declarers.find((d) => d.owns(value));
        if (!owner) throw new Error('field-types: no coded-magnitude type owns this value — ask owns() before magnitudeOf() or unitOf()');
        return owner;
    };
    return {
        owns: (value) => declarers.some((d) => d.owns(value)),
        magnitudeOf: (value) => ownerOf(value).magnitudeOf(value),
        unitOf: (value) => ownerOf(value).unitOf(value),
        // The arithmetic dispatches on the coded operand: the kernel has checked both agree in unit,
        // and a unit belongs to one type.
        add: (left, right) => ownerOf(left).add(left, right),
        subtract: (left, right) => ownerOf(left).subtract(left, right),
        scale: (value, by) => ownerOf(value).scale(value, by),
        divide: (value, by) => ownerOf(value).divide(value, by),
    };
}

/**
 * How the stored values of the coded type `name` aggregate in SQL — its `CodedMagnitude.sql` — or `null`
 * when `name` is not a coded type. Asked by name, not folded over the declarers: which type a column
 * holds is known by its declaration, and a value-level fold has no value to ask.
 */
export function codedAggregateSqlOf(name: string): CodedAggregateSql | null {
    return all().find((m) => m.meta.name === name)?.CodedMagnitude?.sql ?? null;
}

/**
 * Render a stored value as TEXT by asking each type that declares how, in canonical order.
 * `null` means no type recognised it — the caller keeps whatever it did before.
 *
 * This exists because interpolating a json-backed value into prose produced `JSON.stringify`, and
 * the type that owns the value is the only thing that knows what it means.
 */
export function renderValueText(value: unknown): string | null {
    for (const module of all()) {
        const rendered = module.TextRenderable?.renderText(value);
        if (rendered !== null && rendered !== undefined) return rendered;
    }
    return null;
}

/**
 * The JSON Schema of a value of `name`, derived from the type's own `ZodProducing` schema — the one
 * an MCP tool built from a field of that type publishes — without the dialect marker. It is how an
 * external tool's declared argument is compared with the schema the server advertises.
 */
export function jsonSchemaOf(name: FieldTypeName, view: FieldView): Record<string, unknown> {
    const { $schema: _dialect, ...schema } = z.toJSONSchema(get(name).ZodProducing.zodSchema(view), { unrepresentable: 'any' }) as Record<string, unknown>;
    return schema;
}

/**
 * What a value of the type `name` has members named, read off the shape its own `ZodProducing` declares:
 * `city` of an `address`, `amount` of a `currency`. Empty for every other type, and for a name the
 * vocabulary does not hold, so a member chain through one is a chain through nothing: a `reference`
 * holds an id, and a `reference[]` or an `enum[]` a list.
 */
export function membersOf(name: string): readonly string[] {
    const schema = MODULE_BY_NAME.get(name as FieldTypeName)?.ZodProducing.zodSchema({ name });
    return schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
}

/**
 * Whether a value of the type `name` is a text a person searches by a part of (ADR-0153 Amendment 20):
 * it is stored as a string and compares by no order of its own. A number, an instant, a time, an enum, an object and a list are not, and answer a sealed
 * filter by equality alone.
 */
export function holdsText(name: string): boolean {
    const module = MODULE_BY_NAME.get(name as FieldTypeName);
    // A closed set (an enum) is an identifier a caller picks, and a number, an instant or a time compares
    // by its own order: none of them is searched by a part of its text.
    if (module === undefined || 'SqlComparable' in module || 'ClosedSet' in module) return false;
    const schema: unknown = module.ZodProducing.zodSchema({ name });
    const held = schema instanceof z.ZodOptional || schema instanceof z.ZodNullable ? schema.unwrap() : schema;
    return held instanceof z.ZodString;
}

/** The field type a member of a value of the type `name` holds, read off the same shape; `undefined` when it has no such member. */
export function memberTypeOf(name: string, member: string): 'string' | 'number' | undefined {
    const schema = MODULE_BY_NAME.get(name as FieldTypeName)?.ZodProducing.zodSchema({ name });
    if (!(schema instanceof z.ZodObject)) return undefined;
    const declared: unknown = ownValue(schema.shape, member);
    const held = declared instanceof z.ZodOptional ? declared.unwrap() : declared;
    if (held instanceof z.ZodString) return 'string';
    return held instanceof z.ZodNumber ? 'number' : undefined;
}

/**
 * Assemble a `Record<FieldTypeName, T>` from every module in canonical order — the mechanical
 * meaning of "adding one module populates every map". The caller closes it with
 * `satisfies Record<FieldTypeName, T>` so a missing type fails to compile; a module is included
 * exactly once, keyed by its metadata name.
 */
export function assemble<T>(pick: (module: FieldTypeModule) => T): Record<FieldTypeName, T> {
    const out = {} as Record<FieldTypeName, T>;
    for (const module of FIELD_TYPE_MODULES) {
        out[module.meta.name] = pick(module);
    }
    return out;
}

export { FIELD_TYPE_NAMES, meta };
export type { FieldTypeName, FieldTypeModule };

/**
 * How many records a field of `type` reaches: a `referential` type stores one record's id (`one`) or a list of them
 * (`many`, a JSON backing); any other type, or an unknown one, reaches none. What the expression kernel's `rootOf` is
 * handed (`RecordReachOf`), so it learns which bases navigate from the field types and names none itself.
 */
export function recordReachOf(type: string): 'one' | 'many' | undefined {
    if (!has(type)) return undefined;
    const declared = meta(type);
    if (!declared.referential) return undefined;
    return declared.backing === 'json' ? 'many' : 'one';
}
