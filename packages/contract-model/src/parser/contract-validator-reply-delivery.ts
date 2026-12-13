// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A channel that delivers only a reply's text cannot be given a reply that is a document.
 *
 * Nothing is written after a JSON body, so under a document a challenge's code travels only
 * in the reply's `pending_confirmation`. A channel whose transport leaves through a directive sends
 * `turn.content` alone, so that field never reaches the person: they get no `CONFIRM <code>`, cannot
 * decide, and the hold runs to its expiry. Nothing unauthorized happens, and nobody is told either,
 * so publish refuses a configuration that could never have worked.
 *
 * It is judged over the contract a publication leaves, because the channel, the profile naming it,
 * the baseline and the rails are each written by a door of their own. WHICH transports deliver a
 * reply whole is injected: it is the transport's own declaration, the one predicate egress asks.
 */

import { isDocumentFormat, type Audience, type Profile, type Rails, type Treatment } from '../domain/types/treatment.js';

export interface ReplyDeliveryShape {
    readonly treatment?: Pick<Treatment, 'format' | 'output'>;
    readonly profiles?: ReadonlyArray<Pick<Profile, 'name' | 'format' | 'output' | 'channels'>>;
    readonly rails?: Rails;
    readonly channels?: ReadonlyArray<{ readonly name: string; readonly transport?: string; readonly audience?: Audience }>;
}

/** What makes this channel's reply a document, in words that name its source, or nothing. */
function whatMakesItADocument(
    channel: NonNullable<ReplyDeliveryShape['channels']>[number],
    contract: ReplyDeliveryShape,
): string | null {
    const profile = contract.profiles?.find((p) => p.channels?.includes(channel.name));
    const inherited = profile === undefined
        ? 'the baseline treatment'
        : `the baseline treatment, which profile '${profile.name}' does not override,`;

    const format = profile?.format?.type ?? contract.treatment?.format?.type ?? 'markdown';
    if (isDocumentFormat(format)) {
        const source = profile?.format?.type !== undefined ? `profile '${profile.name}'` : inherited;
        return `${source} gives it format '${format}'`;
    }
    const forbids = profile?.output?.forbid_text_body ?? contract.treatment?.output?.forbid_text_body;
    if (forbids === true) {
        const source = profile?.output?.forbid_text_body !== undefined ? `profile '${profile.name}'` : inherited;
        return `${source} gives it \`output.forbid_text_body\``;
    }
    if (channel.audience === 'machine') {
        const named = profile !== undefined ? ` (its profile is '${profile.name}')` : '';
        if (contract.rails?.coercion?.enforce_machine_format === true) {
            return `its audience is \`machine\`${named}, so \`treatment.rails.coercion.enforce_machine_format\` makes its format 'json'`;
        }
        if (contract.rails?.safety?.require_structured_for_machine_audience === true) {
            return `its audience is \`machine\`${named}, so \`treatment.rails.safety.require_structured_for_machine_audience\` makes its format 'json'`;
        }
    }
    return null;
}

/** The channels of `contract` a person could never decide a challenge on, each as a refusal. */
export function documentReplyDeliveryViolations(
    contract: ReplyDeliveryShape,
    isInlineTransport: (transport: string) => boolean,
): string[] {
    const refusals: string[] = [];
    for (const channel of contract.channels ?? []) {
        if (channel.transport === undefined || isInlineTransport(channel.transport)) continue;
        const reason = whatMakesItADocument(channel, contract);
        if (reason === null) continue;
        refusals.push(
            `Channel '${channel.name}' on transport '${channel.transport}' delivers only a reply's text to a person, and ${reason}. `
            + 'Nothing is written after a JSON document, so a challenge\'s code would travel only in `pending_confirmation`, '
            + 'which this channel never sends: the person could not confirm, and the hold would run to its expiry. '
            + 'Give the channel a format that renders as prose (`text` or `markdown`), or take it off what makes it a document.',
        );
    }
    return refusals;
}
