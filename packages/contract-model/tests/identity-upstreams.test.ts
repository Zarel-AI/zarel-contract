// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `identity.upstreams` at publish (ADR-0148 phase 4, spec FR-001/FR-002, research R10): the identity
 * providers a tenant's people may sign in through, through the same `ContractParser.parse` the publish
 * path runs, and back out through the serializer exactly as declared.
 */

import { parse as parseYaml } from 'yaml';
import { ContractParser, resolveUpstreamIssuer } from '../src/parser/index';
import { EntitySerializer } from '../src/serializer';

const BASE = 'entities:\n  - name: orders\n    fields:\n      - name: note\n        type: string\n';
const DIRECTORY = '3f1c2d4e-0000-4000-8000-123456789abc';

const GOOGLE = [
    '    - name: google',
    '      kind: google',
    '      client_id: 1234.apps.googleusercontent.com',
    '      label: { es: Google, en: Google }',
    '      link_by_verified_email: email',
].join('\n');
const MICROSOFT = [
    '    - name: corp',
    '      kind: microsoft',
    `      directory: ${DIRECTORY}`,
    '      client_id: abc',
    '      label: { es: Cuenta de Contoso, en: Contoso account }',
].join('\n');
const OIDC = [
    '    - name: partner',
    '      kind: oidc',
    '      issuer: https://login.partner.example',
    '      client_id: zarel',
    '      label: { es: Partner, en: Partner }',
].join('\n');

function upstreams(...entries: string[]): string {
    return `identity:\n  upstreams:\n${entries.join('\n')}\n`;
}

function parse(yaml: string): { ok: true; value: ReturnType<typeof ContractParser.parse> } | { ok: false; message: string } {
    try {
        return { ok: true, value: ContractParser.parse(BASE + yaml) };
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
}

function refusal(yaml: string): string {
    const result = parse(yaml);
    if (result.ok) throw new Error('expected the document to be refused, and it parsed');
    return result.message;
}

describe('identity.upstreams: what publishes', () => {
    it('declares the three kinds, each as written', () => {
        const result = parse(upstreams(GOOGLE, MICROSOFT, OIDC));
        if (!result.ok) throw new Error(result.message);
        expect(result.value.identity?.upstreams).toEqual([
            { name: 'google', kind: 'google', client_id: '1234.apps.googleusercontent.com', label: { es: 'Google', en: 'Google' }, link_by_verified_email: 'email' },
            { name: 'corp', kind: 'microsoft', directory: DIRECTORY, client_id: 'abc', label: { es: 'Cuenta de Contoso', en: 'Contoso account' } },
            { name: 'partner', kind: 'oidc', issuer: 'https://login.partner.example', client_id: 'zarel', label: { es: 'Partner', en: 'Partner' } },
        ]);
    });

    it('sits beside recovery, and neither needs the other', () => {
        const both = parse(`identity:\n  recovery:\n    methods: [email]\n  upstreams:\n${OIDC}\n`);
        if (!both.ok) throw new Error(both.message);
        expect(both.value.identity?.recovery).toEqual({ methods: ['email'] });
        expect(both.value.identity?.upstreams?.map((u) => u.name)).toEqual(['partner']);
        const alone = parse(upstreams(OIDC));
        if (!alone.ok) throw new Error(alone.message);
        expect(alone.value.identity?.recovery).toBeUndefined();
    });

    it('resolves each kind to the issuer its sign-in is checked against', () => {
        const result = parse(upstreams(GOOGLE, MICROSOFT, OIDC));
        if (!result.ok) throw new Error(result.message);
        expect(result.value.identity?.upstreams?.map(resolveUpstreamIssuer)).toEqual([
            'https://accounts.google.com',
            `https://login.microsoftonline.com/${DIRECTORY}/v2.0`,
            'https://login.partner.example',
        ]);
    });
});

describe('identity.upstreams: what is refused', () => {
    it('refuses the name `zarel`, which the installation\'s own upstream holds', () => {
        expect(refusal(upstreams(OIDC.replace('name: partner', 'name: zarel')))).toContain('reserved');
    });

    it('refuses a name declared twice', () => {
        expect(refusal(upstreams(OIDC, OIDC.replace('kind: oidc', 'kind: oidc')))).toMatch(/twice|duplicate/i);
    });

    it('refuses a name that is not a slug', () => {
        expect(parse(upstreams(OIDC.replace('name: partner', 'name: Partner'))).ok).toBe(false);
    });

    it('refuses Microsoft\'s multi-tenant directories, and anything that is not a directory id', () => {
        for (const directory of ['common', 'organizations', 'consumers']) {
            expect(refusal(upstreams(MICROSOFT.replace(DIRECTORY, directory)))).toContain('multi-tenant');
        }
        for (const directory of ['contoso.onmicrosoft.com', '3F1C2D4E-0000-4000-8000-123456789ABC', '3f1c2d4e00004000800012345678']) {
            expect(parse(upstreams(MICROSOFT.replace(DIRECTORY, directory))).ok).toBe(false);
        }
        expect(parse(upstreams(MICROSOFT.replace(`      directory: ${DIRECTORY}\n`, ''))).ok).toBe(false);
    });

    it('refuses a key the kind does not declare', () => {
        expect(parse(upstreams(`${OIDC}\n      scope: openid email`)).ok).toBe(false);
        // A preset's issuer is the platform's to know, never the author's to restate.
        expect(parse(upstreams(`${GOOGLE}\n      issuer: https://accounts.google.com`)).ok).toBe(false);
        expect(parse(upstreams(`${MICROSOFT}\n      issuer: https://login.microsoftonline.com/${DIRECTORY}/v2.0`)).ok).toBe(false);
        expect(parse(upstreams(`${OIDC}\n      directory: ${DIRECTORY}`)).ok).toBe(false);
        // The secret is stored through the credential route, never written in a contract.
        expect(parse(upstreams(`${OIDC}\n      client_secret: hunter2`)).ok).toBe(false);
        expect(parse(upstreams(OIDC.replace('kind: oidc', 'kind: saml'))).ok).toBe(false);
    });

    it('refuses an `oidc` upstream without an issuer', () => {
        expect(parse(upstreams(OIDC.replace('      issuer: https://login.partner.example\n', ''))).ok).toBe(false);
    });

    it('refuses an issuer that is not an https URL an issuer can be', () => {
        for (const issuer of [
            'http://login.partner.example',
            'http://localhost:8080',
            'login.partner.example',
            'https://login.partner.example?tenant=1',
            'https://login.partner.example#x',
            'https://user:pw@login.partner.example',
        ]) {
            expect(parse(upstreams(OIDC.replace('https://login.partner.example', issuer))).ok).toBe(false);
        }
    });

    it('refuses a label missing a language, or naming one the platform does not speak', () => {
        expect(parse(upstreams(OIDC.replace('{ es: Partner, en: Partner }', '{ es: Partner }'))).ok).toBe(false);
        expect(parse(upstreams(OIDC.replace('{ es: Partner, en: Partner }', '{ en: Partner }'))).ok).toBe(false);
        expect(parse(upstreams(OIDC.replace('{ es: Partner, en: Partner }', '{ es: Partner, en: Partner, fr: Partenaire }'))).ok).toBe(false);
        expect(parse(upstreams(OIDC.replace('{ es: Partner, en: Partner }', '{ es: "", en: Partner }'))).ok).toBe(false);
    });

    it('refuses a link field that cannot name a field', () => {
        expect(parse(upstreams(GOOGLE.replace('link_by_verified_email: email', 'link_by_verified_email: E-mail'))).ok).toBe(false);
    });
});

describe('identity.upstreams: round trip', () => {
    it('is emitted as it was declared', () => {
        const parsed = parse(upstreams(GOOGLE, MICROSOFT, OIDC));
        if (!parsed.ok) throw new Error(parsed.message);
        const identity = parsed.value.identity;
        const yaml = EntitySerializer.toYAMLMultiple([], { name: 'acme' }, undefined, { identity });
        expect((parseYaml(yaml) as Record<string, unknown>).identity).toEqual(identity);
        expect(ContractParser.parse(yaml).identity).toEqual(identity);
    });
});
