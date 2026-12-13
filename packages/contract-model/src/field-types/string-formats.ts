// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The `constraints.format` vocabulary — ONE declaration of which formats exist, what each
 * accepts, and how each appears in a generated JSON Schema.
 *
 * WHY THIS FILE EXISTS. `format` was declared `z.string().optional()`: any word at all
 * published clean, and the runtime implemented exactly five. Everything else logged a warning
 * nobody reads and validated NOTHING — `format: slug` looked like a rule and was an
 * annotation. That is the worst of the three available behaviours, because the author's
 * intent is recorded, accepted, and then dropped.
 *
 * The set was spelled in THREE places that had to agree by hand: the publish schema
 * (`constraint-schemas.ts`), the write-boundary validator (`validateFormat`'s switch), and
 * the MCP tool-schema builder (`zod-builders.ts`'s ternary chain). Adding a format meant
 * editing three files and there was no gate; missing one meant a format that publishes and
 * either validates nothing or is invisible to the LLM. So the set lives here and all three
 * derive from it.
 *
 * WHAT EACH ENTRY OWNS:
 *   • `test`     — the predicate the write boundary enforces. Pure, total, never throws.
 *   • `expected` — the operator-facing name in the 422 (`expected "phone (E.164)"`).
 *   • `pattern`  — the regex the predicate IS, when it is one, so the tool schema keeps its hint.
 *
 * The MCP tool schema needs one thing more — zod's NATIVE constructor for a format, because
 * `z.email()` serializes to `{"type":"string","format":"email"}` in the JSON Schema the model
 * reads while a refinement serializes to a bare string and loses the hint. That mapping lives
 * in `zod-builders.ts` keyed by `StringFormatName`, so it is a PRESENTATION choice over this
 * set rather than a second copy of it: zod 4's format types (`ZodEmail`, `ZodURL`,
 * `ZodISODateTime`) are siblings of `ZodString`, not subclasses, so they cannot be expressed as
 * one factory signature here without widening the chain the builder depends on.
 *
 * Import surface: NOTHING. A zero-import leaf, like `vocabulary.ts` — which is what lets the
 * publish schema, a type module, the write boundary and (through the registry barrel) a browser
 * bundle all read it with no cycle and no transitive weight.
 */
export interface StringFormatSpec {
    /** Pure predicate — true when `value` satisfies this format. */
    readonly test: (value: string) => boolean;
    /** The `expected` field of the violation an operator reads. */
    readonly expected: string;
    /**
     * The regex the predicate IS, when it is one — so the MCP tool-schema builder can layer it as
     * `.regex(...)` and keep the `pattern` keyword in the JSON Schema the model reads.
     *
     * Measured: `z.string().regex(E164)` serializes to `{"type":"string","pattern":"^\\+?[1-9]..."}`
     * while `z.string().refine(test)` serializes to a bare `{"type":"string"}`. A format with a
     * regex but no native zod constructor (today: `phone`) would otherwise tell the model nothing
     * about the shape it must produce, and the model would learn the rule only by having a tool
     * call rejected. `test` stays the enforcement path; this is the same regex, not a second one.
     */
    readonly pattern?: RegExp;
}

// Kept verbatim from the validators these replace — the regexes ARE the shipped behaviour and
// tightening one is a separate, deliberate change with its own golden diff.
const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const E164 = /^\+?[1-9]\d{1,14}$/;

function isParseableUrl(value: string): boolean {
    try {
        new URL(value);
        return true;
    } catch {
        return false;
    }
}

/**
 * The literal map. `as const satisfies` is what lets `StringFormatName` be DERIVED from the keys
 * instead of typed twice — but it also narrows each entry to exactly the properties it writes, so
 * the four entries without a `pattern` end up with no such property at all and an indexed read of
 * `.pattern` stops compiling. `STRING_FORMATS` below re-exports it widened to the interface, which
 * is the shape every consumer wants; the narrow literal exists only to produce the key union.
 */
/**
 * A language tag with an optional region (`es`, `es-AR`, `pt-BR`, `en-US`, `es-419`): a 2-3 letter language subtag, then
 * `-` and a 2-letter or 3-digit region. Case-insensitive on input. It is what a person's language arrives as (a CRM, a
 * form, a browser), and what a `format: locale` field accepts: the field takes any language, and only rendering is
 * limited to `SUPPORTED_LOCALES`. `parser/locale.ts` reads it for `languageSubtag`: one source.
 */
export const LANGUAGE_TAG_PATTERN: RegExp = /^([A-Za-z]{2,3})(?:-(?:[A-Za-z]{2}|\d{3}))?$/;

const LOCALE = LANGUAGE_TAG_PATTERN;

/** Some non-whitespace character: all an identity document number is asserted to be. */
const NON_BLANK = /\S/;

const SPECS = {
    email: {
        test: (v) => EMAIL.test(v),
        expected: 'email',
    },
    uri: {
        test: isParseableUrl,
        expected: 'uri',
    },
    url: {
        test: isParseableUrl,
        expected: 'url',
    },
    'date-time': {
        // `Date.parse` is deliberately what ships: it is what the write boundary has always
        // accepted, and narrowing it to strict ISO-8601 would reject values already stored.
        test: (v) => !Number.isNaN(Date.parse(v)),
        expected: 'date-time',
    },
    // An identity document's number (a national id, a passport): the shape of one is the issuing country's, not
    // ours, so the format asserts only a non-blank value. What it is FOR is classification: publish refuses it
    // without a declared `personal` (`personalDataViolations`), where a name heuristic could never be sure.
    identity_document: {
        test: (v) => NON_BLANK.test(v),
        expected: 'identity document number',
        pattern: NON_BLANK,
    },
    // A person's language: a language tag with an optional region (`es`, `es-AR`, `pt-BR`). Declaring it on a field marks that field as the language of the
    // person the record is, which the runtime reads to render a message's template in their language. A value that is no locale code is refused
    // at the write; one the contract has no text in falls to the next link of the locale chain, never to another person's language.
    locale: {
        test: (v) => LOCALE.test(v),
        expected: 'locale (es, es-AR, pt-BR)',
        pattern: LOCALE,
    },
    phone: {
        test: (v) => E164.test(v),
        expected: 'phone (E.164)',
        pattern: E164,
    },
} as const satisfies Record<string, StringFormatSpec>;

export type StringFormatName = keyof typeof SPECS;

/** The vocabulary, widened to the interface so an indexed read sees the optional `pattern`. */
export const STRING_FORMATS: Readonly<Record<StringFormatName, StringFormatSpec>> = SPECS;

/**
 * The authorable format names. `z.enum` needs a non-empty tuple, and asserting the tuple
 * shape here rather than casting keeps the enum derived from the map — the whole point of
 * the file. A format added to `STRING_FORMATS` becomes authorable in the same edit.
 */
export const STRING_FORMAT_NAMES = Object.keys(SPECS) as [StringFormatName, ...StringFormatName[]];

export function isStringFormatName(value: unknown): value is StringFormatName {
    return typeof value === 'string' && Object.hasOwn(SPECS, value);
}
