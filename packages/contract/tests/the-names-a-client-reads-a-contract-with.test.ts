// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The names the entry holds for a client that reads a contract it authors (a console, a test of its own contract): each answers
 * what its caller reads off it, over a contract written here (a public root reads nothing of the engine's tree).
 */
import {
    ContractParser, SUPPORTED_LOCALES, asksAHuman, fieldModelVisibility, iterateGrants, parseContractSemantic, resolveFieldOptions,
    statementAction, statementQualifiers,
} from '../src/index.js';

const CONTRACT = `spec_version: "1.0"
metadata:
  name: support
roles:
  - name: admin
  - name: agent
entities:
  - name: people
    data_subject: true
    fields:
      - name: full_name
        type: string
        personal: true
      - name: nickname
        type: string
        personal: true
        model: visible
      - name: shout
        type: string
        compute:
          expression: full_name
  - name: tickets
    fields:
      - name: title
        type: string
      - name: status
        type: enum
        options: [open, closed]
      - name: copy_of_status
        type: enum[]
        options_from: tickets.fields
authorization:
  - role: agent
    grants:
      - on: records/tickets
        actions:
          - read:
              fields:
                kind: all
          - update:
              fields:
                kind: only
                only:
                  - field: title
`;

describe('a client reading a contract it authors', () => {
    const contract = ContractParser.parse(CONTRACT);

    it('reads each grant statement\'s action and its qualifiers', () => {
        const statements = (contract.authorization ?? []).flatMap((entry) => entry.grants.flatMap((grant) => grant.actions));
        expect([...iterateGrants(contract.authorization ?? [])].map((grant) => grant.action)).toEqual(['read', 'update']);
        expect(statements.map(statementAction)).toEqual(['read', 'update']);
        expect(statements.map((statement) => (statementQualifiers(statement)?.fields as { kind?: string } | undefined)?.kind)).toEqual(['all', 'only']);
    });

    it('reads what the model may see of a field, through a computation', () => {
        const visibility = fieldModelVisibility(contract.entities);
        expect({
            personal: visibility('people', 'full_name'),
            opened: visibility('people', 'nickname'),
            computedFromPersonal: visibility('people', 'shout'),
            plain: visibility('tickets', 'title'),
            unknown: visibility('nobody', 'nothing'),
        }).toEqual({ personal: 'reference', opened: 'visible', computedFromPersonal: 'reference', plain: 'visible', unknown: 'reference' });
    });

    it('resolves a field\'s options from the field it names', () => {
        const entities = contract.entities as Parameters<typeof resolveFieldOptions>[1];
        const derived = contract.entities.find((e) => e.name === 'tickets')?.fields.find((f) => f.name === 'copy_of_status');
        expect([...(resolveFieldOptions(derived as never, entities) ?? [])]).toEqual(['title', 'status', 'copy_of_status']);
    });

    it('tells a check that asks a human from one that does not', () => {
        expect([asksAHuman({ approved_by: 'actor' }), asksAHuman({ approved_by: 'others' }), asksAHuman({ approved_by: 'nobody' }), asksAHuman({})]).toEqual([true, true, false, false]);
    });

    it('names the locales a contract may be labelled in', () => {
        expect([...SUPPORTED_LOCALES]).toEqual(expect.arrayContaining(['en', 'es']));
    });

    it('reads a semantic sidecar and refuses a document that is not one', () => {
        const sidecar = parseContractSemantic('entities:\n  tickets:\n    label: Tickets\n');
        expect(sidecar.entities?.tickets).toBeDefined();
        expect(() => parseContractSemantic('entities: 3\n')).toThrow();
    });
});
