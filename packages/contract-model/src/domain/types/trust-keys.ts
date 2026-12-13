// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Trust-keys manifest domain types
 *
 * Schema for the static `https://<deployment>/.well-known/zarel-trust-keys.json`
 * endpoint that publishes bundle-signing public keys. Third-party-stable contract.
 */

import { z } from 'zod';

// ============================================================================
// SINGLE KEY ENTRY
// ============================================================================

export const TrustKeyEntrySchema = z.object({
    kid: z.string().min(1).max(64),
    alg: z.literal('Ed25519'),
    public_key_b64: z.string().min(1),
    valid_from: z.iso.datetime(),
    valid_until: z.iso.datetime().nullable(),
});
