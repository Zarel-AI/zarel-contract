// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The language a model-written reply is in (`conversation` §9).
 *
 * A reply's language is an INPUT of the reply, never something the model infers from the person's
 * message. It is an ISO 639-1 code from a closed set, so a value of this type is never text the
 * person wrote, and nothing of it reaches a prompt as an instruction. The set is the languages the
 * detector tells apart that have a living-language ISO 639-1 code: the constructed and the
 * unassigned ones the detector also knows (`eo`, `la`, `vo`, `tlh`, `ber`) are left out, because on
 * a product name or a code they were its most frequent wrong answers.
 */

export const REPLY_LANGUAGES = [
    'af', 'am', 'ar', 'be', 'bg', 'bn', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fr',
    'ga', 'gu', 'he', 'hi', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'kk', 'km', 'kn', 'ko', 'lt', 'lv',
    'mk', 'mn', 'my', 'nl', 'no', 'pl', 'pt', 'rn', 'ro', 'ru', 'sk', 'sr', 'sv', 'ta', 'te', 'th',
    'tk', 'tl', 'tr', 'tt', 'uk', 'ur', 'vi', 'yi', 'zh',
] as const;

/** An ISO 639-1 code from {@link REPLY_LANGUAGES}. */
export type ReplyLanguage = typeof REPLY_LANGUAGES[number];

const REPLY_LANGUAGE_SET: ReadonlySet<string> = new Set(REPLY_LANGUAGES);

export function isReplyLanguage(value: unknown): value is ReplyLanguage {
    return typeof value === 'string' && REPLY_LANGUAGE_SET.has(value);
}
