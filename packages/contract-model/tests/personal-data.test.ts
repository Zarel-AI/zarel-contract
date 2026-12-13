// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0153 D1, D2 — a field declared `personal`, and the data subject it belongs to.
 *
 * QI-2: publish refuses each combination D1 and D2 name, each beside a control that passes. Four
 * layers, because each can fail alone and the others stay green over it:
 *   - the SHAPE (`FieldSchema` and `EntitySchema` are `.strict()`);
 *   - the CONTRACT question — does the database read this field? does an erasure reach it? —
 *     answered at publish through the same `ContractParser.parse` a publish runs;
 *   - the STORED contract: the same pass through `storedContractShapeOf`, which a granular edit is
 *     judged by, reading the loaded spelling (`is_personal`, `is_required`);
 *   - the ROUND TRIP: the export must emit it, or a download-and-republish stores the value in `data`.
 */

import { ContractParser } from '../src/parser/contract-parser';
import {
    personalDataViolations, unclassifiedPersonalFieldViolations, publishedFieldChangeRefusals, publishedSubjectChangeRefusals,
    type PersonalDataShape, type PublishedFieldChange, type PublishedSubjectChange,
} from '../src/parser/contract-validator-personal';
import { storedContractShapeOf, type StoredContractSource } from '../src/parser/contract-validator-stored';
import { EntitySchema, FieldSchema } from '../src/parser/entity-schemas';
import { EntitySerializer } from '../src/serializer';
import type { EntityWithDetails } from '../src/domain/types/schema';

/** A contract with a data subject `customers`, a bound `orders`, and an unbound `notes`. */
function contractYaml(overrides: {
    readonly customerFields?: string[];
    readonly customerExtra?: string[];
    readonly orderFields?: string[];
    readonly orderExtra?: string[];
    readonly noteFields?: string[];
    readonly extraEntities?: string[];
} = {}): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: personal_test',
        'roles:',
        '  - name: agent',
        'entities:',
        '  - name: customers',
        ...(overrides.customerExtra ?? ['    data_subject: true']),
        '    fields:',
        '      - name: code',
        '        type: string',
        '        constraints: { unique: true }',
        '      - name: email',
        '        type: string',
        '        personal: true',
        ...(overrides.customerFields ?? []),
        '  - name: orders',
        ...(overrides.orderExtra ?? ['    subject_field: customer']),
        '    fields:',
        '      - name: customer',
        '        type: reference',
        '        references: customers',
        '        required: true',
        '      - name: delivery_address',
        '        type: string',
        '        personal: true',
        ...(overrides.orderFields ?? []),
        '  - name: notes',
        '    fields:',
        '      - name: body',
        '        type: string',
        ...(overrides.noteFields ?? []),
        ...(overrides.extraEntities ?? []),
    ].join('\n');
}

describe('personal and the subject binding — shape (ADR-0153)', () => {
    it('a field may declare personal, and absent is not personal (no default is materialised)', () => {
        const declared = FieldSchema.safeParse({ name: 'email', type: 'string', personal: true });
        expect(declared.success && declared.data.personal).toBe(true);
        const absent = FieldSchema.safeParse({ name: 'email', type: 'string' });
        expect(absent.success && absent.data.personal).toBeUndefined();
    });

    it('refuses a personal that is not a boolean', () => {
        expect(FieldSchema.safeParse({ name: 'email', type: 'string', personal: 'yes' }).success).toBe(false);
    });

    it('an entity may declare data_subject, or subject_field, and not both', () => {
        expect(EntitySchema.safeParse({ name: 'customers', fields: [], data_subject: true }).success).toBe(true);
        expect(EntitySchema.safeParse({ name: 'orders', fields: [], subject_field: 'customer' }).success).toBe(true);
        const both = EntitySchema.safeParse({ name: 'orders', fields: [], data_subject: true, subject_field: 'customer' });
        expect(both.success).toBe(false);
        expect(both.error?.issues[0]?.message).toMatch(/both "data_subject" and "subject_field"/);
    });
});

describe('personal and the subject binding — publish refuses what the database would read (ADR-0153 D1)', () => {
    it('CONTROL: a personal field on the subject and on a bound entity publishes', () => {
        const parsed = ContractParser.parse(contractYaml());
        expect(parsed.entities[0].data_subject).toBe(true);
        expect(parsed.entities[0].fields[1].personal).toBe(true);
        expect(parsed.entities[1].subject_field).toBe('customer');
    });

    it.each([
        ['unique', ['      - name: tax_id', '        type: string', '        personal: true', '        constraints: { unique: true }'],
            /field 'tax_id' is personal and unique/],
        ['of a referential type', ['      - name: referrer', '        type: reference', '        references: customers', '        personal: true'],
            /field 'referrer' is personal and of the referential type 'reference'/],
        ['of a referential collection type', ['      - name: friends', '        type: reference[]', '        references: customers', '        personal: true'],
            /field 'friends' is personal and of the referential type 'reference\[\]'/],
        ['driven by a state machine', [
            '      - name: stage', '        type: enum', '        options: [new, known]', '        default: new', '        personal: true',
            '        transitions:', '          - { name: new->known }',
        ], /field 'stage' is personal and driven by a state machine/],
    ])('refuses a personal field %s', (_label, field, message) => {
        expect(() => ContractParser.parse(contractYaml({ customerFields: field }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(message)]) }));
    });

    it.each([
        ['unique', ['      - name: tax_id', '        type: string', '        constraints: { unique: true }']],
        ['a reference', ['      - name: referrer', '        type: reference', '        references: customers']],
        ['state-driven', [
            '      - name: stage', '        type: enum', '        options: [new, known]', '        default: new',
            '        transitions:', '          - { name: new->known }',
        ]],
    ])('CONTROL: the same field %s, not personal, publishes', (_label, field) => {
        expect(() => ContractParser.parse(contractYaml({ customerFields: field }))).not.toThrow();
    });

    it('refuses a personal users name, which is sealed under the person\'s own key already, and publishes another personal users field', () => {
        const users = (nameExtra: string[], extraFields: string[] = []): string[] => [
            '  - name: users', '    subject_field: customer', '    fields:',
            '      - name: customer', '        type: reference', '        references: customers', '        required: true',
            '      - name: name', '        type: string', ...nameExtra, ...extraFields,
        ];
        expect(() => ContractParser.parse(contractYaml({ extraEntities: users(['        personal: true']) })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Entity 'users', field 'name' is personal, and it is what a person signs in by/)]) }));
        expect(() => ContractParser.parse(contractYaml({
            extraEntities: users([], ['      - name: phone', '        type: string', '        personal: true']),
        }))).not.toThrow();
    });

    it('refuses a personal field named in default_sort, and publishes the same order over a plain field', () => {
        expect(() => ContractParser.parse(contractYaml({
            customerExtra: ['    data_subject: true', '    default_sort: [{field: email, dir: asc}]'],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/default_sort field 'email' is personal/)]) }));
        expect(() => ContractParser.parse(contractYaml({
            customerExtra: ['    data_subject: true', '    default_sort: [{field: code, dir: asc}]'],
        }))).not.toThrow();
    });

    it('refuses a personal entity display_field, and publishes a plain one', () => {
        expect(() => ContractParser.parse(contractYaml({ customerExtra: ['    data_subject: true', '    display_field: email'] })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Entity 'customers': display_field 'email' is personal/)]) }));
        expect(() => ContractParser.parse(contractYaml({ customerExtra: ['    data_subject: true', '    display_field: code'] })))
            .not.toThrow();
    });

    it('refuses a reference whose display_field is personal on its target, and publishes a plain one', () => {
        const display = (field: string): string => contractYaml({
            noteFields: ['      - name: about', '        type: reference', '        references: customers', `        display_field: ${field}`],
        });
        expect(() => ContractParser.parse(display('email')))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/field 'about': display_field 'email' of 'customers' is personal/)]) }));
        expect(() => ContractParser.parse(display('code'))).not.toThrow();
    });
});

describe('personal and the subject binding — publish refuses a value no erasure reaches (ADR-0153 D2)', () => {
    it('refuses a personal field on an entity that is neither the subject nor bound to it', () => {
        expect(() => ContractParser.parse(contractYaml({ noteFields: ['      - name: phone', '        type: string', '        personal: true'] })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/field 'phone' is personal, and the entity is neither the data subject nor bound to it/)]) }));
    });

    it('admits a personal field on `users` bound to no subject, which is a subject of its own (Amendment 19)', () => {
        const people = (fields: readonly string[]): readonly string[] =>
            personalDataViolations({ entities: [{ name: 'users', fields: [{ name: 'name', type: 'string' }, { name: 'phone', type: 'string', personal: true }] }, ...fields.map((name) => ({ name, fields: [{ name: 'phone', type: 'string', personal: true }] }))] });
        expect(people([])).toEqual([]);
        // CONTROL: the same field on another unbound entity is refused.
        expect(people(['members']).join('\n')).toMatch(/Entity 'members', field 'phone' is personal, and the entity is neither/);
    });

    it('refuses a personal field once its entity\'s binding is withdrawn', () => {
        expect(() => ContractParser.parse(contractYaml({ orderExtra: [] })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Entity 'orders', field 'delivery_address' is personal, and the entity is neither/)]) }));
    });

    it('refuses two data subject entities', () => {
        expect(() => ContractParser.parse(contractYaml({
            extraEntities: ['  - name: patients', '    data_subject: true', '    fields:', '      - name: mrn', '        type: string'],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Entities 'customers', 'patients' each declare data_subject/)]) }));
    });

    it('refuses a subject_field when no entity is the data subject', () => {
        expect(() => ContractParser.parse(contractYaml({ customerExtra: [], customerFields: [] })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Entity 'orders': subject_field 'customer' binds its records to a data subject, and no entity declares data_subject/)]) }));
    });

    it('refuses a subject_field naming no field', () => {
        expect(() => ContractParser.parse(contractYaml({ orderExtra: ['    subject_field: buyer'] })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/subject_field 'buyer' does not exist on the entity/)]) }));
    });

    it('refuses a subject_field that is not a reference to the data subject', () => {
        expect(() => ContractParser.parse(contractYaml({
            orderExtra: ['    subject_field: note'],
            orderFields: ['      - name: note', '        type: reference', '        references: notes', '        required: true'],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/subject_field 'note' must be a 'reference' to the data subject entity 'customers', and it is a reference to 'notes'/)]) }));
        expect(() => ContractParser.parse(contractYaml({
            orderExtra: ['    subject_field: buyers'],
            orderFields: ['      - name: buyers', '        type: reference[]', '        references: customers', '        required: true'],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/subject_field 'buyers' must be a 'reference' to the data subject entity 'customers', and it is of type 'reference\[\]'/)]) }));
    });

    it('refuses a subject_field that is not required', () => {
        expect(() => ContractParser.parse(contractYaml({
            orderExtra: ['    subject_field: buyer'],
            orderFields: ['      - name: buyer', '        type: reference', '        references: customers'],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/subject_field 'buyer' must be required/)]) }));
    });
});

describe('personal and the subject binding — predicates the fact reader asks in SQL (ADR-0153 D1)', () => {
    const shape = (field: string): PersonalDataShape => ({
        entities: [
            { name: 'customers', data_subject: true, fields: [
                { name: 'email', type: 'string', personal: true },
                { name: 'tier', type: 'string' },
            ] },
        ],
        actions: [{ name: 'upgrade', preconditions: [{ entity: 'customers', field }] }],
    });

    it('refuses an action precondition reading a personal field', () => {
        expect(personalDataViolations(shape('email'))).toEqual([
            expect.stringMatching(/^Action 'upgrade': preconditions\[0\] reads 'customers.email', which is personal/),
        ]);
    });

    it('CONTROL: the same predicates over a plain field are not refused', () => {
        expect(personalDataViolations(shape('tier'))).toEqual([]);
    });
});

describe('personal and the subject binding — over the contract as stored (the deferred-publish seam)', () => {
    const stored = (overrides: { readonly isRequired?: boolean; readonly isPersonal?: boolean } = {}): StoredContractSource => ({
        entities: [
            {
                name: 'customers', data_subject: true,
                fields: [{ name: 'email', field_type: 'string', is_required: false, is_personal: overrides.isPersonal ?? true }],
            },
            {
                name: 'orders', subject_field: 'customer',
                default_sort: [{ field: 'customer', dir: 'asc' }],
                fields: [{ name: 'customer', field_type: 'reference', references: 'customers', is_required: overrides.isRequired ?? true }],
            },
        ],
        roles: [],
    }) as unknown as StoredContractSource;

    it('CONTROL: a stored subject and binding pass', () => {
        expect(personalDataViolations(storedContractShapeOf(stored()))).toEqual([]);
    });

    it('reads the loaded spelling: an `is_required: false` binding is refused', () => {
        expect(personalDataViolations(storedContractShapeOf(stored({ isRequired: false }))))
            .toEqual([expect.stringMatching(/subject_field 'customer' must be required/)]);
    });
});

describe('personal and the subject binding — the export emits them (round trip)', () => {
    const entities = (personal: boolean): EntityWithDetails[] => [
        {
            name: 'customers', data_subject: true, policies: [],
            fields: [{ name: 'email', field_type: 'string', is_required: false, position: 0, ...(personal ? { is_personal: true } : {}) }],
        },
        {
            name: 'orders', subject_field: 'customer', policies: [],
            fields: [{ name: 'customer', field_type: 'reference', references: 'customers', is_required: true, position: 0 }],
        },
    ] as unknown as EntityWithDetails[];

    it('a stored personal field, data subject and binding survive export → parse unchanged', () => {
        const yaml = EntitySerializer.toYAMLMultiple(entities(true), { name: 'personal_test' });
        const parsed = ContractParser.parse(yaml);
        expect(parsed.entities[0].data_subject).toBe(true);
        expect(parsed.entities[0].fields[0].personal).toBe(true);
        expect(parsed.entities[1].subject_field).toBe('customer');
    });

    it('a field that is not personal exports no personal key', () => {
        const yaml = EntitySerializer.toYAMLMultiple(entities(false), { name: 'personal_test' });
        expect(yaml).not.toMatch(/personal:/);
    });
});

describe('a business value that identifies a person exports its written `personal: false`', () => {
    const withEmail = (isPersonal: boolean): EntityWithDetails[] => [
        {
            name: 'tickets', policies: [],
            fields: [{ name: 'support_email', field_type: 'string', is_required: false, position: 0, constraints: { format: 'email' }, ...(isPersonal ? { is_personal: true } : {}) }],
        },
    ] as unknown as EntityWithDetails[];

    it('a stored non-personal email survives export → parse as `personal: false`, and the republish validates', () => {
        const parsed = ContractParser.parse(EntitySerializer.toYAMLMultiple(withEmail(false), { name: 'personal_test' }));
        expect(parsed.entities[0].fields[0].personal).toBe(false);
    });

    it('CONTROL: a personal email exports `personal: true`', () => {
        const yaml = EntitySerializer.toYAMLMultiple(withEmail(true), { name: 'personal_test' });
        expect(yaml).toMatch(/personal: true/);
        expect(yaml).not.toMatch(/personal: false/);
    });
});

describe('a published declaration — what a publish may change (ADR-0153 Amendment 1, D2)', () => {
    const field = (over: Partial<PublishedFieldChange> = {}): PublishedFieldChange => ({
        entity: 'customers', field: 'email', personal: { before: true, after: true },
        retyped: false, requiredAdded: false, vocabularyNarrowed: false,
        constraints: { before: { all_of: [{ min_length: 1, max_length: 5 }] }, after: { all_of: [{ max_length: 5, min_length: 1 }] } },
        ...over,
    });

    it('CONTROL: a personal field re-declared with its constraint keys in another order is unchanged', () => {
        // A JSONB column hands an object back with its keys reordered; a re-publish is not a change.
        expect(publishedFieldChangeRefusals(field())).toEqual([]);
    });

    it('refuses a constraint value changed under the same keys', () => {
        expect(publishedFieldChangeRefusals(field({ constraints: { before: { max_length: 5 }, after: { max_length: 4 } } })))
            .toEqual([expect.stringMatching(/changes its constraints/)]);
    });

    const subject = (holdsPersonal: boolean, after: PublishedSubjectChange['after']): string[] => publishedSubjectChangeRefusals({
        entity: 'orders', holdsPersonal, before: { data_subject: false, subject_field: 'customer' }, after,
    });

    it('refuses re-pointing, or withdrawing, the binding of an entity holding a published personal field', () => {
        expect(subject(true, { data_subject: false, subject_field: 'beneficiary' }))
            .toEqual([expect.stringMatching(/cannot change from subject_field 'customer' to subject_field 'beneficiary'/)]);
        expect(subject(true, { data_subject: false, subject_field: undefined }))
            .toEqual([expect.stringMatching(/from subject_field 'customer' to no subject/)]);
    });

    it('CONTROL: admits the binding unchanged, or changed on an entity holding no personal field', () => {
        expect(subject(true, { data_subject: false, subject_field: 'customer' })).toEqual([]);
        expect(subject(false, { data_subject: false, subject_field: 'beneficiary' })).toEqual([]);
    });

    const people = (before: PublishedSubjectChange['before'], after: PublishedSubjectChange['after']): string[] =>
        publishedSubjectChangeRefusals({ entity: 'users', holdsPersonal: false, before, after });

    it('refuses binding, re-pointing or withdrawing the binding of `users`, whose people are each linked to it (Amendment 19)', () => {
        expect(people({ data_subject: false, subject_field: undefined }, { data_subject: false, subject_field: 'customer' }))
            .toEqual([expect.stringMatching(/'users' is the tenant's people, so its subject declaration cannot change from no subject to subject_field 'customer'/)]);
        expect(people({ data_subject: false, subject_field: 'customer' }, { data_subject: false, subject_field: undefined }))
            .toEqual([expect.stringMatching(/from subject_field 'customer' to no subject/)]);
    });

    it('CONTROL: admits `users` published again with the binding it had', () => {
        expect(people({ data_subject: false, subject_field: undefined }, { data_subject: false, subject_field: undefined })).toEqual([]);
    });
});

describe('a `users` field held by its keyed digest (ADR-0153 Amendment 7)', () => {
    const violationsOf = (entity: string, type: string, constraints: unknown): readonly string[] =>
        personalDataViolations({ entities: [{ name: entity, fields: [{ name: 'at', type, constraints }] }] } as unknown as PersonalDataShape);

    it('refuses `unique` on an instant-keyed field, which a digest of a spelling cannot compare', () => {
        expect(violationsOf('users', 'datetime', { unique: true }).join('\n')).toContain('keyed by its instant');
    });

    it.each([
        ['a text-keyed unique field of users', 'users', 'string', { unique: true }],
        ['a `date`, keyed by its text', 'users', 'date', { unique: true }],
        ['a `datetime` of users that is not unique', 'users', 'datetime', {}],
        ['another entity\'s unique `datetime`, which is keyed by its instant in the clear', 'orders', 'datetime', { unique: true }],
    ])('admits %s', (_what, entity, type, constraints) => {
        expect(violationsOf(entity, type, constraints)).toEqual([]);
    });
});

describe('a personal-looking field declares its classification', () => {
    const field = (lines: string[]): string => contractYaml({ noteFields: lines });

    it.each([
        ['an address', ['      - name: where', '        type: address']],
        ['an email format', ['      - name: mail', '        type: string', '        constraints: { format: email }']],
        ['a phone format', ['      - name: tel', '        type: string', '        constraints: { format: phone }']],
        ['an identity document format', ['      - name: doc', '        type: string', '        constraints: { format: identity_document }']],
    ])('refuses %s with no personal declared', (_label, lines) => {
        expect(() => ContractParser.parse(field(lines))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/identifies a person: declare `personal: true`, or `personal: false`/)]) }));
    });

    it.each([
        ['an address', ['      - name: where', '        type: address']],
        ['an email format', ['      - name: mail', '        type: string', '        constraints: { format: email }']],
    ])('CONTROL: %s declared false publishes', (_label, lines) => {
        expect(() => ContractParser.parse(field([...lines, '        personal: false']))).not.toThrow();
    });

    it('a plain string stays free of the declaration', () => {
        expect(() => ContractParser.parse(field(['      - name: label', '        type: string']))).not.toThrow();
    });

    // Storage holds one boolean, so a stored `personal: false` loads as an absent `personal`. The stored-shape
    // pass of the next publish must not read it as an undeclared classification (from review).
    it('the stored-shape pass does not judge the classification: a stored `false` loads as absent', () => {
        const stored = { entities: [{ name: 'users', fields: [{ name: 'email', type: 'string', constraints: { format: 'email' } }] }] } as unknown as PersonalDataShape;
        expect(personalDataViolations(stored)).toEqual([]);
        expect(unclassifiedPersonalFieldViolations(stored)).toHaveLength(1);
    });

    it('a publish that defers the stored rules still judges the document\'s classification', () => {
        expect(() => ContractParser.parse(field(['      - name: mail', '        type: string', '        constraints: { format: email }']), { effectiveContractRules: 'deferred' })).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/identifies a person/)]) }));
    });
});
