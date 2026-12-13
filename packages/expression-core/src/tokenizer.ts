// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The tokenizer for the unified expression grammar.
 *
 * Lexes the surface syntax of the grammar. Two things it does that a
 * minimal lexer would not, both deliberate:
 *
 * 1. **`&&`, `||` and `!` are recognised in order to be REJECTED**. A clean
 *    cut that emitted `unexpected character '&'` would give the worst possible diagnostic for the
 *    single most likely migration mistake. Each names its keyword replacement.
 * 2. **An identifier that lexes but does not match `[a-z][a-z0-9_]*` is rejected by name** rather
 *    than surfacing as an unexpected character partway through a word.
 */

import { declared, failureNameOf, ValidationError } from '@zarel-ai/core';

export class ExpressionParseError extends ValidationError {
    readonly cause?: Error;
    constructor(message: string, cause?: Error) {
        // The cause by its class and code: its message is a library's text.
        super([message], { entity: declared('expression'), ...(cause === undefined ? {} : { detail: declared(failureNameOf(cause)) }) });
        this.name = 'ExpressionParseError';
        this.cause = cause;
    }
}

export type TokenKind = 'number' | 'string' | 'ident' | 'op' | 'punct' | 'eof';

export interface Token {
    readonly kind: TokenKind;
    /** For `string`, the DECODED content; for every other kind, the source text. */
    readonly value: string;
    /** Byte offset of the token's first character, for error positioning. */
    readonly start: number;
}

/** `IDENT := [a-z][a-z0-9_]*` — the slug rule, hyphens excluded. */
const IDENT_RE = /^[a-z][a-z0-9_]*$/;

/** Two-character operators, matched before their one-character prefixes. */
const TWO_CHAR_OPS = ['==', '!=', '<=', '>='];
const ONE_CHAR_OPS = ['+', '-', '*', '/', '%', '<', '>'];
const PUNCT = ['(', ')', ',', '.', '@', '?', ':'];

/**
 * The symbolic logical operators, lexed solely to reject. `!=` is matched first (above), so a bare
 * `!` reaching here really is the negation operator rather than the head of an inequality.
 */
const REJECTED_SYMBOLIC: ReadonlyArray<readonly [string, string]> = [
    ['&&', 'use \'and\' instead of \'&&\''],
    ['||', 'use \'or\' instead of \'||\''],
    ['!', 'use \'not\' instead of \'!\''],
];

const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isIdentStart = (c: string): boolean => /[A-Za-z_]/.test(c);
const isIdentPart = (c: string): boolean => /[A-Za-z0-9_]/.test(c);

export function tokenize(expr: string): Token[] {
    const tokens: Token[] = [];
    let i = 0;

    while (i < expr.length) {
        const c = expr[i];

        if (/\s/.test(c)) { i++; continue; }

        // --- string literal (both quote styles) ---
        if (c === '\'' || c === '"') {
            const quote = c;
            const start = i;
            i++;
            let str = '';
            while (i < expr.length && expr[i] !== quote) {
                str += expr[i];
                i++;
            }
            if (i >= expr.length) {
                throw new ExpressionParseError(`Unterminated string literal in expression: ${expr}`);
            }
            i++; // closing quote
            tokens.push({ kind: 'string', value: str, start });
            continue;
        }

        // --- number literal ---
        if (isDigit(c)) {
            const start = i;
            while (i < expr.length && isDigit(expr[i])) i++;
            if (expr[i] === '.' && isDigit(expr[i + 1] ?? '')) {
                i++;
                while (i < expr.length && isDigit(expr[i])) i++;
            }
            if ((expr[i] === 'e' || expr[i] === 'E')) {
                const mark = i;
                let j = i + 1;
                if (expr[j] === '+' || expr[j] === '-') j++;
                if (isDigit(expr[j] ?? '')) {
                    i = j;
                    while (i < expr.length && isDigit(expr[i])) i++;
                } else {
                    i = mark; // not an exponent — leave the `e` to the identifier rule
                }
            }
            tokens.push({ kind: 'number', value: expr.slice(start, i), start });
            continue;
        }

        // --- symbolic logical operators: recognised only to reject ---
        // Checked BEFORE the operator table so `!` is diagnosed rather than lexed as unexpected,
        // and AFTER nothing — `!=` is in TWO_CHAR_OPS, which is consulted below, so the order here
        // matters: test the two-character operators first for the `!=` case.
        if (c === '!' && expr[i + 1] === '=') {
            tokens.push({ kind: 'op', value: '!=', start: i });
            i += 2;
            continue;
        }
        const rejected = REJECTED_SYMBOLIC.find(([sym]) => expr.startsWith(sym, i));
        if (rejected) {
            throw new ExpressionParseError(
                `Unsupported operator '${rejected[0]}' at position ${i}: ${rejected[1]}`,
            );
        }

        // --- operators ---
        const two = TWO_CHAR_OPS.find(op => expr.startsWith(op, i));
        if (two) {
            tokens.push({ kind: 'op', value: two, start: i });
            i += 2;
            continue;
        }
        if (ONE_CHAR_OPS.includes(c)) {
            tokens.push({ kind: 'op', value: c, start: i });
            i++;
            continue;
        }

        // --- punctuation ---
        if (PUNCT.includes(c)) {
            tokens.push({ kind: 'punct', value: c, start: i });
            i++;
            continue;
        }

        // --- identifier ---
        if (isIdentStart(c)) {
            const start = i;
            while (i < expr.length && isIdentPart(expr[i])) i++;
            const word = expr.slice(start, i);
            if (!IDENT_RE.test(word)) {
                throw new ExpressionParseError(
                    `Invalid identifier '${word}' at position ${start}: an identifier must match `
                    + '[a-z][a-z0-9_]* — lower-case, starting with a letter, words separated by \'_\'',
                );
            }
            tokens.push({ kind: 'ident', value: word, start });
            continue;
        }

        throw new ExpressionParseError(
            `Unexpected character '${c}' at position ${i} in expression: ${expr}`,
        );
    }

    tokens.push({ kind: 'eof', value: '', start: expr.length });
    return tokens;
}
