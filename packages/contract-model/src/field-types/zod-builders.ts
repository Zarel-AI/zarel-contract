// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Shared pure Zod builders for the capability modules. `buildStringZod` (string,
 * markdown) and `buildNumberZod` (number, duration) are layered with the field's own `constraints`
 * — data-driven by the constraint KEYS, never by field-type name — so two types share one builder
 * without duplication. Import surface: `zod` + the `FieldView` type only.
 */
import { z } from 'zod';
import type { FieldView } from './capabilities.js';
import { STRING_FORMATS, isStringFormatName, type StringFormatName } from './string-formats.js';

/**
 * Zod's NATIVE constructor per format, where one exists — a PRESENTATION mapping over the
 * `string-formats.ts` vocabulary, not a second copy of it. Keyed by `StringFormatName`, so a key
 * that is not an authorable format is a compile error and a newly implemented format is admitted
 * here by name. Deliberately PARTIAL: `phone` has no native constructor and contributes its REGEX
 * instead, which is a typed fact (`undefined`) rather than a silent gap.
 *
 * Why native at all: `z.email()` serializes to `{"type":"string","format":"email"}` in the JSON
 * Schema the model reads; a refinement serializes to a bare string and loses the hint.
 */
const NATIVE_FORMAT_ZOD: Partial<Record<StringFormatName, () => z.ZodString | z.ZodEmail | z.ZodURL | z.ZodISODateTime>> = {
    email: () => z.email(),
    uri: () => z.url(),
    url: () => z.url(),
    'date-time': () => z.iso.datetime(),
};

/**
 * The string Zod builder (relocated from mcp-server `buildStringZod`). Format picks the string
 * subtype first; pattern + length bounds layer on. A malformed `pattern` regex is skipped here
 * (FieldValidationService catches it at the write boundary).
 *
 * The format SET is read from `string-formats.ts`, not re-spelled: it used to be typed out in
 * three places that had to agree by hand — the publish schema, this builder, and the write
 * boundary's switch — with no gate, so a format could publish and be either unenforced or
 * invisible to the model.
 *
 * An UNRECOGNISED format degrades to a plain string HERE and is a hard error at the write
 * boundary, and that asymmetry is deliberate: this schema is LLM guidance, never the enforcement
 * boundary. Since `format` is a closed enum at publish, the branch is unreachable
 * through any published contract and exists for a direct-mutation seam.
 */
export function buildStringZod(view: FieldView): z.ZodTypeAny {
    const fmt = view.constraints?.format;
    const format = isStringFormatName(fmt) ? fmt : undefined;

    // The native constructor, when the format has one, must be the BASE: it is what carries the
    // `format` keyword into the serialized JSON Schema.
    const native = format ? NATIVE_FORMAT_ZOD[format] : undefined;
    let stringType = native ? native() : z.string();
    if (view.constraints?.pattern) {
        try {
            stringType = stringType.regex(new RegExp(view.constraints.pattern as string));
        } catch {
            // Malformed regex in constraints — skip Zod constraint; the write boundary catches it.
        }
    }
    if (view.constraints?.min_length !== undefined) {
        stringType = stringType.min(view.constraints.min_length as number);
    }
    if (view.constraints?.max_length !== undefined) {
        stringType = stringType.max(view.constraints.max_length as number);
    }

    // A format with no native constructor contributes its REGEX, not a refinement: `.regex()` keeps
    // the `pattern` keyword in the serialized JSON Schema (measured — a `.refine()` serializes to a
    // bare `{"type":"string"}` and the model loses the shape entirely). Same regex the enforcement
    // predicate uses, read from the one spec.
    //
    // A format with neither a native constructor nor a regex would be unexpressible here and gets
    // the refinement, which is honest about the loss rather than silently dropping the rule.
    if (format && !native) {
        const spec = STRING_FORMATS[format];
        return spec.pattern ? stringType.regex(spec.pattern) : stringType.refine(spec.test);
    }
    return stringType;
}

/**
 * The numeric Zod builder (relocated from mcp-server `buildNumberZod`), applying the JSON-Schema
 * draft-07 numeric bounds. Shared by `number` and the millisecond-backed `duration`.
 */
export function buildNumberZod(view: FieldView): z.ZodTypeAny {
    let numberType = z.number();
    const c = view.constraints;
    if (c?.minimum !== undefined) numberType = numberType.min(c.minimum as number);
    if (c?.maximum !== undefined) numberType = numberType.max(c.maximum as number);
    if (c?.exclusive_minimum !== undefined) numberType = numberType.gt(c.exclusive_minimum as number);
    if (c?.exclusive_maximum !== undefined) numberType = numberType.lt(c.exclusive_maximum as number);
    if (c?.multiple_of !== undefined) numberType = numberType.multipleOf(c.multiple_of as number);
    return numberType;
}
