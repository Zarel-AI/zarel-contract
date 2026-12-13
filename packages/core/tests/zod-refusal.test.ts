// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { zodRefusalMessage } from '../src/zod-refusal';

/**
 * `zodRefusalMessage` — the ONE rendering of a Zod refusal.
 *
 * It exists because four seams on the runtime plane had four spellings of it. The rows below
 * are about the thing all four copies got wrong, which no per-seam test could see: a ROOT-LEVEL
 * issue has an empty `path`, and `${path.join('.')}: ${message}` renders it with a leading
 * colon and no subject.
 */
describe('zodRefusalMessage', () => {
    it('a root-level issue renders as the message alone, with no leading colon', () => {
        // `Unrecognized key` and `expected object, received array` are BOTH root-level, and both
        // are the commonest refusal a `.strict()` body produces — so the broken rendering was
        // the one most callers saw.
        expect(zodRefusalMessage([{ path: [], message: 'Unrecognized key: "trace"' }]))
            .toBe('Unrecognized key: "trace"');
    });

    it('a nested issue keeps its dotted path as a prefix', () => {
        expect(zodRefusalMessage([{ path: ['items', 0, 'owner_name'], message: 'expected string' }]))
            .toBe('items.0.owner_name: expected string');
    });

    it('several issues join with a comma, mixing rooted and nested', () => {
        expect(zodRefusalMessage([
            { path: [], message: 'Unrecognized key: "zz"' },
            { path: ['tool'], message: 'expected string' },
        ])).toBe('Unrecognized key: "zz", tool: expected string');
    });

    it('no issues renders the empty string rather than a bare separator', () => {
        expect(zodRefusalMessage([])).toBe('');
    });
});
