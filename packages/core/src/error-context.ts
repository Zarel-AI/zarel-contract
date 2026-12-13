// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The variable parts of an error of ours, each with its CLASS as its type
 * (`engineering-process` §6). An error of ours carries a fixed message; what varies — which entity,
 * which record — travels in its `context`, and every value there is one of two kinds:
 *
 *  - a {@link DeclarationName}: a name the tenant's contract declares (an entity, a field, a role, a
 *    section, an action, a contract), or one the platform's own code spells (an operation, a channel
 *    kind). Configuration, so a log record writes it as it is;
 *  - a {@link RowValue}: anything a request, a record or the model supplied — a record id, a user name,
 *    a field's value. A log record NEVER writes it: it serialises as {@link ROW_VALUE_REDACTED}.
 *
 * The kind is decided where the value is put in the context, by the type the constructor takes, not by
 * a judgement at the log line. Both are runtime classes so the logger can tell them apart after type
 * erasure: its walk serialises every value by `toJSON`, which is where a row value is withheld.
 * Text a person or the model reads is composed from the message and the context at that transition
 * ({@link composeErrorText}, `errorTextOf`), never in the log.
 */

/** What a log record, or anything else that serialises a context, writes for a row value. */
export const ROW_VALUE_REDACTED = '[row value]';

/** A declared name: configuration, written to a log as it is. */
export class DeclarationName {
    constructor(readonly name: string) {}

    toJSON(): string { return this.name; }

    toString(): string { return this.name; }
}

/** A value a request, a record or the model supplied: never written to a log. */
export class RowValue {
    constructor(readonly value: unknown) {}

    toJSON(): string { return ROW_VALUE_REDACTED; }

    toString(): string { return ROW_VALUE_REDACTED; }
}

/** One value of an error's context, or a list of them. */
export type ContextValue = DeclarationName | RowValue | readonly (DeclarationName | RowValue)[];

/** `name`, which the contract or the platform's code declares, as a context value. */
export function declared(name: string): DeclarationName {
    return new DeclarationName(name);
}

/** `value`, which a request, a record or the model supplied, as a context value. */
export function rowValue(value: unknown): RowValue {
    return new RowValue(value);
}

/** `name` as a declared context value, or absent when there is none. */
export function declaredIfAny(name: string | undefined): DeclarationName | undefined {
    return name === undefined ? undefined : declared(name);
}

/** `value` as a row value, or absent when there is none. */
export function rowValueIfAny(value: unknown): RowValue | undefined {
    return value === undefined ? undefined : rowValue(value);
}

/** How a value is spelled for its reader: a row value as it was supplied, never throwing. */
function spelled(value: unknown): string {
    if (value instanceof DeclarationName) return value.name;
    if (!(value instanceof RowValue)) return ROW_VALUE_REDACTED;
    if (typeof value.value === 'string') return value.value;
    try {
        return JSON.stringify(value.value) ?? String(value.value);
    } catch {
        return String(value.value);
    }
}

/**
 * The text a PERSON or the MODEL reads of `message` and `context` — an API error body, the assistant's
 * tool result: the fixed message, then every context value by its key, row values included, because
 * the reader is the caller whose request supplied them. Never handed to a logger.
 */
export function composeErrorText(message: string, context: { readonly [key: string]: ContextValue | undefined }): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(context)) {
        if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
        parts.push(`${key} ${Array.isArray(value) ? (value as readonly unknown[]).map(spelled).join(', ') : spelled(value)}`);
    }
    return parts.length === 0 ? message : `${message} (${parts.join('; ')})`;
}
