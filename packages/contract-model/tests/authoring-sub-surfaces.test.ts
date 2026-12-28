// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What the narrow authoring sub-surfaces export and do not: `/schemas` holds type shapes, `/validators` the parser.
 * Compile-time: ts-jest fails when the `@ts-expect-error` line stops being an error.
 */
import type { ContractEntity, FieldRecord, PolicyRecord, EntityRecord, RoleRecord } from '../src/authoring/schemas/index.js';
// @ts-expect-error /schemas does not re-export the parser class
import { ContractParser as _ContractParserFromSchemas } from '../src/authoring/schemas/index.js';
import { ContractParser } from '../src/authoring/validators/index.js';

describe('authoring sub-surfaces', () => {
    it('/validators exports the parser', () => {
        expect(typeof ContractParser).toBe('function');
    });

    it('/schemas exports the type shapes', () => {
        const shapes: readonly (ContractEntity | FieldRecord | PolicyRecord | EntityRecord | RoleRecord | undefined)[] = [undefined];
        expect(shapes).toHaveLength(1);
    });
});
