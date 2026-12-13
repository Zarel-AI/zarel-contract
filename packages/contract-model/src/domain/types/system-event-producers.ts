// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Every `system.event` something emits, and who emits it — the one census of producers.
 *
 * A `system.event` rule names its event by string, and nothing at run time tells a rule whose
 * event is never produced from one whose event has not happened yet: it publishes, and it never
 * fires. So the rule schema (`SystemEventRuleSchema`, read by the publish and by the granular
 * event-rule door) refuses an event that is not here, naming the ones that are, and each producer
 * takes its event name from here rather than spelling it.
 *
 * The census is held to the code by contract's `a-system-event-rule-needs-a-producer.test.ts`,
 * which finds every writer of a `system.event` outbox row in the runtime and requires it to be one
 * listed below, and by platform-api's `lifecycle-system-events.test.ts`, which holds every event the
 * platform composes to this list.
 */

import { SCHEDULE_FIRED_EVENT } from './schedule-fired.js';
import { TOPIC_GATE_HARD_REFUSED_EVENT } from './topic-gate-hard-refused.js';

/** A flow instance reached `completed` (flow-engine's `buildFlowCompletionEvent`). */
export const FLOW_COMPLETED_EVENT = 'flow.completed' as const;
/** A flow instance reached `failed`. */
export const FLOW_FAILED_EVENT = 'flow.failed' as const;

/** The platform's provisioning attempt for this tenant concluded, with an `outcome` (ADR-0131 D7). */
export const LIFECYCLE_PROVISION_COMPLETED = 'lifecycle.provision_completed' as const;
/** The platform soft-deleted this tenant. */
export const LIFECYCLE_SOFT_DELETED = 'lifecycle.soft_deleted' as const;

/**
 * The event names some producer emits: the closed set a `system.event` rule may name. The rule
 * schema is `z.enum` over it, so a parsed rule's `event` is typed as one of them.
 */
export const PRODUCED_SYSTEM_EVENT_NAMES = [
    FLOW_COMPLETED_EVENT,
    FLOW_FAILED_EVENT,
    SCHEDULE_FIRED_EVENT,
    TOPIC_GATE_HARD_REFUSED_EVENT,
    LIFECYCLE_PROVISION_COMPLETED,
    LIFECYCLE_SOFT_DELETED,
] as const;

export type ProducedSystemEvent = typeof PRODUCED_SYSTEM_EVENT_NAMES[number];

export interface SystemEventProducer {
    /** Who emits it, as the refusal names it to an author. */
    readonly producer: string;
    /**
     * The runtime source file that writes the event's `system.event` outbox row, relative to the
     * repository root. What the census test holds this list to.
     */
    readonly writer: string;
}

/** Who produces each event, keyed by it: the compiler holds every name above to an entry here. */
const PRODUCERS: Readonly<Record<ProducedSystemEvent, SystemEventProducer>> = {
    [FLOW_COMPLETED_EVENT]: {
        producer: 'a flow of this contract completing',
        writer: 'runtime/packages/record-service/src/events/application/flow-completion-sink.ts',
    },
    [FLOW_FAILED_EVENT]: {
        producer: 'a flow of this contract failing',
        writer: 'runtime/packages/record-service/src/events/application/flow-completion-sink.ts',
    },
    [SCHEDULE_FIRED_EVENT]: {
        producer: 'a schedule of this contract firing a slot',
        writer: 'runtime/packages/record-service/src/schedules/application/schedule-clock.ts',
    },
    [TOPIC_GATE_HARD_REFUSED_EVENT]: {
        producer: 'the topic gate refusing a turn under one of this contract\'s hard refusals',
        writer: 'runtime/packages/cognitive-engine/src/service/topic-gate-wiring/hard-refusal-audit.ts',
    },
    [LIFECYCLE_PROVISION_COMPLETED]: {
        producer: 'the platform, when it finishes provisioning the tenant',
        writer: 'runtime/packages/task-worker/src/handlers/system-event-publish.handler.ts',
    },
    [LIFECYCLE_SOFT_DELETED]: {
        producer: 'the platform, when it soft-deletes the tenant',
        writer: 'runtime/packages/task-worker/src/handlers/system-event-publish.handler.ts',
    },
};

/** Every produced event with its producer, in {@link PRODUCED_SYSTEM_EVENT_NAMES} order. */
export const SYSTEM_EVENT_PRODUCERS: ReadonlyArray<SystemEventProducer & { readonly event: ProducedSystemEvent }> =
    PRODUCED_SYSTEM_EVENT_NAMES.map((event) => ({ event, ...PRODUCERS[event] }));

/** The refusal of a `system.event` rule whose event nothing produces, naming the ones that are. */
export function unproducedSystemEventMessage(event: unknown): string {
    return `nothing produces the system event '${String(event)}', so the rule would never fire. The system events are: `
        + SYSTEM_EVENT_PRODUCERS.map((p) => `'${p.event}' (${p.producer})`).join(', ') + '.';
}

/** {@link PRODUCED_SYSTEM_EVENT_NAMES} as a set, for a membership question. */
export const PRODUCED_SYSTEM_EVENTS: ReadonlySet<string> = new Set(PRODUCED_SYSTEM_EVENT_NAMES);
