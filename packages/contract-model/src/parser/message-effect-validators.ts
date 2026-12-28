// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `message` effect of an event rule, judged over the whole contract (`docs/policies/contracts.md` §12).
 *
 * A pass over the contract a tenant would HOLD, as `paymentEdgeViolations` is: the effect reads the
 * channels, the roles and the grants beside it, and a fragment publish may omit any of them while storage holds
 * them, so this is never the parser's. A publish refuses a `message` that cannot take effect:
 * - the role it sends as is declared, `assumable`, and holds `use` on the channel;
 * - the channel is declared, and its transport carries a directive an adapter sends (a built-in surface answers
 *   in the response and has nowhere to send one);
 * - the template is one the channel declares (its highest version, the one the sender sends), and `variables` names exactly the template's, each a field of the
 *   rule's entity (or its `id`) that a stored record holds: a read-strategy computed field is never stored, so its message would say nothing;
 * - `to` resolves: `owner`, a role the contract declares, or `<reference>.<field>` — a reference of the rule's entity to an
 *   entity whose field is `personal` and whose `format` is one the channel's transport can reach with no prior contact
 *   (`reachableBy`). The address is never in the contract nor in the directive: it is unsealed in transit at the fetch;
 * - the rule has a record to read: a `message` on an approval or a system event has none.
 *
 * What a channel's transport allows beyond that (a party that never wrote, a window, an unapproved template) is
 * the adapter's outcome at send, never a publish refusal: the runtime knows only the closed outcomes
 * (`@zarel-ai/channel-port`).
 */
import { iterateGrants, type AuthorizationConfig } from '../domain/types/authorization.js';
import type { EventMessageEffect } from '../domain/types/flow.js';
import { latestTemplateVersion } from '../domain/types/channel-template-version.js';
import { RECORD_ID_TEMPLATE_FIELD } from '../domain/types/flow-effect-templates.js';

/** What the pass reads of a contract, in a document and in a stored contract. */
export interface MessageEffectShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly fields: ReadonlyArray<{
            readonly name: string;
            readonly type?: string | undefined;
            readonly references?: string | undefined;
            readonly personal?: boolean | undefined;
            readonly compute?: { readonly strategy?: string | undefined } | undefined;
            /** The closed, type-aware block; only its `format` is read here. */
            readonly constraints?: unknown;
        }>;
    }>;
    readonly roles: ReadonlyArray<{ readonly name: string; readonly assumable?: boolean | undefined }>;
    readonly channels?: ReadonlyArray<{
        readonly name: string;
        readonly transport?: string | undefined;
        readonly templates?: ReadonlyArray<{ readonly id: string; readonly version: number; readonly variables?: ReadonlyArray<{ readonly name: string }> | undefined }> | undefined;
    }> | undefined;
    readonly authorization?: AuthorizationConfig | undefined;
    readonly events?: {
        readonly rules?: ReadonlyArray<{
            readonly name: string;
            readonly on: string;
            readonly entity?: string | undefined;
            readonly do: ReadonlyArray<{ readonly type: string }>;
        }> | undefined;
    } | undefined;
}

const isMessage = (effect: { readonly type: string }): effect is EventMessageEffect => effect.type === 'message';

/** The triggers whose occurrence is a record of an entity, the only thing a `message`'s variables can read. */
const RECORD_TRIGGERS: ReadonlySet<string> = new Set(['record.created', 'record.updated', 'record.deleted', 'record.due', 'state.transitioned']);

/**
 * The refusals of every `message` effect in a contract; `[]` when it declares none or all hold.
 * `isInlineTransport` is the installed transports' own predicate, which an offline validator has none of: absent,
 * the transport is not judged.
 */
export function messageEffectViolations(
    contract: MessageEffectShape,
    isInlineTransport?: (transport: string) => boolean,
    /** The address forms (`format`s) an installed transport reaches by an address alone; absent, the form is not judged. */
    reachableBy?: (transport: string) => ReadonlyArray<string> | undefined,
): string[] {
    const refusals: string[] = [];
    const roles = new Map(contract.roles.map((role) => [role.name, role]));
    const channels = new Map((contract.channels ?? []).map((channel) => [channel.name, channel]));
    const entities = new Map(contract.entities.map((entity) => [entity.name, {
        nameable: new Set([RECORD_ID_TEMPLATE_FIELD, ...entity.fields.filter((f) => f.compute?.strategy !== 'read').map((f) => f.name)]),
        unstored: new Set(entity.fields.filter((f) => f.compute?.strategy === 'read').map((f) => f.name)),
    }]));
    const used = new Set<string>();
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind === 'channels' && grant.action === 'use') used.add(`${grant.role}\u0000${grant.name}`);
    }
    (contract.events?.rules ?? []).forEach((rule, ruleIndex) => {
        rule.do.forEach((effect, effectIndex) => {
            if (!isMessage(effect)) return;
            const at = `events.rules[${ruleIndex}].do[${effectIndex}]`;
            const refuse = (path: string, why: string): void => {
                refusals.push(`Event rule '${rule.name}' message effect (${at}.${path}): ${why}`);
            };
            if (!RECORD_TRIGGERS.has(rule.on)) {
                refuse('type', `a \`${rule.on}\` rule has no record for a message to read, so it sends none`);
            }
            const role = roles.get(effect.as_role);
            if (role === undefined) {
                refuse('as_role', `'${effect.as_role}' is not a declared role`);
            } else if (role.assumable !== true) {
                refuse('as_role', `'${effect.as_role}' must be a declared role with 'assumable: true'`);
            }
            const channel = channels.get(effect.channel);
            if (channel === undefined) {
                refuse('channel', `'${effect.channel}' is not a declared channel (available: ${[...channels.keys()].join(', ') || 'none'})`);
            } else {
                if (isInlineTransport !== undefined && (channel.transport === undefined || isInlineTransport(channel.transport))) {
                    refuse('channel', `'${effect.channel}' answers in the response and sends no message to a party: name a channel on an adapter transport`);
                }
                if (role !== undefined && role.assumable === true && !used.has(`${effect.as_role}\u0000${effect.channel}`)) {
                    refuse('as_role', `'${effect.as_role}' holds no \`use\` on channels/${effect.channel}, so it may not send on it`);
                }
                const template = latestTemplateVersion(channel.templates ?? [], (t) => t.id === effect.template);
                if (template === undefined) {
                    refuse('template', `channel '${effect.channel}' declares no template '${effect.template}' (declared: ${[...new Set((channel.templates ?? []).map((t) => t.id))].join(', ') || 'none'})`);
                } else {
                    const needed = (template.variables ?? []).map((v) => v.name);
                    const given = (effect.variables ?? []).map((v) => v.name);
                    const missing = needed.filter((name) => !given.includes(name));
                    const extra = given.filter((name) => !needed.includes(name));
                    if (missing.length > 0) refuse('variables', `template '${template.id}' needs ${missing.map((n) => `'${n}'`).join(', ')}, which this effect does not give`);
                    if (extra.length > 0) refuse('variables', `template '${template.id}' has no variable ${extra.map((n) => `'${n}'`).join(', ')}`);
                }
            }
            const fields = rule.entity === undefined ? undefined : entities.get(rule.entity);
            if (fields !== undefined) {
                (effect.variables ?? []).forEach((variable, index) => {
                    if (fields.unstored.has(variable.from)) {
                        refuse(`variables[${index}].from`, `'${variable.from}' is a read-strategy computed field of '${rule.entity}', which no stored record holds, so the message would say nothing there: give it 'strategy: write', or name a stored field`);
                    } else if (!fields.nameable.has(variable.from)) {
                        refuse(`variables[${index}].from`, `'${rule.entity}' declares no field '${variable.from}' (it may name: ${[...fields.nameable].join(', ')})`);
                    }
                });
            }
            if (effect.to.startsWith('role:') && !roles.has(effect.to.slice('role:'.length))) {
                refuse('to', `'${effect.to}' names a role this contract does not declare`);
            }
            const path = personalPathOf(effect.to);
            if (path !== undefined) {
                const why = personalPathRefusal(contract, rule.entity, path, channel?.transport, reachableBy);
                if (why !== undefined) refuse('to', why);
            }
        });
    });
    return refusals;
}

/** `<reference>.<field>` of a `to`, or `undefined` when `to` is a party. */
function personalPathOf(to: string): { readonly reference: string; readonly field: string } | undefined {
    if (to === 'owner' || to.startsWith('role:')) return undefined;
    const [reference, field] = to.split('.');
    return reference === undefined || field === undefined ? undefined : { reference, field };
}

/** Why a `<reference>.<field>` recipient cannot take effect, or `undefined` when it can. */
function personalPathRefusal(
    contract: MessageEffectShape,
    entityName: string | undefined,
    path: { readonly reference: string; readonly field: string },
    transport: string | undefined,
    reachableBy: ((transport: string) => ReadonlyArray<string> | undefined) | undefined,
): string | undefined {
    const to = `${path.reference}.${path.field}`;
    const entity = contract.entities.find((e) => e.name === entityName);
    if (entity === undefined) return undefined; // a rule with no entity is refused where its record is read
    const reference = entity.fields.find((f) => f.name === path.reference);
    if (reference === undefined || reference.type !== 'reference' || reference.references === undefined) {
        return `'${to}' names '${path.reference}', which is not a reference field of '${entity.name}'`;
    }
    const target = contract.entities.find((e) => e.name === reference.references);
    const field = target?.fields.find((f) => f.name === path.field);
    if (target === undefined || field === undefined) {
        return `'${to}' names no field '${path.field}' on '${reference.references}'`;
    }
    if (field.personal !== true) {
        return `'${to}' is not \`personal\`: only a sealed value may be read as an address in transit, so declare '${target.name}.${field.name}' \`personal: true\``;
    }
    const format = formatOf(field.constraints);
    const reachable = transport === undefined ? undefined : reachableBy?.(transport);
    if (reachable !== undefined && (format === undefined || !reachable.includes(format))) {
        return reachable.length === 0
            ? `the transport of this channel reaches no one by an address (a party must have written to it first): '${to}' cannot be its recipient`
            : `'${to}' has format ${format === undefined ? 'none' : `'${format}'`}, and this channel's transport reaches ${reachable.map((f) => `'${f}'`).join(', ')} only`;
    }
    return undefined;
}

const formatOf = (constraints: unknown): string | undefined => {
    if (typeof constraints !== 'object' || constraints === null || !('format' in constraints)) return undefined;
    return typeof constraints.format === 'string' ? constraints.format : undefined;
};
