// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0134 QI-002 gate — display semantics live in the entity/catalog +
 * projection layer, NOT the field-type layer. The `field-types/` modules declare
 * relationship/display concerns a Non-Goal (NG-005 of ADR-0032); this fitness
 * test fails if any of them starts referencing `display_field`.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FIELD_TYPES_DIR = join(__dirname, '..', 'src', 'field-types');

function collectTsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            out.push(...collectTsFiles(full));
        } else if (entry.endsWith('.ts')) {
            out.push(full);
        }
    }
    return out;
}

describe('QI-002 — display_field stays out of the field-type layer', () => {
    it('no field-types/ module references display_field', () => {
        const offenders = collectTsFiles(FIELD_TYPES_DIR).filter(f =>
            readFileSync(f, 'utf8').includes('display_field'),
        );
        expect(offenders).toEqual([]);
    });
});
