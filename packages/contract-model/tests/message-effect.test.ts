// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `message` effect: its schema, and each refusal a publish makes of one that cannot take effect.
 */
import { EventRuleSchema, messageEffectViolations, type MessageEffectShape } from '../src/parser/index';

const EFFECT = {
    type: 'message', as_role: 'cobranza_bot', to: 'owner', channel: 'telegram', template: 'recordatorio',
    variables: [{ name: 'monto', from: 'monto' }, { name: 'vence', from: 'vencimiento' }],
} as const;

const rule = (effect: Record<string, unknown> = EFFECT, on = 'record.created'): MessageEffectShape['events'] => ({
    rules: [{ name: 'recordar_pago', on, entity: 'contactos', do: [effect as never] }],
});

const CONTRACT: MessageEffectShape = {
    entities: [{ name: 'contactos', fields: [{ name: 'monto' }, { name: 'vencimiento' }] }],
    roles: [{ name: 'cobranza_bot', assumable: true }, { name: 'agente' }],
    channels: [{ name: 'telegram', transport: 'telegram-bot', templates: [{ id: 'recordatorio', version: 1, variables: [{ name: 'monto' }, { name: 'vence' }] }] }],
    authorization: [{ role: 'cobranza_bot', grants: [{ on: 'channels/telegram', actions: [{ use: {} }] }] }],
    events: rule(),
};
const judged = (patch: Partial<MessageEffectShape>, inline?: (t: string) => boolean): string[] =>
    messageEffectViolations({ ...CONTRACT, ...patch }, inline);

describe('the message effect schema', () => {
    const parse = (effect: Record<string, unknown>): { success: boolean } => EventRuleSchema.safeParse({ name: 'r', on: 'record.created', entity: 'contactos', do: [effect] });

    it('takes the effect the issue describes', () => {
        expect(parse({ ...EFFECT }).success).toBe(true);
        expect(parse({ ...EFFECT, to: 'role:agente' }).success).toBe(true);
    });

    it('refuses an address, a URL or a free string as the party', () => {
        for (const to of ['+5491155550000', 'a@b.com', 'https://x.test', 'Owner', 'role:', 'role:Agente']) {
            expect({ to, ok: parse({ ...EFFECT, to }).success }).toEqual({ to, ok: false });
        }
    });

    it('is strict, and names its role, channel and template', () => {
        expect(parse({ ...EFFECT, transport: 'telegram-bot' }).success).toBe(false);
        expect(parse({ ...EFFECT, as_role: 'owner' }).success).toBe(false);
        for (const key of ['as_role', 'to', 'channel', 'template']) {
            const { [key]: _omitted, ...rest } = EFFECT as Record<string, unknown>;
            expect({ key, ok: parse(rest).success }).toEqual({ key, ok: false });
        }
    });

    it('refuses a variable given twice', () => {
        expect(parse({ ...EFFECT, variables: [{ name: 'monto', from: 'a' }, { name: 'monto', from: 'b' }] }).success).toBe(false);
    });
});

describe('messageEffectViolations', () => {
    it('admits the contract the issue describes', () => {
        expect(judged({}, () => false)).toEqual([]);
    });

    it('refuses a variable taken from a read-strategy computed field, which no stored record holds', () => {
        const over = (strategy: string): string[] => judged({ entities: [{ name: 'contactos', fields: [{ name: 'monto', compute: { strategy } }, { name: 'vencimiento' }] }] }, () => false);
        expect(over('read')).toEqual([expect.stringMatching(/variables\[0\]\.from\).*'monto' is a read-strategy computed field of 'contactos'/)]);
        expect(over('write')).toEqual([]);
    });

    it('judges the highest live version of a template, the one the sender sends', () => {
        const templates = [
            { id: 'recordatorio', version: 1, variables: [{ name: 'monto' }] },
            { id: 'recordatorio', version: 2, variables: [{ name: 'monto' }, { name: 'vence' }] },
        ];
        const channels = [{ name: 'telegram', transport: 'telegram-bot', templates }];
        expect(judged({ channels }, () => false)).toEqual([]);
        expect(judged({ channels, events: rule({ ...EFFECT, variables: [EFFECT.variables[0]] }) }, () => false).join('\n')).toMatch(/needs 'vence'/);
        // the order of the stored list is not the definition of "latest"
        expect(judged({ channels: [{ ...channels[0]!, templates: [...templates].reverse() }] }, () => false)).toEqual([]);
    });

    it('refuses an unknown channel', () => {
        expect(judged({ channels: [] }).join('\n')).toMatch(/\.channel\): 'telegram' is not a declared channel/);
    });

    it('refuses a template the channel does not declare', () => {
        expect(judged({ events: rule({ ...EFFECT, template: 'otra' }) }).join('\n')).toMatch(/declares no template 'otra'/);
    });

    it('refuses variables that do not cover the template\'s, and ones it does not have', () => {
        expect(judged({ events: rule({ ...EFFECT, variables: [{ name: 'monto', from: 'monto' }] }) }).join('\n')).toMatch(/needs 'vence'/);
        expect(judged({ events: rule({ ...EFFECT, variables: [...EFFECT.variables, { name: 'extra', from: 'monto' }] }) }).join('\n')).toMatch(/no variable 'extra'/);
        expect(judged({ events: rule({ ...EFFECT, variables: undefined }) }).join('\n')).toMatch(/needs 'monto', 'vence'/);
    });

    it('refuses a variable reading a field the entity does not declare', () => {
        expect(judged({ events: rule({ ...EFFECT, variables: [{ name: 'monto', from: 'monto' }, { name: 'vence', from: 'nada' }] }) }).join('\n'))
            .toMatch(/variables\[1\]\.from\): 'contactos' declares no field 'nada'/);
    });

    it('refuses a `to` that does not resolve', () => {
        expect(judged({ events: rule({ ...EFFECT, to: 'role:fantasma' }) }).join('\n')).toMatch(/names a role this contract does not declare/);
        expect(judged({ events: rule({ ...EFFECT, to: 'role:agente' }) })).toEqual([]);
    });

    it('refuses an as_role that is not assumable, or not declared', () => {
        expect(judged({ events: rule({ ...EFFECT, as_role: 'agente' }) }).join('\n')).toMatch(/must be a declared role with 'assumable: true'/);
        expect(judged({ events: rule({ ...EFFECT, as_role: 'fantasma' }) }).join('\n')).toMatch(/'fantasma' is not a declared role/);
    });

    it('refuses an as_role that holds no `use` on the channel', () => {
        expect(judged({ authorization: [] }).join('\n')).toMatch(/holds no `use` on channels\/telegram/);
        expect(judged({ authorization: [{ role: 'cobranza_bot', grants: [{ on: 'channels/otro', actions: [{ use: {} }] }] }] }).join('\n')).toMatch(/holds no `use`/);
    });

    it('refuses what the channel\'s transport does not admit: a surface that answers in the response', () => {
        expect(judged({}, (transport) => transport === 'telegram-bot').join('\n')).toMatch(/answers in the response and sends no message/);
        expect(judged({ channels: [{ name: 'telegram', templates: CONTRACT.channels![0]!.templates }] }, () => true).join('\n')).toMatch(/answers in the response/);
    });

    it('refuses a rule with no record to read', () => {
        expect(judged({ events: rule(EFFECT, 'system.event') }).join('\n')).toMatch(/has no record for a message to read/);
        expect(judged({ events: rule(EFFECT, 'approval.requested') }).join('\n')).toMatch(/has no record for a message to read/);
    });
});

describe('a `to` naming a personal field through a reference', () => {
    const PHONE = { name: 'telefono', type: 'string', personal: true, constraints: { format: 'phone' } };
    const withPath = (to: string, patch: Partial<MessageEffectShape> = {}): MessageEffectShape => ({
        ...CONTRACT,
        entities: [
            { name: 'deudores', fields: [PHONE, { name: 'nombre', type: 'string', personal: false }] },
            { name: 'contactos', fields: [{ name: 'monto' }, { name: 'vencimiento' }, { name: 'deudor', type: 'reference', references: 'deudores' }, { name: 'nota', type: 'string' }] },
        ],
        events: rule({ ...EFFECT, to }),
        ...patch,
    });
    const reach = (forms: readonly string[]) => (): readonly string[] => forms;

    it('is a schema the party pattern admits and an address is not', () => {
        const parse = (to: string): boolean => EventRuleSchema.safeParse({ name: 'r', on: 'record.created', entity: 'contactos', do: [{ ...EFFECT, to }] }).success;
        expect(parse('deudor.telefono')).toBe(true);
        for (const to of ['+5491155550000', 'a@b.com', 'deudor.', '.telefono', 'a.b.c', 'Deudor.telefono']) expect({ to, ok: parse(to) }).toEqual({ to, ok: false });
    });

    it('admits a personal field whose format the transport reaches', () => {
        expect(messageEffectViolations(withPath('deudor.telefono'), () => false, reach(['phone']))).toEqual([]);
    });

    it('refuses a field that is not personal, a path that does not resolve, and a non-reference', () => {
        const judge = (to: string): string => messageEffectViolations(withPath(to), () => false, reach(['phone'])).join('\n');
        expect(judge('deudor.nombre')).toMatch(/is not `personal`/);
        expect(judge('deudor.nada')).toMatch(/names no field 'nada' on 'deudores'/);
        expect(judge('nota.telefono')).toMatch(/'nota', which is not a reference field of 'contactos'/);
        expect(judge('nada.telefono')).toMatch(/'nada', which is not a reference field/);
    });

    it('refuses a format the transport does not reach, and any address on a transport that reaches none', () => {
        expect(messageEffectViolations(withPath('deudor.telefono'), () => false, reach(['email'])).join('\n')).toMatch(/has format 'phone', and this channel's transport reaches 'email' only/);
        expect(messageEffectViolations(withPath('deudor.telefono'), () => false, reach([])).join('\n')).toMatch(/reaches no one by an address/);
    });
});
