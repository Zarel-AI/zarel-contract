// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-type capability modules barrel. One `types/<name>.ts` per field type;
 * each default-exports a module built with `satisfies FieldTypeModule` (so its literal `meta.name`
 * survives). `registry.ts` assembles these into every derived union + handler map, so adding a type
 * is adding a module here and one line in this array + one row in `vocabulary.ts`.
 */
import type { FieldTypeName } from '../vocabulary.js';
import date from './date.js';
import datetime from './datetime.js';
import time from './time.js';
import period from './period.js';
import duration from './duration.js';
import currency from './currency.js';
import address from './address.js';
import geolocation from './geolocation.js';
import referenceArray from './reference-array.js';
import stringType from './string.js';
import numberType from './number.js';
import booleanType from './boolean.js';
import enumType from './enum.js';
import enumArray from './enum-array.js';
import reference from './reference.js';
import markdown from './markdown.js';

/**
 * The registered modules, in canonical vocabulary order. NOT annotated `: FieldTypeModule[]` — the
 * inferred tuple preserves each module's literal `meta.name`, which the exhaustiveness check below
 * reads. Every consumer still sees these as `FieldTypeModule` (each `satisfies` it).
 */
// In canonical vocabulary order (matches FIELD_TYPE_NAMES). Migration landed these in batch order
// (temporal → jsonb → scalar); the array is ordered canonically so `all()` and the assembled maps
// iterate in the same order as the vocabulary.
export const FIELD_TYPE_MODULES = [
    stringType,
    numberType,
    booleanType,
    enumType,
    enumArray,
    date,
    datetime,
    time,
    period,
    duration,
    reference,
    referenceArray,
    currency,
    address,
    geolocation,
    markdown,
];

// Compile-time exhaustiveness: every `FieldTypeName` MUST have
// exactly one module. Adding a type to the vocabulary WITHOUT a module makes `_MissingModule`
// non-`never`, so this assignment fails to compile — the "add a type via concern edits, no module"
// shortcut is a build error, across every derived map at once.
type _RegisteredName = typeof FIELD_TYPE_MODULES[number]['meta']['name'];
type _MissingModule = Exclude<FieldTypeName, _RegisteredName>;
const _exhaustive: [_MissingModule] extends [never] ? true
    : { readonly ERROR: 'field-type with no capability module'; readonly missing: _MissingModule } = true;
void _exhaustive;
