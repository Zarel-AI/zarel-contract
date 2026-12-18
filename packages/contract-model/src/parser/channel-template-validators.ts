// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A channel's templates, judged against what its transport requires of one (`docs/policies/channels.md` §9).
 *
 * A provider that sends a template takes it under fields of its own (a category) and accepts only some values of each; a transport
 * declares both on its descriptor (`template_fields`). The pass refuses a missing required field, a value the transport does not
 * accept, and a field it does not take, since data nothing reads is not allowed. A pass over the contract a tenant would HOLD, because the transport
 * is a channel's and a fragment publish may omit either while storage holds it. Whether the provider has approved a template
 * is never judged here: approval is asynchronous, and an unapproved template is an outcome at send (`template_not_approved`).
 */

/** A field of a template a transport takes, with the values it accepts of it (`TransportDescriptor.template_fields`). */
export interface TemplateFieldDeclaration {
    readonly field: string;
    readonly values: ReadonlyArray<string>;
}

/** The fields a template may state: the contract language's, whichever transport takes them. */
const TEMPLATE_FIELDS = ['category'] as const;

export interface ChannelTemplateShape {
    readonly channels?: ReadonlyArray<{
        readonly name: string;
        readonly transport?: string | null | undefined;
        readonly templates?: ReadonlyArray<{
            readonly id: string;
            readonly version: number;
            readonly category?: string | null | undefined;
        }> | undefined;
    }> | undefined;
}

/** The contract as it would be stored, read for its channels only. */
export function channelTemplateViolations(
    contract: ChannelTemplateShape,
    /** The fields an installed transport takes of a template; absent for an unknown transport: nothing is judged. */
    templateFieldsOf: (transport: string) => ReadonlyArray<TemplateFieldDeclaration> | undefined,
): string[] {
    return (contract.channels ?? []).flatMap((channel, channelIndex) => {
        if (channel.transport === undefined || channel.transport === null) return [];
        const taken = templateFieldsOf(channel.transport);
        if (taken === undefined) return [];
        return (channel.templates ?? []).flatMap((template, templateIndex) => {
            const at = `channels[${channelIndex}].templates[${templateIndex}]`;
            const of = `template '${template.id}' version ${template.version} of channel '${channel.name}'`;
            return TEMPLATE_FIELDS.flatMap((field) => {
                const declared = taken.find((d) => d.field === field);
                const value = template[field];
                const stated = value !== undefined && value !== null;
                if (declared === undefined) {
                    return stated ? [`${at}.${field}: ${of} states ${field} '${value}', which its transport '${channel.transport}' takes no ${field} of, and a field nothing reads is refused`] : [];
                }
                if (!stated) return [`${at}.${field}: ${of} states no ${field}, which its transport '${channel.transport}' requires of a template`];
                return declared.values.includes(value)
                    ? []
                    : [`${at}.${field}: ${of} states ${field} '${value}', which its transport '${channel.transport}' does not accept; it accepts ${declared.values.join(', ')}`];
            });
        });
    });
}
