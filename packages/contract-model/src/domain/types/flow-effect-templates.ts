// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

/**
 * What a `flow` effect's payload value names, read ONE way by the publish that refuses a name that
 * will never be there and the matching engine that resolves it, so the two cannot disagree
 * on what is a template. Only a whole value is one: anything else is a literal, and answers
 * `undefined` here.
 */
const RECORD_TEMPLATE = /^\{\{\s*record\.([a-zA-Z0-9_]+)\s*\}\}$/;
const EVENT_TEMPLATE = /^\{\{\s*event\.([a-zA-Z0-9_]+)\s*\}\}$/;

/** The one `{{record.<f>}}` no field declares: the record's own id, which is not in its `data`. */
export const RECORD_ID_TEMPLATE_FIELD = 'id';

/** The `<f>` of a whole-value `{{record.<f>}}`. */
export function recordTemplateField(raw: string): string | undefined {
    return RECORD_TEMPLATE.exec(raw)?.[1];
}

/** The `<k>` of a whole-value `{{event.<k>}}`. */
export function eventTemplateField(raw: string): string | undefined {
    return EVENT_TEMPLATE.exec(raw)?.[1];
}

/** What a record-event flow effect holds when it assumes no role: only what every principal holds. */
export const FLOW_EFFECT_PUBLIC_AS_ROLE = 'public';
