// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A webhook's `payload.include` names only what an occurrence carries. An occurrence holds the
 * record as stored, and a read-strategy computed field is not stored, so naming one published a key every
 * delivery left out. Since a stored field reads only its own record, this is what a total over other
 * records would otherwise silently become.
 *
 * A publish judges the contract as it will be stored too (`effectiveEventRuleRefusals`), where a rule and
 * its entity may have arrived in separate writes.
 */

import { ValidationError } from '@zarel-ai/core';

interface WebhookShape {
    readonly entities?: ReadonlyArray<{
        readonly name: string;
        readonly fields: ReadonlyArray<{ readonly name: string; readonly compute?: { readonly strategy: string } | undefined }>;
    }> | undefined;
    readonly events?: {
        readonly rules?: ReadonlyArray<{
            readonly name: string;
            readonly entity?: string | undefined;
            readonly do: ReadonlyArray<{ readonly type: string; readonly payload?: unknown }>;
        }> | undefined;
    } | undefined;
}

const includedBy = (payload: unknown): readonly string[] => {
    const include = typeof payload === 'object' && payload !== null ? (payload as { include?: unknown }).include : undefined;
    return Array.isArray(include) ? include as string[] : [];
};

export function webhookPayloadViolations(contract: WebhookShape): string[] {
    const errors: string[] = [];
    for (const rule of contract.events?.rules ?? []) {
        const entity = contract.entities?.find(e => e.name === rule.entity);
        if (!entity) continue;
        for (const effect of rule.do) {
            if (effect.type !== 'webhook') continue;
            for (const name of includedBy(effect.payload)) {
                if (entity.fields.find(f => f.name === name)?.compute?.strategy !== 'read') continue;
                errors.push(
                    `Event rule '${rule.name}': webhook payload includes '${name}', a read-strategy computed field of '${entity.name}'. `
                    + 'An occurrence carries the record as stored, so no delivery would hold it. Remove it from `include`.',
                );
            }
        }
    }
    return errors;
}

/** Throws the refusals {@link webhookPayloadViolations} finds. */
export function validateWebhookPayloads(contract: WebhookShape): void {
    const errors = webhookPayloadViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
