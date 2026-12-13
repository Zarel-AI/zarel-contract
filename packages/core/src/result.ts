// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Result type for fallible operations
 *
 * All operations that can fail return Result<T, E> instead of throwing.
 * Throwing across layer boundaries is forbidden.
 */

export interface Ok<T> {
    readonly _tag: 'Ok';
    readonly value: T;
}

export interface Err<E> {
    readonly _tag: 'Err';
    readonly error: E;
}

export type Result<T, E> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
    return { _tag: 'Ok', value };
}

export function err<E>(error: E): Err<E> {
    return { _tag: 'Err', error };
}

export function isOk<T, E>(result: Result<T, E>): result is Ok<T> {
    return result._tag === 'Ok';
}

export function isErr<T, E>(result: Result<T, E>): result is Err<E> {
    return result._tag === 'Err';
}

export function map<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
    if (isOk(result)) {
        return ok(fn(result.value));
    }
    return result;
}

export function flatMap<T, U, E>(result: Result<T, E>, fn: (value: T) => Result<U, E>): Result<U, E> {
    if (isOk(result)) {
        return fn(result.value);
    }
    return result;
}

export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
    if (isOk(result)) {
        return result.value;
    }
    return fallback;
}

export function mapErr<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
    if (isErr(result)) {
        return err(fn(result.error));
    }
    return result as Result<T, F>;
}
