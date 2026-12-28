// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `channels:` — tenant-declared communication surfaces.
 *
 * A channel declaration binds an IMMUTABLE tenant-chosen name to a transport
 * (reference-validated fail-closed at the persistence seam), an optional
 * audience/modality override of the transport default, and the channel's
 * pre-approved delivery templates (declaration here; provider sync state is
 * runtime state, never contract content).
 *
 * What a channel declaration NO LONGER carries, because
 * a declaration the product may own cannot hold tenant content:
 *
 *   ceiling      -> an authorization grant, `on: channels/<name>` action `use`
 *   profile      -> `treatment.profiles[].channels[]`, on the profile that says it
 *   ingress_cap  -> a `quotas` entry keyed by principal class
 *
 * The first two named tenant declarations (roles, treatment profiles) from a row
 * the platform seeds for `desk`/`cli`/`api`; the third was a second mechanism
 * bounding the same windowed counter. What is left is the surface itself.
 *
 * There is NO contract-root `namespaces:`/`transports:`
 * section, so this authoring package no longer reuses the channel port's
 * descriptor schemas — that would invert the layer (contract is the public
 * authoring toolchain; the channel port is private-product code). The
 * transport/identity/adapter machinery lives with edge-custody, where the port
 * dependency belongs.
 */

import { z } from 'zod';
import { canonicalMessage } from './text-kind.js';
import { uniqueNames, uniqueBy } from './unique-names.js';
import { ChannelNameSchema, KebabSlugSchema as SharedKebabSlugSchema } from './intent-foundation.js';

/**
 * Kebab-case identifiers that name CODE vocabulary rather than another contract
 * root: transport ids (`web-session`, `whatsapp-cloud`) and template ids. Named
 * for the character set it accepts, because it used to be called `SlugSchema`
 * too — a second, differently-spelled `SlugSchema` shadowing the snake_case one
 * from `parser/common.ts` is precisely how `channels[].profile` ended up unable to
 * name any profile that existed, and `channels[].ceiling[]` unable to name any role
 * that existed. Both fields are gone now and the hazard is not: it
 * was reachable because this schema sat beside fields naming CONTRACT roots, and
 * this file will gain such a field again. Correct for `transport`/template ids,
 * which name CODE vocabulary, and for nothing else.
 */
// This was a sixth literal of the same class. `intent-foundation` owns it, and this file
// already imports from there.
const KebabSlugSchema = SharedKebabSlugSchema;

export const ChannelTemplateVariableSchema = z
    .object({
        name: z.string().regex(/^[a-z][a-z0-9_]*$/),
        example: z.string().optional(),
    })
    .strict();
export type ChannelTemplateVariable = z.infer<typeof ChannelTemplateVariableSchema>;

export const ChannelTemplateSchema = z
    .object({
        id: KebabSlugSchema,
        version: z.number().int().min(1),
        body: canonicalMessage(z.string().min(1)),
        /** What a provider files a template under. A slug: which values a channel's transport accepts is its descriptor's (`template_fields`), judged at publish. */
        category: KebabSlugSchema.optional(),
        variables: uniqueNames<ChannelTemplateVariable>(z.array(ChannelTemplateVariableSchema), 'template variable', 'within a template').optional().default([]),
    })
    .strict();

export const ChannelDeclarationSchema = z
    .object({
        /** Immutable tenant-chosen name — the contract-internal reference vocabulary
         *  (the `name` convention shared with roles/entities/llm.services). */
        name: ChannelNameSchema,
        /**
         * Transport id. OPTIONAL: omitted ⇒ implied by a built-in surface name
         * (`desk`→web-session, `cli`/`api`→principal-direct). Stated ⇒ a built-in id
         * OR a declared adapter (`whatsapp-cloud`); resolved fail-closed at the
         * persistence seam against channel-port built-ins ∪ registered adapters.
         */
        transport: KebabSlugSchema.optional(),
        /** Overrides the transport's default audience (a context fact). */
        audience: z.enum(['human', 'machine']).optional(),
        /** Delivery modality (context fact): sync for inline surfaces, async for outbox adapters. */
        modality: z.enum(['synchronous', 'asynchronous']).optional(),
        // The rare custom-identity-space escape hatch (an adapter
        // channel whose namespace differs from the adapter default) belongs to
        // edge-custody and rides the adapter descriptor there — NOT a
        // channel-port dependency in this authoring package. See header note.
        //
        // `.strict()` below is what turns the three REMOVED fields into a parse
        // error rather than a silent drop: a contract still naming `ceiling`,
        // `profile` or `ingress_cap` is rejected with the key, so nobody publishes
        // a document believing it said something it no longer says.
        templates: uniqueBy(z.array(ChannelTemplateSchema), 'id', 'template', 'within a channel').optional().default([]),
    })
    .strict();
export type ChannelDeclaration = z.infer<typeof ChannelDeclarationSchema>;

export const ChannelsSectionSchema = z.array(ChannelDeclarationSchema);

// There is NO contract-root `namespaces:`/`transports:`
// section. Built-in transports (`web-session`, `principal-direct`) and their
// address namespaces are platform VOCABULARY (channel-port built-ins), referenced
// by a channel's `transport` (or implied by a built-in channel name). Adapter
// transports (`whatsapp-cloud`) are declared as USAGE on the channel; their physics
// + address namespace come from the adapter descriptor, not
// re-typed here. Reference resolution (built-in ∪ registered adapters) is
// fail-closed at the persistence seam.
