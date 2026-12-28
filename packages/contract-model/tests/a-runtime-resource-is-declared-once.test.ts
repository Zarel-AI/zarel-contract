// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The runtime resources (ADR-0157): one table states each resource a role is granted on the runtime
 * plane, and every action the `system` root held is either a verb on one of them, a verb on a record,
 * or one of the two that stay.
 *
 * Contract-package-only (no DB).
 */
import {
    CONTRACT_SECTION_NAMES,
    CREDENTIAL_KINDS,
    NEVER_ENFORCED_SYSTEM_ACTIONS,
    RETIRED_SYSTEM_ACTIONS,
    RUNTIME_RESOURCES,
    RUNTIME_RESOURCE_VERBS,
    SYSTEM_ROOT,
    actionsOfPath,
    retiredSystemActionGuidance,
    runtimeResourceOf,
    runtimeVerbOf,
} from '@zarel-ai/contract-model/authoring/schemas';

/** What stays on `system`: it has no resource narrower than the tenant. */
const KEPT_ON_SYSTEM = ['import_tenant_data', 'promote_contract'];
/** What left the vocabulary with no successor: no door ever enforced it. */
const REMOVED_WITH_NO_DOOR = ['manage_plugins', 'manage_ip_allowlist', 'manage_credit_topups', 'manage_sso'];
/** Every action the `system` root held before ADR-0157, as that ADR's table lists them. */
const HELD_BY_THE_SYSTEM_ROOT = [
    'view_traces', 'mark_refused_writes', 'read_checkpoints', 'read_coverage', 'view_flows', 'answer_flow_callbacks',
    'view_schedules', 'manage_role_assignments', 'manage_credentials', 'issue_credential_codes', 'manage_webhooks',
    'view_channel_directives', 'view_payment_issues', 'retry_payment_outcome', 'erase_subject', 'verify_channel_binding',
    'assign_record_owner', 'manage_mcp_server', 'edit_persona',
    ...REMOVED_WITH_NO_DOOR,
    ...KEPT_ON_SYSTEM,
];

describe('a runtime resource is declared once', () => {
    it('names each path once, and each verb of a path once', () => {
        const paths = RUNTIME_RESOURCES.map((resource) => resource.path);
        expect(new Set(paths).size).toBe(paths.length);
        for (const resource of RUNTIME_RESOURCES) {
            const verbs = resource.verbs.map((declared) => declared.verb);
            expect(verbs.length).toBeGreaterThan(0);
            expect(new Set(verbs).size).toBe(verbs.length);
            for (const verb of verbs) expect(RUNTIME_RESOURCE_VERBS).toContain(verb);
        }
    });

    it('is never a contract section: a path is one or the other', () => {
        const sections = new Set<string>(CONTRACT_SECTION_NAMES);
        expect(RUNTIME_RESOURCES.filter((resource) => sections.has(resource.path))).toEqual([]);
    });

    it('states a resource per kind of credential, and `providers` only where a kind has providers', () => {
        for (const kind of CREDENTIAL_KINDS) {
            expect(runtimeVerbOf(`credentials/${kind}`, 'read')).toBeDefined();
            expect(runtimeVerbOf(`credentials/${kind}`, 'update')).toBeDefined();
        }
        expect(runtimeVerbOf('credentials/llm_service', 'update')?.takesProviders).toBe(true);
        expect(runtimeVerbOf('credentials/embedding_service', 'update')?.takesProviders).toBe(true);
        expect(runtimeVerbOf('credentials/payment_service', 'update')?.takesProviders).toBeUndefined();
        expect(runtimeVerbOf('credentials/llm_service', 'read')?.takesProviders).toBeUndefined();
    });

    it('refuses a pseudo-role the verbs that reach past the caller, and no other', () => {
        const refused = RUNTIME_RESOURCES.flatMap((resource) => resource.verbs
            .filter((declared) => declared.refusedToPseudoRoles !== undefined)
            .map((declared) => `${resource.path}:${declared.verb}`));
        expect(refused.sort()).toEqual(['audit/refusals:update', 'channels/bindings:verify', 'flows/instances:answer', 'identity/codes:create', 'records:assign_owner', 'system:import_tenant_data']);
    });

    it('answers a verb a resource does not admit, and a path that is no resource, with nothing', () => {
        expect(runtimeVerbOf('flows/instances', 'trigger')).toBeUndefined();
        expect(runtimeVerbOf('records', 'read')).toBeUndefined();
        expect(runtimeResourceOf('audit')).toBeUndefined();
        expect(runtimeResourceOf('credentials/webhook')).toBeUndefined();
    });

    it('places every action the `system` root held: moved, kept, or removed for want of a door', () => {
        expect([...NEVER_ENFORCED_SYSTEM_ACTIONS].sort()).toEqual([...REMOVED_WITH_NO_DOOR].sort());
        const placed = [...Object.keys(RETIRED_SYSTEM_ACTIONS), ...KEPT_ON_SYSTEM, ...NEVER_ENFORCED_SYSTEM_ACTIONS];
        expect(new Set(placed).size).toBe(placed.length);
        expect([...placed].sort()).toEqual([...HELD_BY_THE_SYSTEM_ROOT].sort());
    });

    it('keeps on `system` the two actions with no resource narrower than the tenant, and no other', () => {
        expect(actionsOfPath('runtime', SYSTEM_ROOT)).toEqual(KEPT_ON_SYSTEM);
        for (const action of KEPT_ON_SYSTEM) expect(retiredSystemActionGuidance(action)).toBeUndefined();
    });

    it('answers a retired action with where it went, one never enforced with that nothing enforced it, and any other word with nothing', () => {
        for (const [action, successor] of Object.entries(RETIRED_SYSTEM_ACTIONS)) {
            expect(retiredSystemActionGuidance(action)).toBe(`'${action}' is no action of 'system' (ADR-0157): grant ${successor}.`);
        }
        for (const action of NEVER_ENFORCED_SYSTEM_ACTIONS) {
            expect(retiredSystemActionGuidance(action))
                .toBe(`'${action}' is no action of 'system' (ADR-0157): no door ever enforced it, so a grant of it granted nothing. Delete the statement.`);
        }
        expect(retiredSystemActionGuidance('read')).toBeUndefined();
        // A name every object inherits is no retired action.
        expect(retiredSystemActionGuidance('toString')).toBeUndefined();
        expect(retiredSystemActionGuidance('constructor')).toBeUndefined();
    });

    it('sends a retired action to a path and a verb that exist', () => {
        for (const [action, successor] of Object.entries(RETIRED_SYSTEM_ACTIONS)) {
            const quoted = [...successor.matchAll(/`([^`]+)`/g)].map((match) => match[1] as string);
            const verbs = quoted.filter((word) => !word.includes('/') && !runtimeResourceOf(word) && !(CONTRACT_SECTION_NAMES as readonly string[]).includes(word));
            const resources = quoted.filter((word) => runtimeResourceOf(word) !== undefined);
            for (const path of resources) {
                for (const verb of verbs) expect({ action, path, verb, declared: runtimeVerbOf(path, verb) !== undefined }).toEqual({ action, path, verb, declared: true });
            }
        }
    });
});
