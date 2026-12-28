// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A contract names no destination (`docs/policies/channels.md`).
 *
 * A contract says WHAT a reaction emits and, for any outbound effect, TO WHOM — a party, a role, the
 * record's owner. It never says HOW (a transport, a vendor) or WHERE (an address, a URL). The
 * receiver of a webhook is the tenant's subscription, and an address lives only in a channel
 * adapter at the channels edge. A channel names the transport it uses — that is its job — and still holds
 * no address.
 *
 * This gate holds the language, not a contract: it renders the contract schema exactly as the
 * published `schema.json` is rendered and walks every property an event rule's effect (`do[]`) and
 * a channel declaration can carry. EVERY such path must appear in the ledger below with a
 * classification — so a new key fails here until someone says what it is. A `transport` is
 * admitted on a channel and never on an effect; nothing may be classified a destination; a key
 * spelled like one is refused whatever it is classified as; an object may take an open map only
 * where the ledger declares the map; and no node in these subtrees may carry a URL, email or host
 * format.
 *
 * It extends to the payments vocabulary (design §4.4, refusal 10): the `payments:` root and the
 * four payment blocks a transition can carry are walked the same way, so a key naming a provider
 * or a destination cannot enter the language unclassified. A provider is named by its id in
 * `payments.services[].provider`, a selector, and nowhere else. The one key there spelled like a
 * destination is an outcome's `to`, which names a STATE, as a transition's own `to` does: it is
 * admitted only where its schema is the state slug, which can hold no address, URL or host.
 *
 * Out of the rule's subject, stated rather than discovered: a contract declares two URLs, and
 * neither is an outbound effect, so the destination ledger walks neither. `mcp_servers[].url` is a
 * tool source the tenant integrates; `identity.upstreams[].issuer` is an identity source the
 * tenant's people sign in through, an OpenID Connect issuer. Both are reached through the egress
 * proxy (`http-surface.md`), and both are judged at publish by `validateOutboundUrl`.
 *
 * Those two declarations are walked for something else (QI-004, FR-012): a contract holds no
 * REGISTRATION. The client a tenant registered at a third party, its id and its secret, is one
 * credential of the tenant's (`runtime.secrets`), stored for the declaration it names, so a copy of
 * the contract into another environment carries none. Every key under `identity` and `mcp_servers`
 * spelled like a registration's part is refused.
 */

import { z } from 'zod';
import { SystemContractSchema } from '../../src/parser/contract-schema';
import { MESSAGE_PARTY_PATTERN } from '../../src/parser/event-schemas';

type Classification =
    | 'what'        // what is emitted or carried: an event name, a payload, a template, a fact
    | 'whom'        // to whom: a party, a role, the record's owner — never an address
    | 'selector'    // which declaration: a name, a kind, a version
    | 'transport'   // the transport a CHANNEL uses — admitted on a channel only
    | 'state'       // a state of the record, as a transition's `to` names one — a slug, never an address
    | 'path'        // a field of the record, or reference fields joined by `.` ending at one
    | 'map:what';   // an open map whose values are data carried to the receiver

/** Every path an effect or a channel can carry, classified. A path missing here fails the gate. */
const LEDGER: Readonly<Record<string, Classification>> = {
    'do[]<webhook>.type': 'selector',
    'do[]<webhook>.emit': 'what',
    'do[]<webhook>.payload': 'what',
    'do[]<webhook>.payload.include': 'what',
    'do[]<flow>.type': 'selector',
    'do[]<flow>.start': 'selector',
    'do[]<flow>.as_role': 'whom',
    'do[]<flow>.payload': 'what',
    'do[]<flow>.payload{}': 'map:what',
    // A message names the role it sends as, the party it reaches, the channel and a template that channel declares.
    'do[]<message>.type': 'selector',
    'do[]<message>.as_role': 'whom',
    'do[]<message>.to': 'whom',
    'do[]<message>.channel': 'selector',
    'do[]<message>.template': 'selector',
    'do[]<message>.variables': 'what',
    'do[]<message>.variables[].name': 'selector',
    'do[]<message>.variables[].from': 'path',
    'channels[].name': 'selector',
    'channels[].transport': 'transport',
    'channels[].audience': 'what',
    'channels[].modality': 'what',
    'channels[].templates': 'what',
    'channels[].templates[].id': 'selector',
    'channels[].templates[].version': 'selector',
    'channels[].templates[].category': 'what',
    'channels[].templates[].body': 'what',
    'channels[].templates[].variables': 'what',
    'channels[].templates[].variables[].name': 'selector',
    'channels[].templates[].variables[].example': 'what',
    // The payments vocabulary.
    'payments.services': 'selector',
    'payments.services[].name': 'selector',
    'payments.services[].provider': 'selector',
    'payments.services[].modes': 'what',
    'payments.services[].currency': 'what',
    'payments.services[].checkout_lifetime_minutes': 'what',
    ...paymentBlockLedger(),
};

/** A transition's `opens`: every operation's arguments and the outcomes they share, classified once here. */
function paymentBlockLedger(): Record<string, Classification> {
    const outcomes = (block: string): Record<string, Classification> => ({
        [`transitions[].${block}.outcomes`]: 'what',
        [`transitions[].${block}.outcomes{}`]: 'map:what',
        [`transitions[].${block}.outcomes{}.to`]: 'state',
        [`transitions[].${block}.outcomes{}.set`]: 'what',
        [`transitions[].${block}.outcomes{}.set[].field`]: 'path',
        [`transitions[].${block}.outcomes{}.set[].from`]: 'path',
        [`transitions[].${block}.outcomes{}.set[].value`]: 'what',
    });
    const lines = (at: string): Record<string, Classification> => ({
        [at]: 'what',
        [`${at}.from`]: 'path',
        [`${at}.description`]: 'path',
        [`${at}.quantity`]: 'path',
        [`${at}.unit_amount`]: 'path',
    });
    return {
        'transitions[].opens.operation': 'what',
        'transitions[].opens.with': 'what',
        'transitions[].opens.with.service': 'selector',
        ...lines('transitions[].opens.with.lines'),
        'transitions[].opens.with.amount': 'what',
        'transitions[].opens.with.amount.from': 'path',
        'transitions[].opens.with.amount.kind': 'what',
        ...lines('transitions[].opens.with.amount.lines'),
        'transitions[].opens.with.item': 'path',
        'transitions[].opens.with.interval': 'what',
        'transitions[].opens.with.quantity': 'what',
        'transitions[].opens.with.quantity.kind': 'what',
        'transitions[].opens.with.quantity.from': 'path',
        'transitions[].opens.with.effective': 'what',
        'transitions[].opens.with.payer': 'whom',
        ...outcomes('opens'),
    };
}

/** A state slug — the only schema a key classified `state` may have, so it can carry no address. */
const STATE_SLUG = '^[a-z][a-z0-9_]*$';
const isStateSlug = (node: Node): boolean => node.type === 'string' && node.pattern === STATE_SLUG;

/** The party a message reaches (`owner` or `role:<name>`) — the only schema a key classified `whom` may be spelled `to` under, so it can hold no address, URL or host. */
const isPartyReference = (node: Node): boolean => node.type === 'string' && node.pattern === MESSAGE_PARTY_PATTERN;

/** Spellings a destination takes. A key spelled so is refused whatever the ledger calls it. */
const DESTINATION_WORDS = /(^|_)(to|url|uri|endpoint|address|email|phone|msisdn|e164|host|hostname|recipient|webhook_url|destination)(_|$)/;
const DESTINATION_FORMATS = new Set(['email', 'idn-email', 'uri', 'uri-reference', 'iri', 'hostname', 'idn-hostname']);

type Node = Record<string, unknown>;
interface Found { readonly path: string; readonly map: boolean; readonly node: Node }

/** Every property path under one subtree, through unions (tagged by their `type` const) and arrays. */
export function pathsOf(node: unknown, path: string, out: Found[] = []): Found[] {
    if (!node || typeof node !== 'object') return out;
    const n = node as Node;
    for (const key of ['oneOf', 'anyOf', 'allOf'] as const) {
        for (const variant of (n[key] as unknown[] | undefined) ?? []) {
            const tag = ((variant as Node)?.properties as Node | undefined)?.type as Node | undefined;
            pathsOf(variant, `${path}${typeof tag?.const === 'string' ? `<${tag.const}>` : ''}`, out);
        }
    }
    if (n.type === 'object' || n.properties) {
        const extra = n.additionalProperties;
        if (extra && typeof extra === 'object') {
            out.push({ path: `${path}{}`, map: true, node: extra as Node });
            pathsOf(extra, `${path}{}`, out);
        }
        for (const [k, v] of Object.entries((n.properties as Node | undefined) ?? {})) {
            out.push({ path: `${path}.${k}`, map: false, node: v as Node });
            pathsOf(v, `${path}.${k}`, out);
        }
    }
    if (n.type === 'array' || n.items) pathsOf(n.items, `${path}[]`, out);
    return out;
}

/** Every object node in a subtree, to judge what it admits beyond its declared keys. */
function objectsOf(node: unknown, path: string, out: Array<{ path: string; node: Node }> = []): typeof out {
    if (!node || typeof node !== 'object') return out;
    const n = node as Node;
    if (n.type === 'object' || n.properties) out.push({ path, node: n });
    for (const key of ['oneOf', 'anyOf', 'allOf'] as const) {
        for (const v of (n[key] as unknown[] | undefined) ?? []) objectsOf(v, path, out);
    }
    for (const [k, v] of Object.entries((n.properties as Node | undefined) ?? {})) objectsOf(v, `${path}.${k}`, out);
    if (n.items) objectsOf(n.items, `${path}[]`, out);
    if (n.additionalProperties && typeof n.additionalProperties === 'object') objectsOf(n.additionalProperties, `${path}{}`, out);
    return out;
}

/** What is wrong with the effect and channel subtrees of a rendered contract schema, and any `more` it is handed. */
export function judge(
    effects: unknown[],
    channels: unknown,
    ledger: Readonly<Record<string, Classification>>,
    more: ReadonlyArray<{ readonly root: unknown; readonly path: string }> = [],
): string[] {
    const problems: string[] = [];
    const roots = [...effects.map((e) => ({ root: e, path: 'do' })), { root: channels, path: 'channels' }, ...more];
    const found = roots.flatMap(({ root, path }) => pathsOf(root, path));
    for (const { path, map, node } of found) {
        const classification = ledger[path];
        const key = path.replace(/.*[.]/, '').replace(/[<].*$/, '');
        if (classification === undefined) problems.push(`${path}: unclassified — say what it is in the ledger`);
        else if (classification === 'transport' && path.startsWith('do')) problems.push(`${path}: an effect names a transport`);
        else if (map && !classification.startsWith('map:')) problems.push(`${path}: an open map the ledger does not declare`);
        if (classification === 'state' && !isStateSlug(node)) problems.push(`${path}: classified a state, and it is not a state slug`);
        if (classification === 'whom' && key === 'to' && !isPartyReference(node)) problems.push(`${path}: a party reference \`to\` is not the party pattern`);
        if (!map && DESTINATION_WORDS.test(key) && !(classification === 'state' && isStateSlug(node)) && !(classification === 'whom' && isPartyReference(node))) problems.push(`${path}: spelled like a destination`);
        if (typeof node.format === 'string' && DESTINATION_FORMATS.has(node.format)) problems.push(`${path}: format ${node.format}`);
    }
    for (const { root, path } of roots) {
        for (const o of objectsOf(root, path)) {
            const extra = o.node.additionalProperties;
            if (extra === true || extra === undefined && o.node.properties) {
                problems.push(`${o.path}: admits keys it does not declare`);
            }
        }
    }
    return problems;
}

/** The parts of a third-party registration (FR-012): what a tenant's credential holds, never its contract. */
const REGISTRATION_WORDS = /^(client_id|client_secret)$/;

/** Every key spelled like a part of a registration under the declarations a registration names. */
export function registrationKeysOf(roots: ReadonlyArray<{ readonly root: unknown; readonly path: string }>): string[] {
    return roots
        .flatMap(({ root, path }) => pathsOf(root, path))
        .filter(({ path, map }) => !map && REGISTRATION_WORDS.test(path.replace(/.*[.]/, '').replace(/[<].*$/, '')))
        .map(({ path }) => `${path}: a registration's part, which is the tenant's credential and never its contract`);
}

const toJsonSchema = z.toJSONSchema as unknown as (s: unknown, o?: unknown) => Node;
const rendered = toJsonSchema(SystemContractSchema, { unrepresentable: 'any', io: 'input' });
const properties = rendered.properties as Node;
const rules = ((properties.events as Node).properties as Node).rules as Node;
const effects = ((rules.items as Node).oneOf as Node[]).map((rule) => (rule.properties as Node).do);
const channels = properties.channels;
const transitionProperties = (((((properties.entities as Node).items as Node).properties as Node).fields as Node).items as Node).properties as Node;
const transition = ((transitionProperties.transitions as Node).items as Node).properties as Node;
/** The payments root and a transition's `opens`. */
const payments = [
    { root: properties.payments, path: 'payments' },
    { root: transition.opens, path: 'transitions[].opens' },
];
/** The declarations a registration is stored for: an identity upstream, and an MCP server. */
const registrationRoots = [
    { root: properties.identity, path: 'identity' },
    { root: properties.mcp_servers, path: 'mcp_servers' },
];

describe('a contract names no destination', () => {
    it('NON-VACUITY: it walks every rule kind\'s effects and the channel declaration', () => {
        expect(effects.length).toBeGreaterThan(5);
        expect(payments.every(({ root }) => root !== undefined)).toBe(true);
        const walked = new Set([
            ...effects.flatMap((e) => pathsOf(e, 'do')),
            ...pathsOf(channels, 'channels'),
            ...payments.flatMap(({ root, path }) => pathsOf(root, path)),
        ].map((f) => f.path));
        // Every ledger entry is still a path the language has: a stale entry is a hole with a name.
        expect(Object.keys(LEDGER).filter((p) => !walked.has(p))).toEqual([]);
    });

    it('every effect and channel path is classified, and none is a destination', () => {
        expect(judge(effects, channels, LEDGER, payments)).toEqual([]);
    });

    describe('controls: each shape the rule refuses is refused', () => {
        const webhook = (extra: Node = {}, more: Node = {}): Node => ({
            type: 'array',
            items: { oneOf: [{
                type: 'object',
                properties: { type: { type: 'string', const: 'webhook' }, emit: { type: 'string' }, ...extra },
                additionalProperties: false,
                ...more,
            }] },
        });
        const cleanChannel = { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false } };
        const ledger = { ...LEDGER, 'channels[].name': 'selector' as const };

        it.each<[string, unknown[], unknown, RegExp]>([
            ['an unclassified key on an effect', [webhook({ priority: { type: 'string' } })], cleanChannel, /unclassified/],
            ['a destination key on an effect', [webhook({ to: { type: 'string' } })], cleanChannel, /spelled like a destination/],
            ['an address on a channel', [webhook()], { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' } }, additionalProperties: false } }, /channels\[\]\.address: spelled like a destination/],
            ['a transport on an effect', [webhook({ transport: { type: 'string' } })], cleanChannel, /an effect names a transport/],
            ['an effect admitting undeclared keys', [webhook({}, { additionalProperties: true })], cleanChannel, /admits keys it does not declare/],
            ['an undeclared open map', [webhook({ data: { type: 'object', additionalProperties: { type: 'string' } } })], cleanChannel, /open map the ledger does not declare/],
            ['a URL format', [webhook({ emit: { type: 'string', format: 'uri' } })], cleanChannel, /format uri/],
        ])('refuses %s', (_label, planted, channel, expected) => {
            const extraLedger = { ...ledger, 'do[]<webhook>.transport': 'transport' as const, 'do[]<webhook>.data': 'what' as const,
                // Classified, but not as a map: the open map must be DECLARED one.
                'do[]<webhook>.data{}': 'what' as const, 'do[]<webhook>.to': 'whom' as const };
            expect(judge(planted, channel, extraLedger).join('\n')).toMatch(expected);
        });

        it('refuses a state key whose schema could hold an address', () => {
            const outcome = { type: 'object', properties: { to: { type: 'string' } }, additionalProperties: false };
            expect(judge([webhook()], cleanChannel, { ...ledger, 'x.to': 'state' }, [{ root: outcome, path: 'x' }]).join('\n'))
                .toMatch(/x\.to: classified a state, and it is not a state slug[\s\S]*x\.to: spelled like a destination/);
        });

        it('admits a party reference `to` only under the party pattern', () => {
            const party = (pattern?: string): Node => webhook({ to: { type: 'string', ...(pattern === undefined ? {} : { pattern }) } });
            const withTo = { ...ledger, 'do[]<webhook>.to': 'whom' as const };
            expect(judge([party(MESSAGE_PARTY_PATTERN)], cleanChannel, withTo)).toEqual([]);
            expect(judge([party()], cleanChannel, withTo).join('\n')).toMatch(/not the party pattern[\s\S]*spelled like a destination/);
            expect(judge([party('^.*$')], cleanChannel, withTo).join('\n')).toMatch(/not the party pattern/);
        });

        it('refuses a destination key in a payment block, whatever it is classified as', () => {
            const block = { type: 'object', properties: { payer_email: { type: 'string' } }, additionalProperties: false };
            expect(judge([webhook()], cleanChannel, { ...ledger, 'x.payer_email': 'whom' }, [{ root: block, path: 'x' }]).join('\n'))
                .toMatch(/x\.payer_email: spelled like a destination/);
        });

        it('passes the clean twin', () => {
            expect(judge([webhook()], cleanChannel, ledger)).toEqual([]);
        });
    });
});

describe('a contract holds no registration (QI-004)', () => {
    it('NON-VACUITY: it walks an upstream\'s and a server\'s declaration', () => {
        const walked = registrationRoots.flatMap(({ root, path }) => pathsOf(root, path)).map((f) => f.path);
        expect(walked).toEqual(expect.arrayContaining(['identity.upstreams[].name', 'identity.upstreams[].issuer', 'mcp_servers[].namespace', 'mcp_servers[].url']));
    });

    it('no key under `identity` or `mcp_servers` is a part of a registration', () => {
        expect(registrationKeysOf(registrationRoots)).toEqual([]);
    });

    it('control: a planted client id or secret is refused, and its clean twin passes', () => {
        const upstream = (extra: Node = {}): Node => ({
            type: 'object',
            properties: { upstreams: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, ...extra }, additionalProperties: false } } },
            additionalProperties: false,
        });
        expect(registrationKeysOf([{ root: upstream({ client_id: { type: 'string' } }), path: 'identity' }]))
            .toEqual(['identity.upstreams[].client_id: a registration\'s part, which is the tenant\'s credential and never its contract']);
        expect(registrationKeysOf([{ root: upstream({ client_secret: { type: 'string' } }), path: 'mcp_servers' }]).join('\n'))
            .toMatch(/mcp_servers\.upstreams\[\]\.client_secret/);
        expect(registrationKeysOf([{ root: upstream(), path: 'identity' }])).toEqual([]);
    });
});
