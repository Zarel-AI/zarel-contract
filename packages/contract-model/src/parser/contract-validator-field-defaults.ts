// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A field's `default` is a value of the field's type.
 *
 * Every record is born holding it, so one that is not of the type is a defect of every create, and
 * authoring it as `default: cincuenta` on a `currency` field used to publish clean. The judgment is
 * the type's own `Validatable`, from the field-type registry, so no rule about a type is written a
 * second time here; and a coded magnitude (a `currency`) must name its unit as the ISO 4217 shape
 * `currency_codes` itself admits.
 *
 * What it does NOT run is the field's `constraints`: a `pattern` is a regular expression the tenant
 * wrote, run by the runtime at a write and by nothing on the contract plane, and publishing must not
 * run one over a value of the same author's.
 *
 * `fieldDefaultViolation` is the one judgment: the contract's validator calls it over a document,
 * and the granular field door calls it over a field it is about to store.
 */

import { ValidationError } from '@zarel-ai/core';
import { get, type FieldTypeName } from '../field-types/index.js';
import { CurrencyCodeSchema } from '../field-types/constraint-schemas.js';
import { resolveFieldOptions } from './resolve-field-options.js';
import type { SystemContract } from './contract-schema.js';

/** What a default is judged against: the field as declared, its vocabulary already resolved. */
export interface DefaultJudgedField {
    readonly name: string;
    readonly type: FieldTypeName;
    readonly options?: readonly string[] | undefined;
    readonly references?: string | undefined;
    readonly default?: unknown;
}

/** The sentence a field's default earns, or `undefined` when it is a value of the field's type (or there is none). */
export function fieldDefaultViolation(field: DefaultJudgedField): string | undefined {
    if (field.default === undefined || field.default === null) return undefined;
    const type = get(field.type);
    const judged = { name: field.name, options: field.options, references: field.references };
    const refused = type.Validatable.validate(judged, field.default);
    // The catalog keeps a default as text (`default_value`), so an exported `0.3` or `false` is the string
    // it spells: a text the type refuses is still a default when what it spells is a value of the type.
    // The runtime reads a stored default the same two ways (`declaredDefaultOf`).
    if (refused && !spelledValueIsAccepted(type, judged, field.default)) {
        return `default does not match type ${field.type}: ${refused.message}`;
    }
    // The unit a coded magnitude carries (a `currency`'s code) is the capability's to name, not a type name's.
    const unit: unknown = type.CodedMagnitude?.unitOf(field.default);
    if (typeof unit === 'string' && !CurrencyCodeSchema.safeParse(unit).success) {
        return `default names code '${unit}', which is not an ISO 4217 code: three capital letters`;
    }
    return undefined;
}

function spelledValueIsAccepted(
    type: ReturnType<typeof get>,
    judged: { name: string; options?: readonly string[] | undefined; references?: string | undefined },
    stored: unknown,
): boolean {
    if (typeof stored !== 'string') return false;
    try {
        return type.Validatable.validate(judged, JSON.parse(stored) as unknown) === null;
    } catch {
        return false;
    }
}

export function validateFieldDefaults(contract: SystemContract): void {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        for (const field of entity.fields) {
            const options = resolveFieldOptions(field, contract.entities);
            // A vocabulary derived from an entity that does not resolve is `validateOptionSources`' to refuse.
            if (options === undefined && field.options_from !== undefined) continue;
            const violation = fieldDefaultViolation({ name: field.name, type: field.type, options, references: field.references, default: field.default });
            if (violation) errors.push(`Entity '${entity.name}', field '${field.name}': ${violation}`);
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}
