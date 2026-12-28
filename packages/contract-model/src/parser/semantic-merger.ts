import type { LocaleBlock, LocalizedContent } from '../domain/types/localized-content.js';
import { CANONICAL_LOCALE, type Locale } from './locale.js';
import type { ContractSemantic } from './semantic-schemas.js';
import { channelTemplateKey } from './structural-resource-index.js';


// spec-039 T047 — merges per-locale semantic parses into per-row LocalizedContent.
//
// Inputs:
//   - `structuralIndex`: structural resources keyed by category → name so we can
//     detect orphan references (semantic mentions a resource the structural file
//     does not declare).
//   - `semanticByLocale`: map of locale → parsed ContractSemantic (from
//     `<name>.i18n.<locale>.yaml`). May include canonical and any non-canonical.
//
// Outputs:
//   - `merged`: a multi-level map (category → resource name → LocalizedContent),
//     ready to be written into the i18n JSONB column for that resource's row.
//     For nested resources (entity fields, flow steps), nested maps are returned.
//   - `refusals`: one sentence for every key a sidecar of ANY locale names that the
//     contract does not declare, and for every canonical-locale template body. What
//     a contract carries and the engine would not use is refused, never ignored:
//     the publish and the offline validator both refuse on a non-empty list,
//     so nothing the merger skipped is ever stored. This is the one traversal both read.
//   - `warnings`: advisory observations only (canonical coverage, linter findings).
//
// An invalid sidecar of any locale is refused upstream, in import-service (FR-008).

export interface StructuralResourceIndex {
    readonly entities: ReadonlySet<string>;
    readonly entityFields: ReadonlyMap<string, ReadonlySet<string>>;
    /** `<entity>.<field>` → the names (`<from>-><to>`) of the transitions that field declares: a label keyed by another is an orphan. */
    readonly fieldTransitions: ReadonlyMap<string, ReadonlySet<string>>;
    /** entity → declared `checks[]` names (spec 20260724-180120). */
    readonly entityChecks: ReadonlyMap<string, ReadonlySet<string>>;
    /** `<entity>.<verb>` → the names of the actions that govern the verb (`actionGoverns`): its description is theirs, and a sidecar states none beside it. */
    readonly verbGovernors: ReadonlyMap<string, ReadonlySet<string>>;
    readonly roles: ReadonlySet<string>;
    /**
     * The roles the platform produced (the owner role): a contract may grant them and an export names them, but their labels are
     * the platform's own rows (`PRODUCER_RULES.platform`), so a sidecar that states one is refused, whoever wrote it.
     */
    readonly platformRoles: ReadonlySet<string>;
    readonly actions: ReadonlySet<string>;
    readonly capabilities: ReadonlySet<string>;
    readonly flows: ReadonlySet<string>;
    readonly flowSteps: ReadonlyMap<string, ReadonlySet<string>>;
    readonly flowOnCompletion: ReadonlyMap<string, ReadonlySet<string>>;
    /** flow → its `respond_to_user` steps: the only steps an `on_error` reply can answer for. */
    readonly flowOnErrorReplies: ReadonlyMap<string, ReadonlySet<string>>;
    readonly schemas: ReadonlySet<string>;
    readonly constraints: ReadonlySet<string>;
    readonly events: ReadonlySet<string>;
    readonly mcpServers: ReadonlySet<string>;
    /** channel → `<template id>.<version>` of every template version it declares: what a localized body can answer for. */
    readonly channelTemplates: ReadonlyMap<string, ReadonlySet<string>>;
    readonly mcpAllowedTools: ReadonlyMap<string, ReadonlySet<string>>;
    /** `<namespace>/<tool>` → the tool's declared argument names. */
    readonly mcpToolInputs: ReadonlyMap<string, ReadonlySet<string>>;
    readonly mcpToolOutputs: ReadonlyMap<string, ReadonlySet<string>>;
    readonly llmServices: ReadonlySet<string>;
    readonly schedules: ReadonlySet<string>;
    /** The keys `topic_refusals` may carry: `_hard_fallback` and each hard-refusal category when the contract declares the hard tier, none otherwise. */
    readonly topicRefusals: ReadonlySet<string>;
    /** The names of the identity upstreams the contract declares: what `identity.upstreams.<name>.label` can answer for. */
    readonly identityUpstreams: ReadonlySet<string>;
}

export interface MergedFieldI18n {
    readonly i18n: LocalizedContent;
    readonly transitions: ReadonlyMap<string, LocalizedContent>;
}

export interface MergedFlowI18n {
    readonly i18n: LocalizedContent;
    readonly steps: ReadonlyMap<string, LocalizedContent>;
    readonly onCompletion: ReadonlyMap<string, LocalizedContent>;
    /** step → its `on_error` reply. */
    readonly onError: ReadonlyMap<string, LocalizedContent>;
}

export interface MergedMcpServerI18n {
    readonly i18n: LocalizedContent;
    readonly allowedTools: ReadonlyMap<string, LocalizedContent>;
    /** tool → argument → its description. */
    readonly toolInputs: ReadonlyMap<string, ReadonlyMap<string, LocalizedContent>>;
    readonly toolOutputs: ReadonlyMap<string, ReadonlyMap<string, LocalizedContent>>;
}

export interface SemanticMergeResult {
    readonly tenantI18n: LocalizedContent;
    readonly entities: ReadonlyMap<string, LocalizedContent>;
    readonly entityFields: ReadonlyMap<string, ReadonlyMap<string, MergedFieldI18n>>;
    /** entity → check name → its semantics (a `confirm` guard's `description` is its prompt). */
    readonly entityChecks: ReadonlyMap<string, ReadonlyMap<string, LocalizedContent>>;
    /** entity → verb → what the verb is for (`entities.<name>.operations.<verb>.description`). */
    readonly entityOperations: ReadonlyMap<string, ReadonlyMap<string, LocalizedContent>>;
    readonly roles: ReadonlyMap<string, LocalizedContent>;
    readonly actions: ReadonlyMap<string, LocalizedContent>;
    readonly capabilities: ReadonlyMap<string, LocalizedContent>;
    readonly flows: ReadonlyMap<string, MergedFlowI18n>;
    readonly schemas: ReadonlyMap<string, LocalizedContent>;
    readonly constraints: ReadonlyMap<string, LocalizedContent>;
    readonly events: ReadonlyMap<string, LocalizedContent>;
    readonly mcpServers: ReadonlyMap<string, MergedMcpServerI18n>;
    /** channel → `<template id>.<version>` → that body in each non-canonical locale (`controlMessage`). */
    readonly channelTemplates: ReadonlyMap<string, ReadonlyMap<string, LocalizedContent>>;
    readonly llmServices: ReadonlyMap<string, LocalizedContent>;
    readonly schedules: ReadonlyMap<string, LocalizedContent>;
    /** Each identity upstream's sign-in button label, by locale. */
    readonly identityUpstreams: ReadonlyMap<string, LocalizedContent>;
    // ADR-0107 — hard-refusal semantic content keyed by YAML category key
    // (slug or `_hard_fallback`). Required-presence is enforced by FR-004 in
    // import-service; the merger carries whatever is authored.
    readonly topicRefusals: ReadonlyMap<string, LocalizedContent>;
    /** What the sidecars name that the contract does not declare, one sentence each: a non-empty list refuses the publish. */
    readonly refusals: ReadonlyArray<string>;
    readonly warnings: ReadonlyArray<SemanticMergeWarning>;
}

// spec-039 / ADR-0096 §D8: extended with contract-linter codes. Linter
// warnings are non-blocking observations surfaced alongside merge warnings
// in the same channel so consumers don't need a parallel pipeline.
export type SemanticMergeWarningCode =
    | 'canonical_missing'
    | 'description_has_technical_expression'
    | 'alias_duplicates_label'
    | 'alias_names_another_entity'
    | 'locale_coverage_low';

export interface SemanticMergeWarning {
    readonly code: SemanticMergeWarningCode;
    readonly locale: Locale;
    readonly category: string;
    readonly resource: string;
    readonly message: string;
}

type MutableMap<K, V> = Map<K, V>;

/**
 * Build a `LocalizedContent` map by inserting one locale's block.
 * If the block is empty (`{}`), still records the locale so downstream
 * code knows the locale was authored even if all fields are missing.
 */
function withLocale(into: MutableMap<Locale, LocaleBlock>, locale: Locale, block: LocaleBlock | undefined): void {
    if (!block) return;
    into.set(locale, block);
}

function emptyContent(): LocalizedContent {
    return Object.freeze({} as LocalizedContent);
}

function freeze(map: MutableMap<Locale, LocaleBlock>): LocalizedContent {
    return Object.freeze(Object.fromEntries(map) as Record<Locale, LocaleBlock>);
}

export function mergeSemantics(
    structural: StructuralResourceIndex,
    semanticByLocale: ReadonlyMap<Locale, ContractSemantic>,
): SemanticMergeResult {
    const warnings: SemanticMergeWarning[] = [];

    const tenantAcc: MutableMap<Locale, LocaleBlock> = new Map();
    const entities: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const entityFields: MutableMap<string, MutableMap<string, { i18n: MutableMap<Locale, LocaleBlock>; transitions: MutableMap<string, MutableMap<Locale, LocaleBlock>> }>> = new Map();
    const entityChecks: MutableMap<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>> = new Map();
    const entityOperations: MutableMap<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>> = new Map();
    const roles: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const actions: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const capabilities: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const flows: MutableMap<string, {
        i18n: MutableMap<Locale, LocaleBlock>;
        steps: MutableMap<string, MutableMap<Locale, LocaleBlock>>;
        onCompletion: MutableMap<string, MutableMap<Locale, LocaleBlock>>;
        onError: MutableMap<string, MutableMap<Locale, LocaleBlock>>;
    }> = new Map();
    const channelTemplates: MutableMap<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>> = new Map();
    const schemas: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const constraints: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const events: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const mcpServers: MutableMap<string, {
        i18n: MutableMap<Locale, LocaleBlock>;
        allowedTools: MutableMap<string, MutableMap<Locale, LocaleBlock>>;
        toolInputs: MutableMap<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>>;
        toolOutputs: MutableMap<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>>;
    }> = new Map();
    const llmServices: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const schedules: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const identityUpstreams: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();
    const topicRefusals: MutableMap<string, MutableMap<Locale, LocaleBlock>> = new Map();

    // `NoInfer` on the factory, so `V` comes from the MAP. Without it TypeScript takes
    // `() => new Map()` as an inference site too, infers `Map<any, any>`, and every accumulator
    // this returns is `any` from there down — which is what `no-unsafe-*` was reporting
    // seventeen times in this file. The maps' own declarations were precise all along.
    function ensure<K, V>(map: MutableMap<K, V>, key: K, factory: () => NoInfer<V>): V {
        let v = map.get(key);
        if (!v) {
            v = factory();
            map.set(key, v);
        }
        return v;
    }

    const refusals: string[] = [];
    /** `declared`: the names the contract does declare where `resource` stands, so a near miss is named. */
    function emitOrphan(locale: Locale, category: string, resource: string, declared: Iterable<string> = []): void {
        const near = closestName(resource, declared);
        refusals.push(`Semantic file [${locale}] names ${category} '${resource}', which the contract does not declare${near === undefined ? '.' : `; did you mean '${near}'?`}`);
    }

    for (const [locale, sem] of semanticByLocale) {
        // tenant metadata
        if (sem.metadata) {
            withLocale(tenantAcc, locale, sem.metadata);
        }

        // entities + their fields
        if (sem.entities) {
            for (const [entityName, entityBlock] of Object.entries(sem.entities)) {
                if (!structural.entities.has(entityName)) {
                    emitOrphan(locale, 'entity', entityName, structural.entities);
                    continue;
                }
                const acc = ensure(entities, entityName, () => new Map());
                withLocale(acc, locale, {
                    label: entityBlock.label,
                    description: entityBlock.description,
                    aliases: entityBlock.aliases,
                });

                if (entityBlock.fields) {
                    const fieldSet = structural.entityFields.get(entityName);
                    for (const [fieldName, fieldBlock] of Object.entries(entityBlock.fields)) {
                        if (!fieldSet?.has(fieldName)) {
                            emitOrphan(locale, `entities/${entityName}/fields`, fieldName, fieldSet ?? []);
                            continue;
                        }
                        const fieldAcc = ensure(
                            ensure(entityFields, entityName, () => new Map()),
                            fieldName,
                            () => ({ i18n: new Map(), transitions: new Map() }),
                        );
                        withLocale(fieldAcc.i18n, locale, {
                            label: fieldBlock.label,
                            description: fieldBlock.description,
                            values: fieldBlock.values,
                            states: fieldBlock.states,
                        });

                        if (fieldBlock.transitions) {
                            const declaredTransitions = structural.fieldTransitions.get(`${entityName}.${fieldName}`);
                            for (const [transitionKey, transitionBlock] of Object.entries(fieldBlock.transitions)) {
                                if (!declaredTransitions?.has(transitionKey)) {
                                    emitOrphan(locale, `entities/${entityName}/fields/${fieldName}/transitions`, transitionKey, declaredTransitions ?? []);
                                    continue;
                                }
                                const tAcc = ensure(fieldAcc.transitions, transitionKey, () => new Map());
                                withLocale(tAcc, locale, {
                                    label: transitionBlock.label,
                                    description: transitionBlock.description,
                                });
                            }
                        }
                    }
                }

                // Write guards. Orphan-checked like every other sub-element, so
                // semantics for a check the contract does not declare surfaces as a
                // warning instead of persisting a prompt nothing can ever show.
                if (entityBlock.checks) {
                    const checkSet = structural.entityChecks.get(entityName);
                    for (const [checkName, checkBlock] of Object.entries(entityBlock.checks)) {
                        if (!checkSet?.has(checkName)) {
                            emitOrphan(locale, `entities/${entityName}/checks`, checkName, checkSet ?? []);
                            continue;
                        }
                        const perEntity = ensure<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>>(
                            entityChecks, entityName, () => new Map());
                        const cAcc = ensure<string, MutableMap<Locale, LocaleBlock>>(
                            perEntity, checkName, () => new Map());
                        withLocale(cAcc, locale, { label: checkBlock.label, description: checkBlock.description });
                    }
                }

                // What a generic record verb is for. One owner per tool description: a verb an action governs has
                // the action's own, so a text beside it is refused, naming the action that owns it.
                for (const [verb, operation] of Object.entries(entityBlock.operations ?? {})) {
                    if (operation === undefined) continue;
                    const governors = structural.verbGovernors.get(`${entityName}.${verb}`);
                    if (governors !== undefined && governors.size > 0) {
                        refusals.push(`Semantic file [${locale}] states entities.${entityName}.operations.${verb}.description, but ${[...governors].map((name) => `action '${name}'`).join(', ')} governs that verb and its description is the action's: say it there and remove this one.`);
                        continue;
                    }
                    const perEntity = ensure<string, MutableMap<string, MutableMap<Locale, LocaleBlock>>>(
                        entityOperations, entityName, () => new Map());
                    const oAcc = ensure<string, MutableMap<Locale, LocaleBlock>>(perEntity, verb, () => new Map());
                    withLocale(oAcc, locale, { description: operation.description });
                }
            }
        }

        // simple top-level resources
        function mergeSimple(
            sectionName: string,
            section: Record<string, { label?: string; description?: string }> | undefined,
            structuralSet: ReadonlySet<string>,
            target: MutableMap<string, MutableMap<Locale, LocaleBlock>>,
        ): void {
            if (!section) return;
            for (const [name, block] of Object.entries(section)) {
                if (sectionName === 'role' && structural.platformRoles.has(name)) {
                    refusals.push(`Semantic file [${locale}] states labels for role '${name}', which the platform produces: its labels are the platform's and no sidecar states them; remove it.`);
                    continue;
                }
                if (!structuralSet.has(name)) {
                    emitOrphan(locale, sectionName, name, structuralSet);
                    continue;
                }
                const acc = ensure(target, name, () => new Map());
                withLocale(acc, locale, { label: block.label, description: block.description });
            }
        }

        mergeSimple('role', sem.roles, structural.roles, roles);
        mergeSimple('action', sem.actions, structural.actions, actions);
        mergeSimple('capability', sem.capabilities, structural.capabilities, capabilities);
        mergeSimple('schema', sem.schemas, structural.schemas, schemas);
        mergeSimple('constraint', sem.constraints, structural.constraints, constraints);
        mergeSimple('event', sem.events, structural.events, events);
        mergeSimple('llm_service', sem.llm_services, structural.llmServices, llmServices);
        mergeSimple('schedule', sem.schedules, structural.schedules, schedules);
        mergeSimple('identity/upstreams', sem.identity?.upstreams, structural.identityUpstreams, identityUpstreams);

        // flows (with nested steps, on_completion and on_error)
        if (sem.flows) {
            for (const [flowName, flowBlock] of Object.entries(sem.flows)) {
                if (!structural.flows.has(flowName)) {
                    emitOrphan(locale, 'flow', flowName, structural.flows);
                    continue;
                }
                const acc = ensure(flows, flowName, () => ({ i18n: new Map(), steps: new Map(), onCompletion: new Map(), onError: new Map() }));
                withLocale(acc.i18n, locale, { label: flowBlock.label, description: flowBlock.description });

                if (flowBlock.steps) {
                    const stepSet = structural.flowSteps.get(flowName);
                    for (const [stepName, stepBlock] of Object.entries(flowBlock.steps)) {
                        if (!stepSet?.has(stepName)) {
                            emitOrphan(locale, `flows/${flowName}/steps`, stepName, stepSet ?? []);
                            continue;
                        }
                        const stepAcc = ensure(acc.steps, stepName, () => new Map());
                        withLocale(stepAcc, locale, { label: stepBlock.label, description: stepBlock.description });
                    }
                }
                if (flowBlock.on_completion) {
                    const ocSet = structural.flowOnCompletion.get(flowName);
                    for (const [stepName, ocBlock] of Object.entries(flowBlock.on_completion)) {
                        if (!ocSet?.has(stepName)) {
                            emitOrphan(locale, `flows/${flowName}/on_completion`, stepName, ocSet ?? []);
                            continue;
                        }
                        const ocAcc = ensure(acc.onCompletion, stepName, () => new Map());
                        // The completion's reply rides in the same block as its label.
                        withLocale(ocAcc, locale, {
                            label: ocBlock.label,
                            description: ocBlock.description,
                            controlMessage: ocBlock.control_message,
                        });
                    }
                }
                if (flowBlock.on_error) {
                    // A reply only a `respond_to_user` step can ever send. One on any other
                    // step — or on no step — is an orphan nothing would show.
                    const replySet = structural.flowOnErrorReplies.get(flowName);
                    for (const [stepName, errorBlock] of Object.entries(flowBlock.on_error)) {
                        if (!replySet?.has(stepName)) {
                            emitOrphan(locale, `flows/${flowName}/on_error (a respond_to_user step)`, stepName, replySet ?? []);
                            continue;
                        }
                        const errorAcc = ensure(acc.onError, stepName, () => new Map());
                        withLocale(errorAcc, locale, { controlMessage: errorBlock.control_message });
                    }
                }
            }
        }

        // A channel template's body in this locale. The canonical locale's body is the template's own `body` in the
        // structural contract, so a canonical sidecar that states it too holds a second truth the engine never reads: refused.
        if (sem.channels) {
            for (const [channelName, channelBlock] of Object.entries(sem.channels)) {
                for (const [templateId, versions] of Object.entries(channelBlock.templates ?? {})) {
                    for (const [version, block] of Object.entries(versions)) {
                        const key = channelTemplateKey(templateId, Number(version));
                        const path = `channels/${channelName}/templates`;
                        if (locale === CANONICAL_LOCALE) {
                            refusals.push(`Semantic file [${locale}] carries a body for ${path} '${key}': the canonical locale's body is the template's own \`body\` in the contract, so a second one is never read; remove it.`);
                            continue;
                        }
                        const declaredKeys = structural.channelTemplates.get(channelName) ?? [];
                        if (!(structural.channelTemplates.get(channelName)?.has(key) ?? false)) {
                            emitOrphan(locale, path, key, declaredKeys);
                            continue;
                        }
                        const acc = ensure(ensure(channelTemplates, channelName, () => new Map()), key, () => new Map());
                        withLocale(acc, locale, { controlMessage: block.body });
                    }
                }
            }
        }

        // ADR-0107 — topic_refusals (carry control_message into the LocaleBlock). A key is `_hard_fallback` or a
        // declared hard-refusal category, and any other is read by nothing; the structural→semantic
        // required-presence is enforced by FR-004.
        if (sem.topic_refusals) {
            for (const [key, block] of Object.entries(sem.topic_refusals)) {
                if (!structural.topicRefusals.has(key)) {
                    emitOrphan(locale, 'topic_refusals', key, structural.topicRefusals);
                    continue;
                }
                const acc = ensure(topicRefusals, key, () => new Map());
                withLocale(acc, locale, {
                    label: block.label,
                    description: block.description,
                    controlMessage: block.control_message,
                });
            }
        }

        // mcp servers (with nested allowed_tools)
        if (sem.mcp_servers) {
            for (const [serverName, serverBlock] of Object.entries(sem.mcp_servers)) {
                if (!structural.mcpServers.has(serverName)) {
                    emitOrphan(locale, 'mcp_server', serverName, structural.mcpServers);
                    continue;
                }
                const acc = ensure(mcpServers, serverName, () => ({ i18n: new Map(), allowedTools: new Map(), toolInputs: new Map(), toolOutputs: new Map() }));
                withLocale(acc.i18n, locale, { label: serverBlock.label, description: serverBlock.description });

                if (serverBlock.allowed_tools) {
                    const toolSet = structural.mcpAllowedTools.get(serverName);
                    for (const [toolName, toolBlock] of Object.entries(serverBlock.allowed_tools)) {
                        if (!toolSet?.has(toolName)) {
                            emitOrphan(locale, `mcp_servers/${serverName}/allowed_tools`, toolName, toolSet ?? []);
                            continue;
                        }
                        const tAcc = ensure(acc.allowedTools, toolName, () => new Map());
                        withLocale(tAcc, locale, { description: toolBlock.description });
                        const inputSet = structural.mcpToolInputs.get(`${serverName}/${toolName}`);
                        for (const [inputName, inputBlock] of Object.entries(toolBlock.inputs ?? {})) {
                            if (!inputSet?.has(inputName)) {
                                emitOrphan(locale, `mcp_servers/${serverName}/allowed_tools/${toolName}/inputs`, inputName, inputSet ?? []);
                                continue;
                            }
                            const inputs = ensure(acc.toolInputs, toolName, () => new Map());
                            withLocale(ensure(inputs, inputName, () => new Map()), locale, { description: inputBlock.description });
                        }
                        const outputSet = structural.mcpToolOutputs.get(`${serverName}/${toolName}`);
                        for (const [outputName, outputBlock] of Object.entries(toolBlock.outputs ?? {})) {
                            if (!outputSet?.has(outputName)) {
                                emitOrphan(locale, `mcp_servers/${serverName}/allowed_tools/${toolName}/outputs`, outputName, outputSet ?? []);
                                continue;
                            }
                            const outputs = ensure(acc.toolOutputs, toolName, () => new Map());
                            withLocale(ensure(outputs, outputName, () => new Map()), locale, { description: outputBlock.description });
                        }
                    }
                }
            }
        }
    }

    // Canonical-missing warnings: every structural resource SHOULD have an `en`
    // entry per FR-030. Only emit if canonical locale was provided at all (the
    // importer raises a separate warning for "no canonical file present").
    const canonicalProvided = semanticByLocale.has(CANONICAL_LOCALE as Locale);
    if (canonicalProvided) {
        function checkCanonical(category: string, names: ReadonlySet<string>, target: ReadonlyMap<string, MutableMap<Locale, LocaleBlock> | { i18n: MutableMap<Locale, LocaleBlock> }>): void {
            for (const name of names) {
                const entry = target.get(name);
                const i18nMap = entry instanceof Map ? entry : entry?.i18n;
                if (!i18nMap?.has(CANONICAL_LOCALE as Locale)) {
                    const w: SemanticMergeWarning = {
                        code: 'canonical_missing',
                        locale: CANONICAL_LOCALE as Locale,
                        category,
                        resource: name,
                        message: `Canonical-locale (en) entry missing for ${category} '${name}'.`,
                    };
                    warnings.push(w);
                }
            }
        }

        checkCanonical('entity', structural.entities, entities);
        checkCanonical('role', structural.roles, roles);
        checkCanonical('action', structural.actions, actions);
        checkCanonical('flow', structural.flows, flows);
    }

    function freezeMap(map: MutableMap<string, MutableMap<Locale, LocaleBlock>>): ReadonlyMap<string, LocalizedContent> {
        const out = new Map<string, LocalizedContent>();
        for (const [k, v] of map) {
            out.set(k, freeze(v));
        }
        return out;
    }

    const frozenEntityFields = new Map<string, ReadonlyMap<string, MergedFieldI18n>>();
    for (const [entityName, fieldMap] of entityFields) {
        const inner = new Map<string, MergedFieldI18n>();
        for (const [fieldName, agg] of fieldMap) {
            const tx = new Map<string, LocalizedContent>();
            for (const [tk, tv] of agg.transitions) {
                tx.set(tk, freeze(tv));
            }
            inner.set(fieldName, { i18n: freeze(agg.i18n), transitions: tx });
        }
        frozenEntityFields.set(entityName, inner);
    }

    const frozenEntityChecks = new Map<string, ReadonlyMap<string, LocalizedContent>>();
    for (const [entityName, checkMap] of entityChecks) {
        const inner = new Map<string, LocalizedContent>();
        for (const [checkName, agg] of checkMap) inner.set(checkName, freeze(agg));
        frozenEntityChecks.set(entityName, inner);
    }

    const frozenEntityOperations = new Map<string, ReadonlyMap<string, LocalizedContent>>();
    for (const [entityName, byVerb] of entityOperations) {
        frozenEntityOperations.set(entityName, new Map([...byVerb].map(([verb, agg]) => [verb, freeze(agg)] as const)));
    }

    const frozenFlows = new Map<string, MergedFlowI18n>();
    for (const [flowName, agg] of flows) {
        const steps = new Map<string, LocalizedContent>();
        for (const [k, v] of agg.steps) steps.set(k, freeze(v));
        const oc = new Map<string, LocalizedContent>();
        for (const [k, v] of agg.onCompletion) oc.set(k, freeze(v));
        const onError = new Map<string, LocalizedContent>();
        for (const [k, v] of agg.onError) onError.set(k, freeze(v));
        frozenFlows.set(flowName, { i18n: freeze(agg.i18n), steps, onCompletion: oc, onError });
    }

    const frozenMcp = new Map<string, MergedMcpServerI18n>();
    for (const [serverName, agg] of mcpServers) {
        const tools = new Map<string, LocalizedContent>();
        for (const [k, v] of agg.allowedTools) tools.set(k, freeze(v));
        const toolInputs = new Map<string, ReadonlyMap<string, LocalizedContent>>();
        for (const [tool, inputs] of agg.toolInputs) {
            toolInputs.set(tool, new Map([...inputs].map(([name, content]) => [name, freeze(content)] as const)));
        }
        const toolOutputs = new Map<string, ReadonlyMap<string, LocalizedContent>>();
        for (const [tool, outputs] of agg.toolOutputs) {
            toolOutputs.set(tool, new Map([...outputs].map(([name, content]) => [name, freeze(content)] as const)));
        }
        frozenMcp.set(serverName, { i18n: freeze(agg.i18n), allowedTools: tools, toolInputs, toolOutputs });
    }

    const frozenChannelTemplates = new Map<string, ReadonlyMap<string, LocalizedContent>>();
    for (const [channelName, byKey] of channelTemplates) {
        frozenChannelTemplates.set(channelName, new Map([...byKey].map(([key, content]) => [key, freeze(content)] as const)));
    }

    return {
        tenantI18n: tenantAcc.size > 0 ? freeze(tenantAcc) : emptyContent(),
        entities: freezeMap(entities),
        entityFields: frozenEntityFields,
        entityChecks: frozenEntityChecks,
        entityOperations: frozenEntityOperations,
        roles: freezeMap(roles),
        actions: freezeMap(actions),
        capabilities: freezeMap(capabilities),
        flows: frozenFlows,
        schemas: freezeMap(schemas),
        constraints: freezeMap(constraints),
        events: freezeMap(events),
        mcpServers: frozenMcp,
        channelTemplates: frozenChannelTemplates,
        llmServices: freezeMap(llmServices),
        schedules: freezeMap(schedules),
        identityUpstreams: freezeMap(identityUpstreams),
        topicRefusals: freezeMap(topicRefusals),
        refusals,
        warnings,
    };
}

/** The declared name within two edits of the one written, the nearest, or none. */
function closestName(written: string, declared: Iterable<string>): string | undefined {
    let best: string | undefined;
    let bestDistance = 3;
    for (const name of declared) {
        const distance = editDistance(written, name);
        if (distance < bestDistance) {
            best = name;
            bestDistance = distance;
        }
    }
    return best;
}

function editDistance(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            row.push(Math.min(
                (previous[j] ?? 0) + 1,
                (row[j - 1] ?? 0) + 1,
                (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
            ));
        }
        previous = row;
    }
    return previous[b.length] ?? 0;
}
