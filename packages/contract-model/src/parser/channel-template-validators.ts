// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A channel's templates, judged against what its transport requires of one (`docs/policies/channels.md` §9).
 *
 * A provider that sends a template takes it only under a field of its own (a category), and a transport
 * declares which on its descriptor (`template_fields`). A pass over the contract a tenant would HOLD, because the transport
 * is a channel's and a fragment publish may omit either while storage holds it. Whether the provider has approved a template
 * is never judged here: approval is asynchronous, and an unapproved template is an outcome at send (`template_not_approved`).
 */

type TemplateField = 'category';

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
    /** The fields an installed transport requires of a template; absent or unknown transport: nothing is judged. */
    templateFieldsOf: (transport: string) => ReadonlyArray<string> | undefined,
): string[] {
    return (contract.channels ?? []).flatMap((channel, channelIndex) => {
        if (channel.transport === undefined || channel.transport === null) return [];
        const required = (templateFieldsOf(channel.transport) ?? []) as ReadonlyArray<TemplateField>;
        return (channel.templates ?? []).flatMap((template, templateIndex) => required
            .filter((field) => template[field] === undefined || template[field] === null)
            .map((field) => `channels[${channelIndex}].templates[${templateIndex}].${field}: template '${template.id}' version ${template.version} of channel '${channel.name}' states no ${field}, which its transport '${channel.transport}' requires of a template`));
    });
}
