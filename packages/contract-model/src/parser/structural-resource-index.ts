import { DOT_DELIMITER } from '../domain/types/sub-name-segment.js';
import { actionGoverns } from '../domain/action-governs.js';
import { ENTITY_ACTIONS } from '../schemas/intent.js';
import { actionNamesOf } from './transition-actions.js';
import { TRANSITION_ARROW } from './transition-ref-schema.js';
import type { StructuralResourceIndex } from './semantic-merger.js';

/** The key a channel template version is stored and localized under: `<id>.<version>`. */
export function channelTemplateKey(templateId: string, templateVersion: number): string {
    return `${templateId}${DOT_DELIMITER}${String(templateVersion)}`;
}

// spec-039 — Builds a StructuralResourceIndex from a parsed SystemContract.
// The merger uses this to detect orphan references in semantic files.
//
// ADR-0102 §6b — owner roles are stripped from `contract.roles` by the ceiling
// pass (they cannot be redefined by the tenant). They remain real roles a contract
// may grant, and `platformRoleNames` names them here, but their LABELS are the platform's
// rows (`PRODUCER_RULES.platform`): no sidecar of the tenant states them and the tenant
// plane may not write them, so they are kept apart from `roles` and a sidecar that
// states one is refused by the merger with its reason.

/**
 * What the labels name, of a contract: the declarations a label can be attached to, and the roots whose own texts it
 * carries — and nothing else. A parsed document is one, and so is the composed contract of the version in force, which a
 * publication of sidecars alone reads; the two differ in everything else they hold, so neither is demanded whole.
 */
type Named = { readonly name: string };
export interface StructuralContract {
    readonly channels?: ReadonlyArray<Named & { readonly templates?: ReadonlyArray<{ readonly id: string; readonly version: number; readonly variables?: ReadonlyArray<Named> }> }>;
    readonly entities?: ReadonlyArray<Named & { readonly fields?: ReadonlyArray<Named & { readonly transitions?: ReadonlyArray<{ readonly from: string; readonly to: string; readonly as?: string | undefined; readonly writes?: ReadonlyArray<string> | undefined }> }>; readonly checks?: ReadonlyArray<Named> }>;
    readonly roles?: ReadonlyArray<string | Named>;
    readonly actions?: ReadonlyArray<Named & { readonly entity?: string; readonly type?: string }>;
    readonly capabilities?: ReadonlyArray<Named>;
    readonly flows?: ReadonlyArray<Named & {
        readonly steps?: ReadonlyArray<Named & { readonly on_error?: { readonly action?: string } }>;
        readonly on_completion?: ReadonlyArray<Named>;
    }>;
    readonly schemas?: ReadonlyArray<Named>;
    readonly constraints?: ReadonlyArray<Named>;
    readonly events?: unknown;
    readonly mcp_servers?: unknown;
    readonly llm?: unknown;
    readonly schedules?: ReadonlyArray<Named>;
    readonly treatment?: { readonly topic_scope?: { readonly hard_refusals?: { readonly categories: ReadonlyArray<Named> } } };
    readonly metadata?: object;
    /**
     * The identity upstreams, whose labels the sidecars carry. A parsed document declares them under `identity`; the
     * composed contract does not (they are rows of their own), so a reader of it states them: `withDeclaredUpstreams`.
     */
    readonly identity?: { readonly upstreams?: ReadonlyArray<Named>; readonly recovery?: unknown };
}

/** A composed contract with the identity upstreams its tenant stores, which the composition carries apart. */
export function withDeclaredUpstreams<C extends StructuralContract>(contract: C, upstreams: ReadonlyArray<Named>): C {
    return { ...contract, identity: { ...contract.identity, upstreams: upstreams.map(({ name }) => ({ name })) } };
}

export function buildStructuralResourceIndex(
    contract: StructuralContract,
    platformRoleNames: ReadonlyArray<string> = [],
): StructuralResourceIndex {
    const entities = new Set<string>();
    const entityFields = new Map<string, Set<string>>();
    const entityChecks = new Map<string, Set<string>>();
    const verbGovernors = new Map<string, Set<string>>();
    const fieldTransitions = new Map<string, Set<string>>();
    for (const e of contract.entities ?? []) {
        entities.add(e.name);
        const fields = new Set<string>();
        for (const f of e.fields ?? []) {
            fields.add(f.name);
            fieldTransitions.set(`${e.name}.${f.name}`, new Set((f.transitions ?? []).map((t) => `${t.from}${TRANSITION_ARROW}${t.to}`)));
        }
        entityFields.set(e.name, fields);
        // Write guards carry their own semantics (spec 20260724-180120), so they
        // are orphan-checked like fields: semantics for an undeclared check warn
        // rather than persist a prompt nothing can ever show.
        const checks = new Set<string>();
        for (const c of e.checks ?? []) checks.add(c.name);
        entityChecks.set(e.name, checks);
        for (const verb of ENTITY_ACTIONS) {
            const governing = (contract.actions ?? []).filter((action) => actionGoverns(action, e.name, verb));
            if (governing.length > 0) verbGovernors.set(`${e.name}${DOT_DELIMITER}${verb}`, new Set(governing.map((action) => action.name)));
        }
    }

    const roles = new Set<string>();
    for (const r of contract.roles ?? []) {
        roles.add(typeof r === 'string' ? r : r.name);
    }
    const platformRoles = new Set(platformRoleNames);


    const actions = new Set<string>();
    for (const name of actionNamesOf(contract)) actions.add(name);

    const capabilities = new Set<string>();
    for (const c of contract.capabilities ?? []) capabilities.add(c.name);

    const flows = new Set<string>();
    const flowSteps = new Map<string, Set<string>>();
    const flowOnCompletion = new Map<string, Set<string>>();
    const flowOnErrorReplies = new Map<string, Set<string>>();
    for (const f of contract.flows ?? []) {
        flows.add(f.name);
        const steps = new Set<string>();
        const replies = new Set<string>();
        for (const s of f.steps ?? []) {
            steps.add(s.name);
            if (s.on_error?.action === 'respond_to_user') replies.add(s.name);
        }
        flowSteps.set(f.name, steps);
        flowOnErrorReplies.set(f.name, replies);
        const oc = new Set<string>();
        const onCompletion = (f as { on_completion?: ReadonlyArray<{ name: string }> }).on_completion ?? [];
        for (const o of onCompletion) oc.add(o.name);
        flowOnCompletion.set(f.name, oc);
    }

    const schemas = new Set<string>();
    for (const s of contract.schemas ?? []) schemas.add(s.name);

    const constraints = new Set<string>();
    for (const c of contract.constraints ?? []) constraints.add(c.name);


    const events = new Set<string>();
    // An event is a rule of the one `events.rules` section (`EventsSectionSchema`): its name is what a sidecar labels.
    for (const rule of (contract.events as { rules?: ReadonlyArray<{ name: string }> } | undefined)?.rules ?? []) events.add(rule.name);

    const mcpServers = new Set<string>();
    const mcpAllowedTools = new Map<string, Set<string>>();
    const mcpToolInputs = new Map<string, Set<string>>();
    const mcpToolOutputs = new Map<string, Set<string>>();
    const mcp = (contract.mcp_servers as ReadonlyArray<{
        namespace: string;
        allowed_tools?: ReadonlyArray<{ name: string; inputs?: ReadonlyArray<{ name: string }>; outputs?: ReadonlyArray<{ name: string }> }>;
    }> | undefined) ?? [];
    for (const s of mcp) {
        mcpServers.add(s.namespace);
        const tools = new Set<string>();
        for (const t of s.allowed_tools ?? []) {
            tools.add(t.name);
            mcpToolInputs.set(`${s.namespace}/${t.name}`, new Set((t.inputs ?? []).map((i) => i.name)));
            mcpToolOutputs.set(`${s.namespace}/${t.name}`, new Set((t.outputs ?? []).map((o) => o.name)));
        }
        mcpAllowedTools.set(s.namespace, tools);
    }

    const llmServices = new Set<string>();
    const services = (contract?.llm as { services?: ReadonlyArray<{ name: string }> } | undefined)?.services ?? [];
    for (const s of services) llmServices.add(s.name);

    const schedules = new Set((contract.schedules ?? []).map((s) => s.name));

    const identityUpstreams = new Set((contract.identity?.upstreams ?? []).map((u) => u.name));

    const channelTemplates = new Map<string, Set<string>>();
    for (const channel of contract.channels ?? []) {
        channelTemplates.set(channel.name, new Set((channel.templates ?? []).map((t) => channelTemplateKey(t.id, t.version))));
    }

    const hardRefusals = contract.treatment?.topic_scope?.hard_refusals;
    const topicRefusals = new Set<string>(hardRefusals === undefined ? [] : ['_hard_fallback', ...hardRefusals.categories.map((c) => c.name)]);

    return {
        entities, entityFields, fieldTransitions, entityChecks, verbGovernors,
        roles, platformRoles, actions, capabilities,
        flows, flowSteps, flowOnCompletion, flowOnErrorReplies,
        schemas, constraints,
        events,
        mcpServers, mcpAllowedTools, mcpToolInputs, mcpToolOutputs,
        channelTemplates,
        llmServices, schedules, topicRefusals,
        identityUpstreams,
    };
}

/**
 * What two contracts declare between them. A publication of a fragment is judged over the contract it leaves, which is the
 * document's declarations and the ones storage keeps; the offline validator, told what is stored, reads the same union.
 * Total over the index: a new member does not compile until it says how it unites.
 */
export function unionStructuralResourceIndexes(a: StructuralResourceIndex, b: StructuralResourceIndex): StructuralResourceIndex {
    const sets = (x: ReadonlySet<string>, y: ReadonlySet<string>): ReadonlySet<string> => new Set([...x, ...y]);
    const maps = (x: ReadonlyMap<string, ReadonlySet<string>>, y: ReadonlyMap<string, ReadonlySet<string>>): ReadonlyMap<string, ReadonlySet<string>> => {
        const out = new Map<string, ReadonlySet<string>>();
        for (const [key, names] of [...x, ...y]) out.set(key, sets(out.get(key) ?? new Set<string>(), names));
        return out;
    };
    return {
        entities: sets(a.entities, b.entities),
        entityFields: maps(a.entityFields, b.entityFields),
        fieldTransitions: maps(a.fieldTransitions, b.fieldTransitions),
        entityChecks: maps(a.entityChecks, b.entityChecks),
        verbGovernors: maps(a.verbGovernors, b.verbGovernors),
        roles: sets(a.roles, b.roles),
        platformRoles: sets(a.platformRoles, b.platformRoles),
        actions: sets(a.actions, b.actions),
        capabilities: sets(a.capabilities, b.capabilities),
        flows: sets(a.flows, b.flows),
        flowSteps: maps(a.flowSteps, b.flowSteps),
        flowOnCompletion: maps(a.flowOnCompletion, b.flowOnCompletion),
        flowOnErrorReplies: maps(a.flowOnErrorReplies, b.flowOnErrorReplies),
        schemas: sets(a.schemas, b.schemas),
        constraints: sets(a.constraints, b.constraints),
        events: sets(a.events, b.events),
        mcpServers: sets(a.mcpServers, b.mcpServers),
        channelTemplates: maps(a.channelTemplates, b.channelTemplates),
        mcpAllowedTools: maps(a.mcpAllowedTools, b.mcpAllowedTools),
        mcpToolInputs: maps(a.mcpToolInputs, b.mcpToolInputs),
        mcpToolOutputs: maps(a.mcpToolOutputs, b.mcpToolOutputs),
        llmServices: sets(a.llmServices, b.llmServices),
        schedules: sets(a.schedules, b.schedules),
        topicRefusals: sets(a.topicRefusals, b.topicRefusals),
        identityUpstreams: sets(a.identityUpstreams, b.identityUpstreams),
    };
}
