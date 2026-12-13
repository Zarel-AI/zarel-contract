// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ONE type definition serves entity fields, flow schemas and flow trigger inputs.
 *
 * A flow schema and a trigger input are declared by `ValueDeclarationSchema`, which is the entity field's own
 * rule chain, so a type name is accepted in one place only when `FIELD_TYPE_NAMES` has it, and a constraint is the
 * field type's own. The transient type set (`integer`, `object`, `array`, `uuid`, `iso8601`, a `format` enum) is not
 * a second vocabulary kept beside it: nothing of it is left to parse.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { FIELD_TYPE_NAMES } from '../../src/field-types/vocabulary';
import * as parser from '../../src/parser/index';
import { ContractParser } from '../../src/parser/index';

const SRC = path.resolve(__dirname, '../../src');
const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []);

const DOC = (schemaField: string, input: string): string => `
spec_version: "1.0"
metadata: { domain: test }
roles: [{ name: clerk }]
entities: [{ name: orders, fields: [{ name: title, type: string }] }]
schemas: [{ name: req, fields: [${schemaField}] }]
capabilities:
  - { name: check_it, type: validation, config: { schema_ref: req } }
flows:
  - name: f
    trigger: { type: conversational, intent: x, inputs: [${input}] }
    steps: [{ name: s, capability: check_it, input: { a: "{{trigger.payload.a}}" } }]
    on_completion: [{ name: done }]
`;

describe('one type vocabulary serves fields, schemas and trigger inputs', () => {
    it('accepts every field type name in a schema field and in a trigger input', () => {
        const needsMore: Record<string, string> = {
            enum: ', options: [x]', 'enum[]': ', options: [x]', reference: ', references: orders', 'reference[]': ', references: orders',
            currency: ', config: { default_currency: USD }',
        };
        for (const type of FIELD_TYPE_NAMES) {
            const extra = needsMore[type] ?? '';
            const decl = `{ name: a, type: "${type}"${extra} }`;
            expect(() => ContractParser.parse(DOC(decl, decl))).not.toThrow();
        }
    });

    it.each(['integer', 'object', 'array', 'uuid', 'iso8601', 'text'])('refuses the type %s in a schema field and in a trigger input', (type) => {
        const decl = `{ name: a, type: ${type} }`;
        expect(() => ContractParser.parse(DOC(decl, '{ name: a, type: string }'))).toThrow();
        expect(() => ContractParser.parse(DOC('{ name: a, type: string }', decl))).toThrow();
    });

    it('enforces a type\'s own constraints on a schema field, as on an entity field', () => {
        expect(() => ContractParser.parse(DOC('{ name: a, type: number, constraints: { min_length: 2 } }', '{ name: a, type: string }'))).toThrow();
        expect(() => ContractParser.parse(DOC('{ name: a, type: number, constraints: { exclusive_minimum: 0, maximum: 5 } }', '{ name: a, type: string }'))).not.toThrow();
    });

    it('exports nothing of the transient type set, and no source names it', () => {
        expect(Object.keys(parser).filter((k) => /Transient(Property|Type)/.test(k))).toEqual([]);
        const offenders = sources(SRC).filter((f) => /TransientProperty\b|format: z\.enum\(\['uuid'/.test(fs.readFileSync(f, 'utf8')));
        expect(offenders).toEqual([]);
    });
});
