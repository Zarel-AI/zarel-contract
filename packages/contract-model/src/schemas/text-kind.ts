// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ THE STRUCTURAL PLANE HOLDS HUMAN-LANGUAGE PROSE ONLY AT THE KEYS A CENSUS NAMES ══════════
 *
 * A contract's free text has three readers: a person (labels, descriptions, replies — the i18n
 * sidecars, one per locale), a matcher against the user's words (`aliases`, the sidecars too) and
 * the MODEL, as instruction. The structural file has no locale, so the only prose it may hold is the
 * model's, in one language, and the canonical body of a message a channel sends, whose other locales
 * are the sidecars'.
 *
 * `modelDirected` and `canonicalMessage` are how a structural key says which it is. The key carries
 * `x-zarel-text` in the schema the parser states and in the JSON Schema published from it, and
 * `tests/a-free-text-key-is-classified.test.ts` is the census: it walks that schema, holds every
 * marked key to a row whose policy names it, and fails a free-text key that carries neither a row nor
 * a declared reason it is not prose (an expression, a name, a pattern). The rule is
 * `docs/policies/contracts.md` §9m, as §10's expression-site table is for expressions.
 */
import type { z } from 'zod';

/** The key the classification is published under, in the schema and in the JSON Schema built from it. */
export const TEXT_KIND_KEY = 'x-zarel-text';
export const MODEL_DIRECTED = 'model-directed';
export const CANONICAL_MESSAGE = 'canonical-message';

/** A structural key whose text instructs or briefs the model. Apply it last: `modelDirected(z.string().max(500).optional())`. */
export function modelDirected<S extends z.ZodType>(schema: S): S {
    return schema.meta({ [TEXT_KIND_KEY]: MODEL_DIRECTED });
}

/** A structural key whose text is a message a person receives, in the canonical locale (the other locales' are the sidecars'). */
export function canonicalMessage<S extends z.ZodType>(schema: S): S {
    return schema.meta({ [TEXT_KIND_KEY]: CANONICAL_MESSAGE });
}
