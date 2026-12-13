// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { errorTextOf, stringCodeOf } from '@zarel-ai/core';

/**
 * What may be written of a document that failed to parse, as text an author reads.
 *
 * A YAML parser's message quotes the document back, code frame and all, and it is the library's text,
 * which no field carries (`engineering-process` §6). What the author needs from it is WHERE and WHAT:
 * its `code` (`BAD_INDENT`) and the line and column it reports on `linePos`. Duck-typed, as
 * `describeThrown` is, so a second copy of the parser in the tree reads the same. Any other failure
 * is `errorTextOf`'s: one of ours by its message and its context, any other by its class and code.
 */
export function parseFailureTextOf(error: unknown): string {
    const linePos = typeof error === 'object' && error !== null ? (error as { linePos?: unknown }).linePos : undefined;
    const at = Array.isArray(linePos) ? (linePos[0] as { line?: unknown; col?: unknown } | undefined) : undefined;
    const code = stringCodeOf(error);
    if (error instanceof Error && code !== undefined && typeof at?.line === 'number' && typeof at.col === 'number') {
        return `${error.name} ${code} at line ${at.line}, column ${at.col}`;
    }
    return errorTextOf(error);
}
