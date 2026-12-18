// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The event names a tenant's webhook subscriptions may name: the catalog (FR-019, spec
 * 20261216-200929-contract-provenance, research R11.1).
 *
 * A subscription is found by the exact name an occurrence carries, so a subscription to a name nothing emits is
 * silence, never an error. Nothing tied the two together: a subscription create took any name, and a publication
 * could remove an emit its live subscriptions name. Both are judged against this one catalog now: the
 * subscription's create (`EventSubscriptionRepository`) and the publication (`effectiveContractRefusals`).
 *
 * The catalog is the contract's own emits (each `webhook` effect's `emit`, on every rule) and the engine's:
 * `conversation.turn_created`, which every persisted turn owes, and the `event_name` each `event_request`
 * capability publishes when its step suspends for a callback.
 */

import type { EventRule, FlowCapabilityDefinition } from './flow.js';

/** The engine's own event for every persisted conversation turn: delivered to the subscriptions that name it. */
export const CONVERSATION_TURN_CREATED_EVENT = 'conversation.turn_created';

/** What {@link emittableEventNames} reads of a contract, and nothing more. */
export interface EmittingContract {
    readonly events?: { readonly rules?: ReadonlyArray<Pick<EventRule, 'do'>> };
    readonly capabilities?: ReadonlyArray<FlowCapabilityDefinition>;
}

/** Every event name a subscription of this contract's tenant may name. */
export function emittableEventNames(contract: EmittingContract): ReadonlySet<string> {
    const names = new Set<string>([CONVERSATION_TURN_CREATED_EVENT]);
    for (const rule of contract.events?.rules ?? []) {
        for (const effect of rule.do) {
            if (effect.type === 'webhook') names.add(effect.emit);
        }
    }
    for (const capability of contract.capabilities ?? []) {
        if (capability.type === 'event_request') names.add(capability.config.event_name);
    }
    return names;
}

/** The sentence a refusal names the catalog with: its names, sorted. */
export function describeEmittableEventNames(names: ReadonlySet<string>): string {
    return [...names].sort().join(', ');
}
