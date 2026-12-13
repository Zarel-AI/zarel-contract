// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// A document that failed to parse is named by its code and position, never by the parser's message,
// which quotes the document back.
import YAML from 'yaml';
import { ValidationError } from '@zarel-ai/core';
import { parseFailureTextOf } from '../src/parser/parse-failure-text';

function thrownBy(text: string): unknown {
    try {
        YAML.parse(text);
    } catch (e) {
        return e;
    }
    throw new Error('the document parsed');
}

describe('parseFailureTextOf', () => {
    it('names a YAML error by its code, line and column, and quotes none of the document', () => {
        const e = thrownBy('entities:\n  - name: tickets\n   fields: secret-value-here\n');
        const text = parseFailureTextOf(e);
        expect(text).toMatch(/^YAML\w*Error [A-Z_]+ at line \d+, column \d+$/);
        expect(text).not.toContain('secret-value-here');
    });

    it('keeps the words of one of ours, and names any other error by its class', () => {
        expect(parseFailureTextOf(new ValidationError(['depth exceeded']))).toBe('Validation failed (errors depth exceeded)');
        expect(parseFailureTextOf(new Error('update "t" set "v" = \'x\''))).toBe('Error');
    });
});
