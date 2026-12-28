// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { ownValue, ValidationError } from '@zarel-ai/core';
import { approvalRulePayloadKeys } from '../domain/types/approval-request.js';
import { SCHEDULE_FIRED_EVENT } from '../domain/types/schedule-fired.js';
import type { CheckTrigger } from '../domain/types/schema.js';
import { HARD_REFUSAL_FALLBACK_CATEGORY, TOPIC_GATE_HARD_REFUSED_EVENT } from '../domain/types/topic-gate-hard-refused.js';
import { FLOW_EFFECT_PUBLIC_AS_ROLE, RECORD_ID_TEMPLATE_FIELD, recordTemplateField } from '../domain/types/flow-effect-templates.js';
import { FLOW_COMPLETED_EVENT, FLOW_FAILED_EVENT } from '../domain/types/system-event-producers.js';
import type { EventRule, FlowCapabilityDefinition } from '../domain/types/flow.js';
import type { AuthorizationConfig } from '../domain/types/authorization.js';
import type { SystemContract } from './contract-schema.js';
import { validateExternalToolCapabilities, type ExternalToolShape } from './contract-validator-external-tool.js';
import { validateHeadlessFlowConfirms } from './contract-validator-headless-confirm.js';
import { whyNotABooleanField } from './contract-validator-record-condition.js';
import { comparisonPairs, dottedEventIdentifiers, readsBareIdentifier } from './event-condition-reads.js';
import { actionNamesOf, actionsOfTransitions } from './transition-actions.js';
import { initialStateOf } from './field-value-domain.js';
import { NO_CONTRIBUTED_NAMES, type ContributedNameSet } from './contributed-names.js';
import { CrossRootReferenceCollector, renderCrossRootReference, reportStructuralThenUnresolved } from './reference-error.js';

// ============================================================================
// Flow Execution Model cross-validation
// ============================================================================

/** A capability as either side holds it: the parsed document's or the loaded contract's. */
type JudgedCapability = FlowCapabilityDefinition | NonNullable<SystemContract['capabilities']>[number];


/**
 * What the flow-family passes read — flows and their steps, the capabilities a step names, the
 * actions and transient schemas a capability names, the entities an action writes with their checks
 * and state machines, and the rules that start a flow — and nothing more. A parsed document
 * (`SystemContract`) is one as it stands; a stored contract becomes one through
 * `storedContractShapeOf`, so the contract a granular edit leaves the tenant holding is judged by
 * these same passes, in these same words.
 */
export interface FlowShape {
    readonly authorization?: AuthorizationConfig | undefined;
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly checks?: ReadonlyArray<{
            readonly name: string;
            readonly on: ReadonlyArray<CheckTrigger>;
            readonly approved_by?: 'nobody' | 'actor' | 'others' | undefined;
            readonly expression?: string | undefined;
        }> | undefined;
        readonly sync?: unknown;
        readonly fields: ReadonlyArray<{
            readonly name: string;
            readonly type?: string | undefined;
            readonly required?: boolean | undefined;
            readonly compute?: unknown;
            /** What a state-machine field is born at (`initialStateOf`). */
            readonly default?: unknown;
            readonly options?: ReadonlyArray<string> | undefined;
            readonly transitions?: ReadonlyArray<{
                readonly from: unknown;
                readonly to: unknown;
                readonly as?: string | undefined;
                readonly writes?: ReadonlyArray<string> | undefined;
            }> | undefined;
        }>;
    }>;
    readonly actions?: ReadonlyArray<{ readonly name: string; readonly entity: string; readonly type: string }> | undefined;
    readonly capabilities?: ReadonlyArray<JudgedCapability> | undefined;
    readonly schemas?: ReadonlyArray<{
        readonly name: string;
        readonly from?: string | undefined;
        readonly take: ReadonlyArray<string>;
        readonly fields: ReadonlyArray<{ readonly name: string; readonly required?: boolean | undefined }>;
    }> | undefined;
    readonly flows?: ReadonlyArray<{
        readonly name: string;
        readonly trigger: { readonly type: string; readonly inputs?: ReadonlyArray<{ readonly name: string }> | undefined };
        readonly steps: ReadonlyArray<{
            readonly name: string;
            readonly capability?: string | undefined;
            readonly action?: string | undefined;
            readonly depends_on?: ReadonlyArray<string> | undefined;
            readonly input: Readonly<Record<string, unknown>>;
        }>;
    }> | undefined;
    readonly events?: { readonly rules?: ReadonlyArray<JudgedEventRule> | undefined } | undefined;
}

/**
 * Every refusal the flow-family passes give `contract`, collected rather than thrown: the publish
 * runs them one by one inside `validateContract`, and a stored contract is judged by all of them at
 * once, so an edit that breaks two learns of both. A pass is a gate on the next only where the
 * publish makes it one — `validateFlowDAGs` reads step names `validateFlowStepCapabilities` does not.
 */
export function flowViolations(contract: FlowShape & ExternalToolShape): string[] {
    const errors: string[] = [];
    for (const pass of [
        validateSchemaDerivations, validateFlowStepActionRefs, validateCapabilitySchemaRefs,
        validateCapabilityNames, validateFlowStepCapabilities, validateCreateStepsStateNoOwner,
        validateCreateStepsStateNoLaterState, validateCapabilityUsage, validateFlowDAGs, validateHeadlessFlowReachability,
        validateHeadlessFlowsCallNoLlm, validateValidationStepInputs, validateTriggerPayloadReads,
    ]) {
        try {
            pass(contract);
        } catch (e) {
            if (!(e instanceof ValidationError)) throw e;
            errors.push(...e.errors);
        }
    }
    errors.push(...validateHeadlessFlowConfirms(contract));
    errors.push(...validateExternalToolCapabilities(contract));
    return errors;
}

/**
 * A schema's `from` and the field names it takes from it are cross-root references into `entities`.
 * The schema's own rules (a name declared twice, a named field with no `from`) are the parser's.
 */
export function validateSchemaDerivations(contract: FlowShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): void {
    if (!contract.schemas) return;
    const unresolved = new CrossRootReferenceCollector();
    const errors: string[] = [];
    const entityNames = new Set([...contract.entities.map(e => e.name), ...contributed.entities]);
    for (const [index, schema] of contract.schemas.entries()) {
        const { name } = schema;
        if (schema.from === undefined) continue;
        const at = `schema '${name}'`;
        unresolved.require(`schemas[${index}].from`, schema.from, 'entities', entityNames, at);
        const entity = contract.entities.find(e => e.name === schema.from);
        if (entity === undefined) continue;
        const available = new Set(entity.fields.map(f => f.name));
        for (const entry of schema.take) {
            if (!available.has(entry)) {
                errors.push(`${at}: field '${entry}' does not exist on entity '${schema.from}'. Available fields: ${[...available].join(', ') || '(none)'}`);
            }
        }
    }
    unresolved.throwIfAny();
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * The names a schema requires: a field it declares `required`, and a field it takes from an entity that the
 * entity requires. A name of an entity not in this contract is unknown here, so it is not counted.
 */
export function requiredFieldsOf(schema: NonNullable<FlowShape['schemas']>[number], entities: FlowShape['entities']): string[] {
    const source = schema.from === undefined ? undefined : entities.find(e => e.name === schema.from);
    return [
        ...schema.take.filter((entry) => source?.fields.find(f => f.name === entry)?.required === true),
        ...schema.fields.filter((entry) => entry.required === true).map((entry) => entry.name),
    ];
}

/**
 * `flows[].steps[].action` references into `actions`. It reports through the shared carrier,
 * so the failure names the REFERENCING path the author must go and edit, and every unresolved
 * reference surfaces at once rather than one publish round-trip per typo.
 */
export function validateFlowStepActionRefs(contract: FlowShape): void {
    if (!contract.flows) return;
    const actionNames = actionNamesOf(contract);
    const unresolved = new CrossRootReferenceCollector();
    contract.flows.forEach((flow, flowIndex) => {
        flow.steps.forEach((step, stepIndex) => {
            if (step.action === undefined) return;
            unresolved.require(
                `flows[${flowIndex}].steps[${stepIndex}].action`,
                step.action,
                'actions',
                actionNames,
                `flow '${flow.name}', step '${step.name}'`,
            );
        });
    });
    unresolved.throwIfAny();
}

/**
 * The config key each capability type carries its `schemas` reference under. The
 * key is part of the referencing path — an author fixing the error edits
 * `config.output_schema`, not some generic "schema ref" — so it is resolved here
 * rather than flattened away.
 */
function capabilitySchemaReference(
    capability: JudgedCapability,
): { readonly key: string; readonly ref: string } | undefined {
    switch (capability.type) {
    case 'llm':
    case 'rule_engine':
    case 'event_request':
        return capability.config.output_schema
            ? { key: 'config.output_schema', ref: capability.config.output_schema }
            : undefined;
    case 'validation':
        return capability.config.schema_ref
            ? { key: 'config.schema_ref', ref: capability.config.schema_ref }
            : undefined;
    default:
        return undefined;
    }
}

/** `capabilities[].config.*` references into `schemas`. */
export function validateCapabilitySchemaRefs(contract: FlowShape): void {
    if (!contract.capabilities) return;
    const schemaNames = new Set((contract.schemas ?? []).map((s) => s.name));
    const unresolved = new CrossRootReferenceCollector();
    contract.capabilities.forEach((cap, index) => {
        const reference = capabilitySchemaReference(cap);
        if (!reference) return;
        unresolved.require(
            `capabilities[${index}].${reference.key}`, reference.ref, 'schemas', schemaNames,
            `capability '${cap.name}'`,
        );
    });
    unresolved.throwIfAny();
}

export function validateCapabilityNames(contract: FlowShape): void {
    if (!contract.capabilities) return;
    const seen = new Set<string>();
    for (const cap of contract.capabilities) {
        if (seen.has(cap.name)) {
            throw new ValidationError([
                `Duplicate capability name '${cap.name}'`,
            ]);
        }
        seen.add(cap.name);
    }
    // A pause and its resume match a step on the name of its target, so a capability and an
    // action answering to one name would let a resume pick the wrong step.
    const actionNames = actionNamesOf(contract);
    const shared = contract.capabilities.filter(cap => actionNames.has(cap.name)).map(cap => cap.name);
    if (shared.length > 0) {
        throw new ValidationError(shared.map(name =>
            `Capability '${name}' shares its name with an action: a flow step's target is told apart by its name`));
    }
}

/** `flows[].steps[].capability` references into `capabilities`. */
export function validateFlowStepCapabilities(contract: FlowShape): void {
    if (!contract.flows) return;
    const capNames = new Set((contract.capabilities ?? []).map(c => c.name));
    const unresolved = new CrossRootReferenceCollector();
    contract.flows.forEach((flow, flowIndex) => {
        flow.steps.forEach((step, stepIndex) => {
            if (step.capability === undefined) return;
            unresolved.require(
                `flows[${flowIndex}].steps[${stepIndex}].capability`,
                step.capability,
                'capabilities',
                capNames,
                `flow '${flow.name}', step '${step.name}'`,
            );
        });
    });
    unresolved.throwIfAny();
}

/**
 * A flow step that CREATES records does not state their owner.
 *
 * The owner of a record a flow creates is the flow's actor — the create seam derives it — and
 * naming anyone else is an owner-assignment authority a flow step does not carry. The runtime
 * refuses such a step; this refuses it at publish, so an author learns it from the contract
 * rather than from the run logs of every execution.
 */
export function validateCreateStepsStateNoOwner(contract: FlowShape): void {
    if (!contract.flows) return;
    const actions = new Map([...(contract.actions ?? []), ...actionsOfTransitions(contract)].map(a => [a.name, a]));
    const errors: string[] = [];
    for (const flow of contract.flows) {
        for (const step of flow.steps) {
            const action = step.action === undefined ? undefined : actions.get(step.action);
            if (!action) continue;
            const creates = action.type === 'create';
            if (creates && Object.prototype.hasOwnProperty.call(step.input, 'owner_name')) {
                errors.push(
                    `flow '${flow.name}', step '${step.name}': a step that creates '${action.entity}' records `
                    + 'cannot state owner_name — the record is owned by the flow actor',
                );
            }
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * A flow step that CREATES records states none of their state-machine fields at a state other than
 * the machine's initial one.
 *
 * A create is born at the initial state, and the record seam refuses a create that states another
 * (`initializeGovernedFieldsForCreate`), so such a step fails on every run. A later state is reached
 * by a step that transitions the record. Only a literal is decidable here: a `{{…}}` template is what
 * a run resolves, and the seam judges it then. The initial state itself is accepted.
 */
export function validateCreateStepsStateNoLaterState(contract: FlowShape): void {
    if (!contract.flows) return;
    const actions = new Map([...(contract.actions ?? []), ...actionsOfTransitions(contract)].map(a => [a.name, a]));
    const entities = new Map(contract.entities.map(e => [e.name, e]));
    const errors: string[] = [];
    for (const flow of contract.flows) {
        for (const step of flow.steps) {
            const action = step.action === undefined ? undefined : actions.get(step.action);
            if (!action || action.type !== 'create') continue;
            for (const field of entities.get(action.entity)?.fields ?? []) {
                if ((field.transitions?.length ?? 0) === 0) continue;
                const stated = ownValue(step.input, field.name);
                if (typeof stated !== 'string' && typeof stated !== 'number' && typeof stated !== 'boolean') continue;
                if (typeof stated === 'string' && stated.includes('{{')) continue;
                const initial = initialStateOf(field.default);
                if (String(stated) !== initial) {
                    errors.push(
                        `flow '${flow.name}', step '${step.name}': a step that creates '${action.entity}' records `
                        + `cannot state ${field.name} '${String(stated)}' — a record is born at its state machine's `
                        + `initial state '${initial}', and a later state is reached by a step that transitions it`,
                    );
                }
            }
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * Declared start-mode = real reachability, in both directions.
 *
 * A `headless` flow is started ONLY by name from an ECA rule / system.event `flow` effect
 * (`events.rules[].do[]` with `type: 'flow'`, `start: <flow>`) — it is never surfaced to the
 * assistant. So a headless flow that no rule starts is unreachable dead weight. Require every
 * headless flow to be the `start` target of ≥1 flow effect. (Conversational flows are reachable
 * by construction — they are surfaced to the assistant.)
 *
 * And a rule's `flow` effect starts ONLY a headless flow. A rule-started run has no
 * conversation: the worker runs it with nobody to ask. A `conversational` flow started that way
 * would be one whose declared mode lies about how it runs — its confirms fail at the start yet
 * pause on a resume, and the publish refusal for headless flows that reach a confirm could not
 * see it. With this, `trigger.type` IS how a run executes, everywhere it is read.
 */
export function validateHeadlessFlowReachability(contract: FlowShape): void {
    if (!contract.flows) return;
    const started = new Set<string>();
    const conversational = new Set(contract.flows.filter((f) => f.trigger.type !== 'headless').map((f) => f.name));
    const startsConversational: string[] = [];
    for (const rule of contract.events?.rules ?? []) {
        for (const effect of rule.do) {
            if (effect.type !== 'flow') continue;
            started.add(effect.start);
            if (conversational.has(effect.start)) {
                startsConversational.push(
                    `Event rule '${rule.name}' starts flow '${effect.start}', which is 'conversational'. A rule `
                    + 'starts a run with no conversation to ask in, so it may start only a \'headless\' flow: '
                    + 'declare the flow headless, or let the assistant start it.',
                );
            }
        }
    }
    // Every offending rule at once, so an author fixes them in one round trip.
    if (startsConversational.length > 0) throw new ValidationError(startsConversational);
    for (const flow of contract.flows) {
        if (flow.trigger.type === 'headless' && !started.has(flow.name)) {
            throw new ValidationError([
                `Flow '${flow.name}' is 'headless' but no event rule starts it. ` +
                'A headless flow must be the \'start\' target of at least one events.rules[].do[] flow effect ' +
                '(record trigger or system.event); otherwise it is unreachable.',
            ]);
        }
    }
}

/**
 * A `headless` flow calls no LLM. The binary that runs every rule-started flow holds no LLM
 * client (`task-worker-is-llm-free`), so an `llm` step in one fails on every run, and a `fallback`
 * on it would take the same branch on every run. Refused here, in the words of the rule, rather
 * than found by the first run that reaches the step.
 */
export function validateHeadlessFlowsCallNoLlm(contract: FlowShape): void {
    const llmCapabilities = new Set((contract.capabilities ?? []).filter((c) => c.type === 'llm').map((c) => c.name));
    const errors: string[] = [];
    for (const flow of contract.flows ?? []) {
        if (flow.trigger.type !== 'headless') continue;
        for (const step of flow.steps) {
            if (step.capability === undefined || !llmCapabilities.has(step.capability)) continue;
            errors.push(
                `Flow '${flow.name}' is headless, but step '${step.name}' calls the 'llm' capability `
                + `'${step.capability}'. A headless run has no LLM client, so the step would fail on every run: `
                + 'decide this step with a \'rule_engine\' capability, or make the flow conversational.',
            );
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * A `validation` step is judged by its `input:` map itself, so each property its schema requires has
 * to be a key of that map. The spelling this refuses, `data: "{{trigger.payload}}"`, published
 * clean and failed on every run of every flow that used it, because the schema then reads the map's
 * one key, `data`, and finds none of its own.
 */
export function validateValidationStepInputs(contract: FlowShape): void {
    const schemaRefs = new Map<string, string>();
    for (const cap of contract.capabilities ?? []) {
        // `on_failure: continue` answers success with the errors, so the flow may branch on them.
        if (cap.type === 'validation' && cap.config.schema_ref && cap.config.on_failure !== 'continue') {
            schemaRefs.set(cap.name, cap.config.schema_ref);
        }
    }
    const errors: string[] = [];
    for (const flow of contract.flows ?? []) {
        for (const step of flow.steps) {
            const schemaRef = step.capability === undefined ? undefined : schemaRefs.get(step.capability);
            if (schemaRef === undefined) continue;
            const schema = contract.schemas?.find((s) => s.name === schemaRef);
            const missing = (schema ? requiredFieldsOf(schema, contract.entities) : []).filter((name) => !Object.hasOwn(step.input, name));
            if (missing.length === 0) continue;
            errors.push(
                `Flow '${flow.name}', step '${step.name}': a 'validation' step is judged by its input map, and that `
                + `map names no '${missing.join('\', \'')}', which schema '${schemaRef}' requires, so the step would `
                + 'fail on every run. State each field as a key of `input:`.',
            );
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/** Each string a step input holds, however deep: a template resolves only in a string leaf. */
function stringLeaves(value: unknown): string[] {
    if (typeof value === 'string') return [value];
    if (value === null || typeof value !== 'object') return [];
    return Object.values(value).flatMap(stringLeaves);
}

/**
 * A step's `{{trigger.payload.<name>}}` must name a declared `trigger.inputs` entry. A start
 * seeds only a conversational flow's declared inputs, extras dropped, and a headless start seeds its
 * rule's payload as `state.*` with no payload at all, so any other read is the template's own text on
 * every run: a `validation` step refuses it, and a write stores it.
 */
export function validateTriggerPayloadReads(contract: FlowShape): void {
    const errors: string[] = [];
    for (const flow of contract.flows ?? []) {
        const declared = new Set((flow.trigger.inputs ?? []).map((input) => input.name));
        for (const step of flow.steps) {
            const reads = stringLeaves(step.input).flatMap((leaf) => [...leaf.matchAll(/\{\{\s*trigger\.payload(?:\.([^.}\s]+)[^}]*)?\s*\}\}/g)]);
            const undeclared = [...new Set(reads.map((read) => read[1] ?? '').filter((name) => !declared.has(name)))];
            if (undeclared.length === 0) continue;
            const named = undeclared.map((name) => `'trigger.payload${name && `.${name}`}'`).join(', ');
            errors.push(flow.trigger.type === 'headless'
                ? `Flow '${flow.name}', step '${step.name}' reads ${named}, but a headless run has no payload: its rule's `
                    + 'payload seeds its state, so the step would see the template\'s own text on every run. Read `{{state.<name>}}`.'
                : `Flow '${flow.name}', step '${step.name}' reads ${named}, which no \`trigger.inputs\` entry declares. Only `
                    + 'declared inputs reach a run, so the step would see the template\'s own text on every run: declare each '
                    + 'input, reading it by name.');
        }
    }
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * Declared = implemented.
 *
 * The reverse of {@link validateFlowStepCapabilities}: a capability exists to be used by a flow
 * step. A declared capability that no `flows[].steps[].capability` references is an orphan — a
 * declared-but-never-honored contract element. Fail the build so orphans can't accumulate.
 */
export function validateCapabilityUsage(contract: FlowShape): void {
    if (!contract.capabilities || contract.capabilities.length === 0) return;
    const used = new Set<string>();
    for (const flow of contract.flows ?? []) {
        for (const step of flow.steps) if (step.capability !== undefined) used.add(step.capability);
    }
    for (const cap of contract.capabilities) {
        if (!used.has(cap.name)) {
            throw new ValidationError([
                `Capability '${cap.name}' is declared but referenced by no flow step. ` +
                'Every declared capability must be used by at least one flows[].steps[].capability ' +
                '(declared = implemented); remove the orphan or wire it into a flow.',
            ]);
        }
    }
}

export function validateFlowDAGs(contract: FlowShape): void {
    if (!contract.flows) return;
    for (const flow of contract.flows) {
        const stepIds = new Set(flow.steps.map(s => s.name));

        // Validate unique step names
        if (stepIds.size < flow.steps.length) {
            const seen = new Set<string>();
            const dupes = flow.steps.filter(s => seen.has(s.name) || !seen.add(s.name)).map(s => s.name);
            throw new ValidationError([
                `Flow '${flow.name}': duplicate step names: ${[...new Set(dupes)].join(', ')}`,
            ]);
        }

        // Validate depends_on references exist
        for (const step of flow.steps) {
            if (step.depends_on) {
                for (const dep of step.depends_on) {
                    if (!stepIds.has(dep)) {
                        throw new ValidationError([
                            `Flow '${flow.name}', step '${step.name}': depends_on '${dep}' does not exist. ` +
                            `Available steps: ${[...stepIds].join(', ')}`,
                        ]);
                    }
                }
            }
        }

        // Kahn's algorithm for cycle detection
        const inDegree = new Map<string, number>();
        const adj = new Map<string, string[]>();
        for (const step of flow.steps) {
            inDegree.set(step.name, 0);
            adj.set(step.name, []);
        }
        for (const step of flow.steps) {
            if (step.depends_on) {
                for (const dep of step.depends_on) {
                    adj.get(dep)?.push(step.name);
                    inDegree.set(step.name, (inDegree.get(step.name) ?? 0) + 1);
                }
            }
        }

        const queue: string[] = [];
        for (const [id, deg] of inDegree) {
            if (deg === 0) queue.push(id);
        }

        let visited = 0;
        while (queue.length > 0) {
            const current = queue.shift();
            if (current === undefined) {
                break;
            }
            visited++;
            for (const neighbor of adj.get(current) ?? []) {
                const remaining = (inDegree.get(neighbor) ?? 1) - 1;
                inDegree.set(neighbor, remaining);
                if (remaining === 0) queue.push(neighbor);
            }
        }

        if (visited < stepIds.size) {
            const unvisited = [...stepIds].filter(id => (inDegree.get(id) ?? 0) > 0);
            throw new ValidationError([
                `Flow '${flow.name}': cyclic dependency detected involving steps: ${unvisited.join(', ')}`,
            ]);
        }
    }
}

// ============================================================================
// Unified event-condition-action rules cross-validation
// ============================================================================

/**
 * What the event-rule passes read — the rules, and every root a rule names: entities and their
 * fields, roles and whether each is `assumable`, flows, schedules and the hard-refusal categories —
 * and nothing more. A parsed document (`SystemContract`) is one as it stands; a stored contract
 * becomes one through `storedContractShapeOf`, so the contract a granular edit leaves the tenant
 * holding is judged by these same passes, in these same words.
 */
export interface EventRuleShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly fields: ReadonlyArray<{
            readonly name: string;
            readonly type: string;
            readonly options?: ReadonlyArray<string> | undefined;
            readonly transitions?: ReadonlyArray<unknown> | undefined;
            /** `compute.strategy` — a `read` field is computed when a record is read and never stored. */
            readonly compute?: { readonly strategy?: string | undefined } | undefined;
            /** A `personal` field is sealed under its subject's key, outside `data` (ADR-0153). */
            readonly personal?: boolean | undefined;
        }>;
    }>;
    readonly roles: ReadonlyArray<{ readonly name: string; readonly assumable?: boolean | undefined }>;
    readonly flows?: ReadonlyArray<{ readonly name: string }> | undefined;
    readonly schedules?: ReadonlyArray<{ readonly name: string }> | undefined;
    readonly treatment?: {
        readonly topic_scope?: {
            readonly hard_refusals?: { readonly categories: ReadonlyArray<{ readonly name: string }> } | undefined;
        } | undefined;
    } | undefined;
    readonly events?: { readonly rules?: ReadonlyArray<JudgedEventRule> | undefined } | undefined;
}

/**
 * A rule as either side holds it: the parsed document's (one object type for both approval
 * selectors, each optional) or the loaded contract's (`EventRule`, the selectors exclusive). The
 * passes read only what the two agree on.
 */
type JudgedEventRule = EventRule | NonNullable<NonNullable<SystemContract['events']>['rules']>[number];

/** One refusal of {@link eventRuleReferenceIssues}, at the document path it names. */
export interface EventRuleReferenceIssue {
    readonly path: ReadonlyArray<string | number>;
    readonly message: string;
}

/**
 * The rule-name uniqueness and the `flow` effect references of `events.rules`: a rule name is the
 * key of its row, `do[].start` must name a declared flow, and `as_role` a declared role with
 * `assumable: true`. (Pseudo-role rejection is enforced in the field schema; the plan-ceiling subset
 * is a persistence-seam belt.)
 *
 * Answered as issues rather than thrown: `SystemContractSchema`'s `superRefine` reports them during
 * the parse, BEFORE `validateContract` — so a document never reaches {@link validateEventDefinitions}
 * with an unresolved `start` — and {@link eventRuleViolations} reports them over a stored contract.
 */
export function eventRuleReferenceIssues(contract: EventRuleShape): EventRuleReferenceIssue[] {
    const rules = contract.events?.rules;
    if (!rules) return [];
    const issues: EventRuleReferenceIssue[] = [];
    const assumableRoles = new Set(contract.roles.filter((r) => r.assumable).map((r) => r.name));
    const declaredFlows = new Set((contract.flows ?? []).map((f) => f.name));
    const seen = new Map<string, number>();
    rules.forEach((rule, idx) => {
        const prior = seen.get(rule.name);
        if (prior !== undefined) {
            issues.push({
                path: ['events', 'rules', idx, 'name'],
                message: `Duplicate event rule name '${rule.name}' (also at events.rules[${prior}]). Rule names must be unique per tenant.`,
            });
        } else {
            seen.set(rule.name, idx);
        }
        rule.do.forEach((effect, effIdx) => {
            if (effect.type !== 'flow') return;
            if (!declaredFlows.has(effect.start)) {
                issues.push({
                    path: ['events', 'rules', idx, 'do', effIdx, 'start'],
                    // Rendered through the shared carrier so this reference reports in the SAME
                    // shape as the parse-time classes.
                    message: renderCrossRootReference({
                        referencingPath: `events.rules[${idx}].do[${effIdx}].start`,
                        targetName: effect.start,
                        targetRoot: 'flows',
                        available: declaredFlows,
                        context: `event rule '${rule.name}'`,
                    }),
                });
            }
            // NOT routed through the carrier, deliberately. `as_role` is a PREDICATE on a target
            // that usually exists — a declared role lacking `assumable: true` — not a failed
            // resolution. The carrier's "does not resolve in 'roles'" shape would tell an author
            // whose role IS declared that it is missing, and the fix it must convey (add
            // `assumable: true`) has no place in an "available" tail. Same doctrine as the
            // pseudo-role rejection in `contract-validator.ts#validateContractAuthorizationRoles`:
            // closed-set/attribute rejections stay direct messages.
            if (effect.as_role !== undefined && effect.as_role !== FLOW_EFFECT_PUBLIC_AS_ROLE && !assumableRoles.has(effect.as_role)) {
                issues.push({
                    path: ['events', 'rules', idx, 'do', effIdx, 'as_role'],
                    message: `Event rule '${rule.name}' flow effect as_role '${effect.as_role}' must be a declared role with 'assumable: true'.`,
                });
            }
        });
    });
    return issues;
}

/**
 * Every refusal the event-rule passes give `contract` — {@link eventRuleReferenceIssues} and
 * {@link validateEventDefinitions} — collected rather than thrown, so a stored contract is judged by
 * both passes at once. Within {@link validateEventDefinitions} the structural invariants stay
 * first-fail and its references are reported together, exactly as at a publish.
 */
export function eventRuleViolations(contract: EventRuleShape): string[] {
    const errors = eventRuleReferenceIssues(contract).map((issue) => issue.message);
    try {
        validateEventDefinitions(contract);
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        errors.push(...e.errors);
    }
    return errors;
}

export function validateEventDefinitions(contract: EventRuleShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): void {
    const rules = contract.events?.rules;
    if (!rules) return;
    const entityNames = new Set([...contract.entities.map(e => e.name), ...contributed.entities]);
    const flowNames = new Set((contract.flows ?? []).map(f => f.name));
    const scheduleNames = new Set((contract.schedules ?? []).map(s => s.name));
    // The baseline treatment's only: the topic gate's hard tier is built from it, and nothing at
    // runtime reads a profile's `hard_refusals`, so no refusal is ever announced under one.
    const hardRefusals = contract.treatment?.topic_scope?.hard_refusals;
    const hardRefusalCategories = new Set([...(hardRefusals?.categories ?? []).map(c => c.name), HARD_REFUSAL_FALLBACK_CATEGORY]);

    // Every cross-root reference this section carries, resolved
    // in ONE pass and reported together. Rules are authored in bulk, so failing on
    // the first typo turns one fix-up into a sequence of publish round trips. The
    // structural invariants below stay first-fail: they are about a rule being
    // well-formed at all, and a malformed rule cannot be usefully reference-checked.
    const unresolved = new CrossRootReferenceCollector();
    rules.forEach((rule, index) => {
        const at = `events.rules[${index}]`;
        const who = `event rule '${rule.name}'`;
        if (rule.on === 'record.created' || rule.on === 'record.updated'
            || rule.on === 'record.deleted' || rule.on === 'record.due' || rule.on === 'state.transitioned'
            || rule.on === 'approval.requested' || rule.on === 'approval.expired') {
            unresolved.require(`${at}.entity`, rule.entity, 'entities', entityNames, who);
        }
        if (rule.on === 'record.due' && rule.schedule != null) {
            unresolved.require(`${at}.schedule`, rule.schedule, 'schedules', scheduleNames, who);
        }
        if (rule.on === 'system.event') {
            // Scoped to flow.* events exactly as the structural checks below are, and
            // NOT to every system.event. On any other event a typed `flow:` is rejected
            // outright — it reads a payload key that event never carries — and resolving
            // the name first would MASK that: the author would fix the name and still be
            // rejected, having been told the wrong thing.
            const isFlowEvent = rule.event === FLOW_COMPLETED_EVENT || rule.event === FLOW_FAILED_EVENT;
            const flowLiterals = rule.condition
                ? comparisonPairs(rule.condition).filter(p => p.id === 'flow').map(p => p.literal)
                : [];
            // A rule carrying BOTH scope mechanisms is structurally invalid whatever
            // the names resolve to, so neither name is collected here: reporting an
            // unresolved literal first would send the author to CREATE a flow that the
            // mutual-exclusivity check then forces them to delete.
            const carriesBothScopes = rule.flow != null && flowLiterals.length > 0;
            if (isFlowEvent && !carriesBothScopes) {
                if (rule.flow != null) {
                    unresolved.require(`${at}.flow`, rule.flow, 'flows', flowNames, who);
                }
                // A `flow == '<literal>'` comparison scopes the rule exactly as the typed
                // selector does, so its literal is a reference too — a typo there fails
                // closed at runtime instead of erroring.
                for (const literal of flowLiterals) {
                    unresolved.require(`${at}.condition`, literal, 'flows', flowNames, who);
                }
            }
            // Resolved only on the event it belongs to, for the reason given for `flow:` above:
            // on any other event the selector is refused outright, and naming the schedule first
            // would send the author to fix a name on a rule that cannot keep the key at all.
            if (rule.event === SCHEDULE_FIRED_EVENT && rule.schedule != null) {
                unresolved.require(`${at}.schedule`, rule.schedule, 'schedules', scheduleNames, who);
            }
            // A `category == '<literal>'` names a hard-refusal category, so a typo there is a
            // rule that never fires: it resolves against the declared categories and the fallback.
            // Not collected where none are declared: the rule is refused outright then (below), and
            // naming the category first would send the author to fix a name the fix cannot keep.
            if (rule.event === TOPIC_GATE_HARD_REFUSED_EVENT && rule.condition && hardRefusals !== undefined) {
                for (const pair of comparisonPairs(rule.condition).filter((p) => p.id === 'category')) {
                    unresolved.require(`${at}.condition`, pair.literal, 'treatment.topic_scope.hard_refusals.categories', hardRefusalCategories, who);
                }
            }
        }
        // `do[].start` is NOT collected here: `eventRuleReferenceIssues` resolves it, which
        // `contract-schema.ts`'s `superRefine` runs during `SystemContractSchema.parse`, BEFORE
        // `validateContract`, so a collector call here never executes in the real publish path —
        // it would read as if the reference were reported here while the author kept seeing the
        // other message. That check renders through the same carrier.
    });

    // THE ORDERING RULE (stated in `reference-error.ts`): the reference walk above
    // is complete, the structural pass below is first-fail, and BOTH are raised in
    // one failure with the structural entries leading.
    //
    // Calling `unresolved.throwIfAny()` here instead inverted the precedence this
    // file documents for the dotted `event.<field>` condition ("reject it first",
    // because it fails closed at runtime): an author with both defects was told the
    // flow name does not resolve, fixed it, republished, and only then learned the
    // condition never matches — the extra round trip the collector exists to avoid.
    reportStructuralThenUnresolved(unresolved, () => validateEventRuleStructure(contract, rules));
}

/**
 * The STRUCTURAL half of {@link validateEventDefinitions}: the invariants about a
 * rule being well-formed at all, independent of whether the names it carries
 * resolve. Extracted so the ordering rule is legible at the one call site rather
 * than implied by the position of a `throw`.
 *
 * First-fail, and deliberately: these checks are sequenced against EACH OTHER (the
 * dotted-`event.` rejection must precede the flow-scope analysis, whose diagnosis
 * would otherwise be wrong for a rule that fails closed anyway).
 */
function validateEventRuleStructure(
    contract: EventRuleShape,
    rules: ReadonlyArray<JudgedEventRule>,
): void {
    const emitNames = new Set<string>();
    for (const rule of rules) {
        // `when` names the boolean field that IS the rule, under the rule a grant's `when` has.
        if ('when' in rule && rule.when !== undefined) {
            const entity = contract.entities.find(e => e.name === rule.entity);
            const why = entity && whyNotABooleanField(entity.fields.find(f => f.name === rule.when));
            if (why !== undefined) {
                throw new ValidationError([`Event rule '${rule.name}' (${rule.on}) says \`when: ${rule.when}\`, but '${rule.when}' ${why}.`]);
            }
        }

        // Validate the trigger's entity reference (record.* / state.transitioned).
        if (rule.on === 'state.transitioned') {
            const entity = contract.entities.find(e => e.name === rule.entity);
            const field = entity?.fields.find(f => f.name === rule.field);
            if (entity && !field) {
                throw new ValidationError([
                    `Event rule '${rule.name}' (state.transitioned): field '${rule.field}' does not exist on entity '${rule.entity}'.`,
                ]);
            }
            // A state the field's options do not declare can never be the stored value, so the
            // matcher compares against it forever and the rule silently never fires. Checking a
            // STATE NAME against `options` is about `enum` itself, the same concept as the
            // transition check in `contract-validator.ts`, so it stays here too.
            if (field?.type === 'enum' && field.options) { // field-type:concrete — enum transition-structural
                const options = field.options;
                for (const [end, state] of [['from', rule.from], ['to', rule.to]] as const) {
                    if (state !== '*' && !options.includes(state)) {
                        throw new ValidationError([
                            `Event rule '${rule.name}' (state.transitioned): ${end} '${state}' is not an option of ` +
                            `'${rule.entity}.${rule.field}' (${options.join(', ')}), nor the '*' wildcard, so the rule would never match.`,
                        ]);
                    }
                }
            }
        }

        // `record.due` fires at `field + offset`, so the field must be an instant the record STORES: a
        // `datetime` or a `date`. A read-strategy computed field is never stored, so the due row could
        // not be armed from the write that sets it; any other type has no instant to add a span to.
        if (rule.on === 'record.due' && rule.schedule == null) {
            const entity = contract.entities.find(e => e.name === rule.entity);
            const field = entity?.fields.find(f => f.name === rule.field);
            const at = `Event rule '${rule.name}' (record.due): '${rule.entity}.${rule.field}'`;
            if (entity && !field) {
                throw new ValidationError([`${at} does not exist, so the rule would never fire.`]);
            }
            if (field && field.type !== 'datetime' && field.type !== 'date') { // field-type:concrete — the due instant is a date or a datetime
                throw new ValidationError([`${at} is a '${field.type}', not a 'datetime' or a 'date', so it holds no instant to add the offset to.`]); // field-type:concrete — names the due field's two types
            }
            if (field?.compute?.strategy === 'read') {
                throw new ValidationError([`${at} is computed when a record is read and never stored, so no due time can be armed for it.`]);
            }
            // The due row holds the instant it computed in the clear (`due_at`), a copy that would outlive the subject's erasure.
            if (field?.personal === true) {
                throw new ValidationError([`${at} is \`personal\`, sealed under its subject's key: a due moment is stored in the clear and would outlive its erasure, so a rule cannot read it.`]);
            }
        }

        // `approval.requested` / `approval.expired` — the two rules about one pending approval.
        // A `field` selector (transition requests) must name a field that RUNS a state machine — a
        // request is only ever raised on one — and a narrowing `from`/`to` must name a declared
        // state, for the reason the `state.transitioned` check above gives. A `verb` selector
        // (write requests) needs no field. Either way its webhooks may include only that
        // selector's closed payload vocabulary: any other key would be absent from every delivery.
        if (rule.on === 'approval.requested' || rule.on === 'approval.expired') {
            const kind = rule.on;
            const entity = contract.entities.find(e => e.name === rule.entity);
            if (rule.field !== undefined) {
                const field = entity?.fields.find(f => f.name === rule.field);
                if (entity && (!field || (field.transitions?.length ?? 0) === 0)) {
                    throw new ValidationError([
                        `Event rule '${rule.name}' (${kind}): '${rule.entity}.${rule.field}' `
                        + (field ? 'declares no transitions' : 'does not exist')
                        + ', so no approval request is ever raised on it and the rule would never fire.',
                    ]);
                }
                if (field?.type === 'enum' && field.options) { // field-type:concrete — enum transition-structural
                    const options = field.options;
                    for (const [end, state] of [['from', rule.from], ['to', rule.to]] as const) {
                        if (state !== undefined && !options.includes(state)) {
                            throw new ValidationError([
                                `Event rule '${rule.name}' (${kind}): ${end} '${state}' is not an option of `
                                + `'${rule.entity}.${rule.field}' (${options.join(', ')}), so the rule would never match.`,
                            ]);
                        }
                    }
                }
            }
            const vocabulary = approvalRulePayloadKeys(kind, rule.verb !== undefined
                ? { kind: 'write', verb: rule.verb }
                : { kind: 'transition' });
            const allowed: ReadonlySet<string> = new Set(vocabulary);
            for (const effect of rule.do) {
                if (effect.type === 'message') {
                    throw new ValidationError([
                        `Event rule '${rule.name}' (${kind}): sends a message, but a ${kind} rule takes webhook effects only.`,
                    ]);
                }
                if (effect.type === 'flow') {
                    // Its `data` is the REQUEST, not the record, so `{{record.*}}` in a flow payload
                    // would not mean what it says. Notification is the webhook's job.
                    throw new ValidationError([
                        `Event rule '${rule.name}' (${kind}): starts flow '${effect.start}', but a `
                        + `${kind} rule takes webhook effects only.`,
                    ]);
                }
                const unknown = effect.payload.include.filter((key) => !allowed.has(key));
                if (unknown.length > 0) {
                    throw new ValidationError([
                        `Event rule '${rule.name}' (${kind}): webhook '${effect.emit}' includes `
                        + `${unknown.map((k) => `'${k}'`).join(', ')}, which `
                        + (rule.verb !== undefined ? `a ${rule.verb} approval request` : 'an approval request on a transition')
                        + ` does not carry. It may include: ${vocabulary.join(', ')}.`,
                    ]);
                }
            }
        }

        // A `{{record.<f>}}` reads the occurrence's `data`, which holds the entity's declared fields,
        // so any other name is absent from every run the rule starts. Approval rules took no
        // flow effect above, and a rule on an unresolved entity is the reference walk's to report.
        const templated = rule.on === 'system.event' ? undefined : contract.entities.find(e => e.name === rule.entity);
        if (templated) {
            const nameable = [RECORD_ID_TEMPLATE_FIELD, ...templated.fields.map(f => f.name)];
            for (const effect of rule.do) {
                if (effect.type !== 'flow') continue;
                for (const raw of Object.values(effect.payload)) {
                    const named = recordTemplateField(raw);
                    if (named !== undefined && !nameable.includes(named)) {
                        throw new ValidationError([
                            `Event rule '${rule.name}': the payload of flow '${effect.start}' names '${raw}', and `
                            + `'${templated.name}' declares no field '${named}', so every run would start without it. `
                            + `It may name: ${nameable.join(', ')}.`,
                        ]);
                    }
                }
            }
        }

        // Flow-selector lint. Flow completion is a `system.event` rule
        // (`event: flow.completed|flow.failed`). Unlike record.* rules (structurally
        // scoped by `entity`), it has no structural scope, so the old grammar's REQUIRED,
        // validated flow selector is recovered two ways, EXACTLY ONE of which scopes the rule:
        //   • the typed `flow:` field — the discoverable, round-trip primary, OR
        //   • a bare `flow == '<literal>'` comparison in the condition (e.g. to react to
        //     several flows via `||`, which the single-valued `flow:` field cannot express).
        // A rule with NEITHER reacts to EVERY flow's completion and is rejected; every flow
        // name (in `flow:` and across `==`/`!=`) must name a declared flow so a typo can't
        // silently never-match.
        if (rule.on === 'system.event') {
            const isFlowEvent = rule.event === FLOW_COMPLETED_EVENT || rule.event === FLOW_FAILED_EVENT;
            // The typed `flow:` selector reads the reserved `flow` payload key, which ONLY a
            // flow.* occurrence carries — so on any other event it can never match (e.g.
            // `flow:` on a `lifecycle.*` rule → silent never-match). Reject it at authoring
            // (the exact silent-never-match class the typed selector exists to close).
            if (rule.flow != null && !isFlowEvent) {
                throw new ValidationError([
                    `Event rule '${rule.name}': the typed 'flow:' selector is only valid on ` +
                    `flow.completed/flow.failed rules, not '${rule.event}'. A 'flow:' on any other ` +
                    'system.event reads a payload key that event never carries and would never match.',
                ]);
            }
            if (isFlowEvent) {
                // ANY dotted `event.<field>` fails closed at runtime (the evaluator resolves
                // `event.` as a related-entity lookup and drops the rule) — reject it first.
                if (rule.condition) {
                    const dotted = dottedEventIdentifiers(rule.condition);
                    if (dotted.length > 0) {
                        throw new ValidationError([
                            `Event rule '${rule.name}': condition uses '${dotted[0]}', which fails closed at runtime. ` +
                            'Conditions read BARE payload fields — e.g. "flow == \'<literal>\'". ' +
                            'The \'event.\' prefix is only for payload templates ({{event.flow}}), not conditions.',
                        ]);
                    }
                }
                const flowPairs = rule.condition
                    ? comparisonPairs(rule.condition).filter((p) => p.id === 'flow')
                    : [];
                // The two scope mechanisms are mutually exclusive: a typed `flow:` AND a
                // `flow ==`/`!=` condition can silently contradict (`flow: A` + "flow == 'B'"
                // never matches) or redundantly restate the scope. Require exactly one.
                if (rule.flow != null && flowPairs.length > 0) {
                    throw new ValidationError([
                        `Event rule '${rule.name}': scope the flow EITHER via the typed 'flow:' selector ` +
                        'OR a \'flow ==\' condition, not both — the two can silently contradict.',
                    ]);
                }
                // REQUIRE a scope: the typed `flow:` field OR ≥1 comparison on the bare `flow`
                // field (== or !=). Without either the rule matches EVERY flow's completion
                // tenant-wide (finding [1]); the condition arm also catches a mistyped selector
                // like `flow_name == 'X'`, which carries no `flow` comparison and fails closed
                // silently at runtime (finding [2]).
                if (rule.flow == null && flowPairs.length === 0) {
                    throw new ValidationError([
                        `Event rule '${rule.name}' (${rule.event}): must scope to a flow — set the typed ` +
                        '\'flow: <name>\' selector, or compare the bare \'flow\' field in the condition ' +
                        '(e.g. "flow == \'<name>\'"). A rule with neither reacts to EVERY flow\'s completion.',
                    ]);
                }
            }
        }

        // Schedule-selector lint. A schedule's slot is a `system.event` named `schedule.fired`,
        // scoped to ONE schedule by the typed `schedule:` selector — the only spelling: unlike
        // `flow:`, there is no condition alternative, so a condition may not read `schedule`.
        if (rule.on === 'system.event') {
            const isScheduleEvent = rule.event === SCHEDULE_FIRED_EVENT;
            if (rule.schedule != null && !isScheduleEvent) {
                throw new ValidationError([
                    `Event rule '${rule.name}': the typed 'schedule:' selector is only valid on ` +
                    `${SCHEDULE_FIRED_EVENT} rules, not '${rule.event}'.`,
                ]);
            }
            if (isScheduleEvent) {
                if (rule.schedule == null) {
                    throw new ValidationError([
                        `Event rule '${rule.name}' (${SCHEDULE_FIRED_EVENT}): must name its schedule with the typed ` +
                        '\'schedule: <name>\' selector. A rule without one would react to every schedule.',
                    ]);
                }
                // The rest of what a rule on this event may say — its condition's `event.` prefix,
                // a flow's `as_role`, a webhook's `include` — is the rule schema's
                // (`closedPayloadRuleIssues`), so the granular door refuses it as this publish does.
                if (rule.condition) {
                    if (readsBareIdentifier(rule.condition, 'schedule')) {
                        throw new ValidationError([
                            `Event rule '${rule.name}': scope by schedule with the 'schedule:' selector, not ` +
                            'with a condition on \'schedule\' — one rule has one spelling.',
                        ]);
                    }
                }
            }
        }

        // Nothing in a contract that declares no hard refusals produces this event, so a
        // rule on it would publish and never fire.
        if (rule.on === 'system.event' && rule.event === TOPIC_GATE_HARD_REFUSED_EVENT && contract.treatment?.topic_scope?.hard_refusals === undefined) {
            throw new ValidationError([
                `Event rule '${rule.name}': this contract declares no 'treatment.topic_scope.hard_refusals', so ` +
                `nothing produces ${TOPIC_GATE_HARD_REFUSED_EVENT} here and the rule would never fire.`,
            ]);
        }

        // Validate the rule's effects: unique webhook `emit`; a flow started at most once by a rule; each
        // `flow` effect's `start` must reference a declared flow (also belted in contract-schema).
        const starts = new Set<string>();
        for (const effect of rule.do) {
            if (effect.type === 'webhook') {
                if (emitNames.has(effect.emit)) {
                    throw new ValidationError([
                        `Duplicate event emit name '${effect.emit}'`,
                    ]);
                }
                emitNames.add(effect.emit);
            }
            // One occurrence starts a flow at most once per rule: its start is identified by the rule and the flow, so a
            // second one, whatever its payload, would be taken for the first delivered again and never run.
            if (effect.type === 'flow') {
                if (starts.has(effect.start)) {
                    throw new ValidationError([
                        `Event rule '${rule.name}' starts flow '${effect.start}' twice; a rule starts a flow once per occurrence, so declare the second start in a rule of its own.`,
                    ]);
                }
                starts.add(effect.start);
            }
        }
    }
}

