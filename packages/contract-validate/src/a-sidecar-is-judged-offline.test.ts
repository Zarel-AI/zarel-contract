// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The offline validator judges a contract's locale sidecars as publish does. A sidecar of any locale that names what
 * the contract does not declare, or does not parse, or is of an unsupported locale, is refused here, so the author sees
 * the refusal before publishing; the canonical locale's template body is refused too.
 */
import { HARD_REFUSAL_THRESHOLD_CEILING } from '@zarel-ai/contract-model/parser/config-schemas.js';
import { validateContractYaml } from './index.js';

const CONTRACT = `spec_version: "1.0"
metadata:
  name: support
roles:
  - name: admin
entities:
  - name: tickets
    fields:
      - name: title
        type: string
`;

const EN = 'entities:\n  tickets:\n    label: Tickets\n';
const judge = (files: Array<[string, string]>): ReturnType<typeof validateContractYaml> =>
    validateContractYaml(CONTRACT, undefined, undefined, new Map(files));

describe('a locale sidecar is judged offline', () => {
    it('accepts sidecars that name only what the contract declares', () => {
        expect(judge([['en', EN], ['es', 'entities:\n  tickets:\n    label: Boletos\n']])).toMatchObject({ ok: true, errors: [] });
    });

    it('judges nothing of sidecars when none are given, and says so, so a caller cannot read `ok` as having judged them', () => {
        expect(validateContractYaml(CONTRACT)).toMatchObject({ ok: true, sidecars: 'not-judged' });
        expect(validateContractYaml('entities: 5\n')).toMatchObject({ ok: false, sidecars: 'not-judged' });
    });

    it('says the sidecars were judged when the caller passed them, an empty set included', () => {
        expect(judge([['en', EN]])).toMatchObject({ ok: true, sidecars: 'judged' });
        expect(validateContractYaml(CONTRACT, undefined, undefined, new Map())).toMatchObject({ ok: true, sidecars: 'judged' });
    });

    it('refuses an orphan key in a non-canonical locale, naming the locale, the path and the name', () => {
        const result = judge([['en', EN], ['es', 'entities:\n  tickets:\n    label: Boletos\n    fields:\n      titel:\n        label: Titulo\n']]);
        expect(result.ok).toBe(false);
        expect(result.errors).toEqual(['Semantic file [es] names entities/tickets/fields \'titel\', which the contract does not declare; did you mean \'title\'?']);
    });

    it('refuses an orphan entity in the canonical locale', () => {
        expect(judge([['en', 'entities:\n  ghosts:\n    label: Ghosts\n']]).errors)
            .toEqual(['Semantic file [en] names entity \'ghosts\', which the contract does not declare.']);
    });

    it('refuses a label for an identity upstream the contract does not declare, in every locale', () => {
        const withUpstream = `${CONTRACT}identity:
  upstreams:
    - name: corporate
      kind: oidc
      issuer: https://sso.example.com
`;
        const label = (name: string): string => `identity:\n  upstreams:\n    ${name}:\n      label: Corporate\n`;
        expect(validateContractYaml(withUpstream, undefined, undefined, new Map([['en', label('corporate')], ['es', label('corporat')]])).errors)
            .toEqual(['Semantic file [es] names identity/upstreams \'corporat\', which the contract does not declare; did you mean \'corporate\'?']);
    });

    describe('what the caller says is stored', () => {
        const STORED = { entities: [{ name: 'orders', fields: [{ name: 'total' }] }] };
        const BOTH = 'entities:\n  tickets:\n    label: Tickets\n  orders:\n    label: Orders\n    fields:\n      total:\n        label: Total\n';
        const judgeStored = (files: Array<[string, string]>): ReturnType<typeof validateContractYaml> =>
            validateContractYaml(CONTRACT, undefined, undefined, new Map(files), undefined, STORED);

        it('is named by a sidecar though the document omits it', () => {
            expect(judgeStored([['en', BOTH]])).toMatchObject({ ok: true, errors: [] });
        });

        it('is not assumed: without it the same sidecar is refused', () => {
            expect(judge([['en', BOTH]]).errors).toEqual(['Semantic file [en] names entity \'orders\', which the contract does not declare.']);
        });

        it('does not excuse a key neither the document nor the stored contract declares', () => {
            expect(judgeStored([['en', BOTH.replace('total:', 'totl:')]]).errors)
                .toEqual(['Semantic file [en] names entities/orders/fields \'totl\', which the contract does not declare; did you mean \'total\'?']);
        });
    });

    it.each([
        ['an unsupported locale', 'zz', EN, /Locale 'zz' is invalid/],
        ['YAML that does not parse', 'es', 'entities: [unterminated\n', /failed to parse/],
        ['a schema failure', 'es', 'entities:\n  tickets:\n    label: 12345\n', /is invalid/],
    ])('refuses a non-canonical sidecar with %s', (_name, locale, yaml, message) => {
        const result = judge([['en', EN], [locale, yaml]]);
        expect(result.ok).toBe(false);
        expect(result.errors.join('\n')).toMatch(message);
    });

    describe('a template body in the canonical locale, and a `topic_refusals` key', () => {
        const WITH = `${CONTRACT}channels:
  - name: email
    transport: email
    templates:
      - id: welcome
        version: 1
        body: Hello
treatment:
  topic_scope:
    strategy: llm_classifier
    description: Support
    hard_refusals:
      confidence_threshold: ${HARD_REFUSAL_THRESHOLD_CEILING}
      categories:
        - name: legal
`;
        const judgeWith = (files: Array<[string, string]>): ReturnType<typeof validateContractYaml> =>
            validateContractYaml(WITH, undefined, undefined, new Map(files));
        const BODY = 'channels:\n  email:\n    templates:\n      welcome:\n        1:\n          body: Hola\n';

        it('refuses a template body in the canonical sidecar, and accepts the same one in another locale', () => {
            expect(judgeWith([['en', BODY]]).errors).toEqual([expect.stringContaining('the canonical locale\'s body is the template\'s own `body`')]);
            expect(judgeWith([['en', EN], ['es', BODY]])).toMatchObject({ ok: true, errors: [] });
        });

        it('accepts `_hard_fallback` and a declared category, and refuses any other key', () => {
            expect(judgeWith([['en', 'topic_refusals:\n  _hard_fallback:\n    control_message: No.\n  legal:\n    description: Law.\n    control_message: No.\n']]).errors).toEqual([]);
            expect(judgeWith([['en', 'topic_refusals:\n  legl:\n    control_message: No.\n']]).errors)
                .toEqual(['Semantic file [en] names topic_refusals \'legl\', which the contract does not declare; did you mean \'legal\'?']);
        });
    });

    describe('the tenant\'s owner role, which the contract never declares and whose labels are the platform\'s', () => {
        const ADMIN = 'roles:\n  admin:\n    label: Administrador\n';

        const WITHOUT_ADMIN = CONTRACT.replace('  - name: admin\n', '  - name: clerk\n');
        const judgeAdmin = (ownerRoleNames?: string[]): ReturnType<typeof validateContractYaml> =>
            validateContractYaml(WITHOUT_ADMIN, undefined, undefined, new Map([['en', ADMIN]]), ownerRoleNames);

        it('is refused as any undeclared role is, until the caller names the owner role', () => {
            expect(judgeAdmin().errors).toEqual([expect.stringContaining('names role \'admin\', which the contract does not declare')]);
        });

        it('is refused as the platform\'s once the caller names it, as publish refuses it: its labels are the platform\'s rows', () => {
            expect(judgeAdmin(['admin'])).toMatchObject({
                ok: false,
                errors: [expect.stringContaining('role \'admin\', which the platform produces')],
            });
        });
    });

    it('accepts an event rule\'s label, and refuses a label of an event no rule declares', () => {
        const WITH_RULE = `${CONTRACT}events:
  rules:
    - name: ticket_opened
      on: record.created
      entity: tickets
      do:
        - type: webhook
          emit: ticket_opened
          payload:
            include: [id]
`;
        const judged = (yaml: string): ReturnType<typeof validateContractYaml> =>
            validateContractYaml(WITH_RULE, undefined, undefined, new Map([['en', yaml]]));
        expect(judged('events:\n  ticket_opened:\n    label: Ticket opened\n').errors).toEqual([]);
        expect(judged('events:\n  ticket_opend:\n    label: Ticket opened\n').errors)
            .toEqual(['Semantic file [en] names event \'ticket_opend\', which the contract does not declare; did you mean \'ticket_opened\'?']);
    });
});
