// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Interaction configuration types (config-model redesign)
 *
 * Defines how the runtime adapts semantic responses to a channel's context.
 * The `interaction` block dissolved: the conversation TREATMENT (behavior +
 * presentation) is one shape shared by the baseline `treatment` and each
 * `treatment.profiles[]` override. A channel names a profile; the runtime resolves
 * an EFFECTIVE treatment = baseline ⊕ profile(channel). Renderer/match/defaults
 * are gone.
 */

import type { ChannelName } from '../../schemas/intent-foundation.js';
import type { TreatmentBehavior } from './treatment-behavior.js';

// ============================================================================
// ENUMS
// ============================================================================

// A DECLARED channel id — reference-validated against the
// tenant's `channels:` section, never a platform enum. Re-exported here so the
// domain-types barrel surfaces it; consumers use `ChannelName` directly.
export type { ChannelName };

// A treatment preset name: channel declarations point at a profile.
export type ProfileName = string;

export type Audience = 'human' | 'machine';

export type Modality = 'synchronous' | 'asynchronous';

export type Tone = 'formal' | 'neutral' | 'casual' | 'technical';

export type Verbosity = 'low' | 'medium' | 'high';

export type FormatType = 'text' | 'markdown' | 'json' | 'structured';

/** The formats that answer one JSON document, which nothing may be written after. */
export const isDocumentFormat = (format: FormatType): format is 'json' | 'structured' =>
    format === 'json' || format === 'structured';

export type Envelope = 'none' | 'conversation_message' | 'email' | 'raw';

// ============================================================================
// INTERACTION STYLE
// ============================================================================

/** `model_decides` is the written name of "the treatment says nothing". */
export type StyleDirective = 'include' | 'omit' | 'model_decides';

export interface TreatmentStyle {
    readonly tone?: Tone;
    readonly verbosity?: Verbosity;
    readonly greeting?: StyleDirective;
    readonly signature?: StyleDirective;
    readonly max_length?: number;
    readonly emojis?: StyleDirective;
}

// ============================================================================
// INTERACTION CONSTRAINTS
// ============================================================================

export interface TreatmentOutput {
    readonly forbid_text_body?: boolean;
}

// ============================================================================
// INTERACTION FORMAT
// ============================================================================

export interface TreatmentFormat {
    readonly type?: FormatType;
    readonly envelope?: Envelope;
}

// ============================================================================
// INTERACTION POLICIES (runtime singleton — `treatment.rails`)
// ============================================================================

export interface CoercionRails {
    readonly enforce_machine_format?: boolean;
    readonly enforce_email_envelope?: boolean;
}

export interface SafetyRails {
    readonly require_structured_for_machine_audience?: boolean;
}

export interface Rails {
    readonly coercion?: CoercionRails;
    readonly safety?: SafetyRails;
}

// ============================================================================
// INTERACTION CONTEXT (per-request, resolved at runtime)
// ============================================================================

export interface ChannelContext {
    readonly channel_name: ChannelName;
    readonly profile?: ProfileName;
    readonly audience: Audience;
    readonly modality: Modality;
    readonly platform?: string;
    readonly tenant?: string;
    readonly locale?: string;
    readonly timezone?: string;
}

// ============================================================================
// TREATMENT (behavior + presentation)
// ============================================================================
// The baseline `treatment` and each `treatment.profiles[]` entry share this
// shape. The runtime resolves an EFFECTIVE treatment = baseline ⊕ profile(channel):
// field-level merge, most-specific wins; the list field (`instructions`) APPENDS.

export interface Treatment extends TreatmentBehavior {
    readonly style?: TreatmentStyle;
    readonly format?: TreatmentFormat;
    readonly output?: TreatmentOutput;
    readonly locale?: string;
}

export interface Profile extends Treatment {
    readonly name: string;
    /**
     * WHICH channels this profile applies to — the statement that
     * replaced `channels[].profile`, made by the declaration that owns it.
     *
     * Declared HERE and not only in the zod schema, and the omission is why: the parser
     * extended the profile with `channels` while this type did not, so the field was
     * invisible to the compiler from the loader all the way to the resolver. It rode
     * inside the profile's opaque JSONB blob, reached `mapProfiles` through a spread,
     * and no consumer could name it — which is precisely how a field with a table, a
     * primary key, an audit mirror and two fitness gates ended up with no writer and no
     * reader. Not a type tidy-up: this line is what lets `tsc` see the chain at all.
     *
     * Persisted in `contract."treatment/profiles/channels"`, never in the blob — a
     * reference to another declaration needs a foreign key, which is the same
     * correction `channels[].ceiling` (a JSONB role array) and the `role@channel`
     * quota string already took.
     */
    readonly channels?: ReadonlyArray<string>;
}

// ============================================================================
// RESOLVED TREATMENT (channel context + effective treatment)
// ============================================================================

export interface ResolvedTreatment {
    readonly context: ChannelContext;
    readonly treatment?: Treatment;
}
