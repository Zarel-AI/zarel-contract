// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { isDomainError, type DomainErrorContext } from './domain-error.js';
import { composeErrorText, DeclarationName, ROW_VALUE_REDACTED } from './error-context.js';

/**
 * What a log record may carry of an error (`engineering-process` §6), decided by its TYPE:
 *
 *  - a `DomainError`, whose message is a literal (`lint-an-error-of-ours-builds-a-fixed-message`), keeps
 *    its message, its code and its context;
 *  - any other `Error` — a driver's, a library's, one nothing classified, or a class of ours that chose
 *    not to be a `DomainError`, whose name says what it is — is written as its class,
 *    its code, and its stack FRAMES, never its message: knex prefixes a driver error's message with
 *    the statement it ran and its bound values, so that text can hold row values;
 *  - of a `cause`, at any depth, only its class and code: never its message;
 *  - of a `DomainError`'s context, a declared name as it is and anything else — a row value, or a
 *    value no constructor typed — as {@link ROW_VALUE_REDACTED}.
 */
export interface LoggedError {
    readonly name: string;
    /** Present only for a `DomainError`. */
    readonly message?: string;
    readonly code?: string;
    /** A `DomainError`'s context: its declared names, every other value withheld. */
    readonly domainContext?: Readonly<Record<string, string | readonly string[]>>;
    readonly causeClass?: string;
    readonly causeCode?: string;
    readonly stack: readonly string[];
}

/**
 * A V8 frame, by its whole shape: `at <where> (<file>:<line>:<col>)` or `at <file>:<line>:<col>`.
 * Read by shape and not by skipping the message's lines, because V8 renders the stack's header once,
 * when `stack` is first read, and knex rewrites the message after that: the count of the message's
 * lines now is not the count of header lines then.
 */
const FRAME = /^\s+at (?:.+ \((?:.+):\d+:\d+\)|(?:.+):\d+:\d+|.+ \(native\)|.+ \(<anonymous>\))$/;
/** A SpiderMonkey or JavaScriptCore frame, as Firefox and Safari write one: `<where>@<url>:<line>:<col>`. */
const BROWSER_FRAME = /^[^\s@]*@\S+:\d+:\d+$/;

/** The stack frames of `value`, without the header that repeats its message. */
export function stackFramesOf(value: unknown): string[] {
    return value instanceof Error && typeof value.stack === 'string'
        ? value.stack.split('\n').filter((line) => FRAME.test(line) || BROWSER_FRAME.test(line)).map((line) => line.trim())
        : [];
}

/** A string `code` on `value` — a `DomainError` code or a pg SQLSTATE — and nothing else. */
export function stringCodeOf(value: unknown): string | undefined {
    const code = typeof value === 'object' && value !== null && 'code' in value ? (value as { code?: unknown }).code : undefined;
    return typeof code === 'string' ? code : undefined;
}

function loggableContextValue(value: unknown): string {
    return value instanceof DeclarationName ? value.name : ROW_VALUE_REDACTED;
}

/** A context reduced by the type of each value: a declared name kept, anything else withheld. */
function loggableContextOf(context: DomainErrorContext): Record<string, string | readonly string[]> {
    const out: Record<string, string | readonly string[]> = {};
    for (const [key, value] of Object.entries(context)) {
        if (value === undefined) continue;
        out[key] = Array.isArray(value) ? value.map(loggableContextValue) : loggableContextValue(value);
    }
    return out;
}

/** `err` reduced to what a log record may carry of it: {@link LoggedError}. */
export function loggableErrorOf(err: Error): LoggedError {
    const cause = 'cause' in err ? (err as { cause?: unknown }).cause : undefined;
    const code = stringCodeOf(err);
    const causeCode = stringCodeOf(cause);
    return {
        name: err.name,
        ...(isDomainError(err) ? { message: err.message } : {}),
        ...(code === undefined ? {} : { code }),
        ...(isDomainError(err) ? { domainContext: loggableContextOf(err.context) } : {}),
        ...(cause instanceof Error ? { causeClass: cause.name } : {}),
        ...(causeCode === undefined ? {} : { causeCode }),
        stack: stackFramesOf(err),
    };
}

/**
 * A failure named by what may be written of it anywhere — its class and its code, never its message:
 * `TypeError`, `error 57P01` for a driver error whose class is `error`. For the message of another error built from a caught one.
 */
export function failureNameOf(value: unknown): string {
    const code = stringCodeOf(value);
    const name = value instanceof Error ? value.name : typeof value;
    return code === undefined ? name : `${name} ${code}`;
}

/** A context's declared names alone: what may be written of it anywhere, a row value being left out. */
function declaredPartsOf(context: DomainErrorContext): DomainErrorContext {
    const out: Record<string, DomainErrorContext[string]> = {};
    for (const [key, value] of Object.entries(context)) {
        if (value instanceof DeclarationName) out[key] = value;
        else if (Array.isArray(value)) {
            const names = (value as readonly unknown[]).filter((v): v is DeclarationName => v instanceof DeclarationName);
            if (names.length > 0) out[key] = names;
        }
    }
    return out;
}

/**
 * What may be written of a failure as TEXT anywhere, a log's field or a result a caller reads, because
 * it holds no row value: a `DomainError` by its fixed message and its declared parts, any other by
 * {@link failureNameOf}, never by its message. A reader who supplied the row values reads {@link errorTextOf} instead.
 */
export function failureTextOf(value: unknown): string {
    return isDomainError(value) ? composeErrorText(value.message, declaredPartsOf(value.context)) : failureNameOf(value);
}

/**
 * The text a PERSON or the MODEL reads of a failure, at the REST edge that answers them — an API error
 * body, a tool result: a `DomainError` by its fixed message and its context, row values included
 * ({@link composeErrorText}), because that reader is the caller whose request supplied them; any other
 * by {@link failureTextOf}. Never handed to a logger: a log record takes the error itself.
 */
export function errorTextOf(value: unknown): string {
    return isDomainError(value) ? composeErrorText(value.message, value.context) : failureTextOf(value);
}
