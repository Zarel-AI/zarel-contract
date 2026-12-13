// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a headless step may call, and what it must declare, when it calls an external MCP tool.
 *
 * An `external_tool` capability (`config.tool: <namespace>.<tool>`, `config.on_unknown: <step>`) is the
 * unattended door to a tool a conversation reaches today. With no person present it is judged here,
 * at publish, where the author can still see why:
 *
 * 1. the tool is an `allowed_tools` entry of a declared server;
 * 2. that server runs `as: tenant`: a person-run server needs a person, and a headless run has none;
 * 3. a flow that reaches it is `headless`: a conversational flow's calls are the intent handler's;
 * 4. `on_unknown` names another step of every flow that calls it, because a call that may have left is
 *    never sent twice and the run needs the branch it continues at (nothing defaults it);
 * 5. the role each starting rule runs the flow as holds `execute` on the tool's `mcp/<ns>/<tool>` path;
 * 6. the tool names `resolve_roles`, at least one of which a person can hold, because an outcome that is
 *    unknown is settled by a person's word and by nothing else;
 * 7. a guard of the tool that asks a human has a role granted `approve` on the tool's `mcp/<ns>/<tool>` path to decide it,
 *    as a headless write's confirm must.
 *
 * What it does not read: the server's `outputSchema` and `inputSchema`, which only a connected server
 * states, and are compared on connect.
 */

import { iterateGrants, type AuthorizationConfig } from '../domain/types/authorization.js';
import type { FlowCapabilityDefinition } from '../domain/types/flow.js';
import { asksAHuman } from './approval-schemas.js';
import { isPseudoRole } from './reserved-roles.js';
import type { SystemContract } from './contract-schema.js';

/** What this pass reads: the servers, the capabilities that name a tool, and the flows that run them. */
export interface ExternalToolShape {
    readonly mcp_servers?: ReadonlyArray<{
        readonly namespace: string;
        readonly auth: { readonly as: string };
        readonly allowed_tools: ReadonlyArray<{
            readonly name: string;
            readonly resolve_roles?: ReadonlyArray<string> | undefined;
            readonly checks?: ReadonlyArray<{
                readonly name: string;
                readonly approved_by?: 'nobody' | 'actor' | 'others' | undefined;
            }> | undefined;
        }>;
    }> | undefined;
    readonly roles?: ReadonlyArray<{ readonly name: string }> | undefined;
    readonly capabilities?: ReadonlyArray<FlowCapabilityDefinition | NonNullable<SystemContract['capabilities']>[number]> | undefined;
    readonly authorization?: AuthorizationConfig | undefined;
    readonly events?: {
        readonly rules?: ReadonlyArray<{
            readonly name: string;
            readonly do: ReadonlyArray<{ readonly type: string; readonly start?: string | undefined; readonly as_role?: string | undefined }>;
        }> | undefined;
    } | undefined;
    readonly flows?: ReadonlyArray<{
        readonly name: string;
        readonly trigger: { readonly type: string };
        readonly steps: ReadonlyArray<{ readonly name: string; readonly capability?: string | undefined }>;
    }> | undefined;
}

/** One message per way an `external_tool` capability, or a flow step that runs it, is not publishable. */
export function validateExternalToolCapabilities(contract: ExternalToolShape): string[] {
    const errors: string[] = [];
    const executors = new Set<string>();
    const approvers = new Set<string>();
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind === 'mcp' && String(grant.action) === 'execute') executors.add(`${grant.role}\0${grant.onPath}`);
        // Who decides the approval a tool's check holds a call for: a role granted `approve` on the tool, never the pseudo-roles.
        if (grant.kind === 'mcp' && String(grant.action) === 'approve' && !isPseudoRole(grant.role)) approvers.add(grant.onPath);
    }
    const declaredRoles = new Set((contract.roles ?? []).map((role) => role.name));
    const servers = new Map((contract.mcp_servers ?? []).map((server) => [server.namespace, server]));
    for (const capability of contract.capabilities ?? []) {
        if (capability.type !== 'external_tool') continue;
        const at = `capability '${capability.name}'`;
        const [namespace, toolName] = capability.config.tool.split('.');
        const server = servers.get(namespace ?? '');
        const tool = server?.allowed_tools.find((candidate) => candidate.name === toolName);
        if (server === undefined || tool === undefined) {
            errors.push(`${at} calls '${capability.config.tool}', which is no \`allowed_tools\` entry of a declared \`mcp_servers\` namespace`);
            continue;
        }
        if (server.auth.as !== 'tenant') {
            errors.push(`${at} calls '${capability.config.tool}' on a server run as '${server.auth.as}': a headless run has no person to act as, so only an \`auth: as: tenant\` server can be called`);
        }
        for (const role of tool.resolve_roles ?? []) {
            if (isPseudoRole(role)) {
                errors.push(`${at}: the tool '${capability.config.tool}' names \`resolve_roles: ${role}\`, a pseudo-role every principal holds, so anyone could settle a call that may have left`);
            } else if (!declaredRoles.has(role)) {
                errors.push(`${at}: the tool '${capability.config.tool}' names \`resolve_roles: ${role}\`, which is no role of the contract`);
            }
        }
        if ((tool.resolve_roles ?? []).length === 0) {
            errors.push(`${at}: the tool '${capability.config.tool}' names no \`resolve_roles\`, and a call that may have left is settled by a person's word alone: name the roles that record what became of it`);
        }
        for (const check of tool.checks ?? []) {
            if (asksAHuman(check) && !approvers.has(`mcp/${namespace}/${toolName}`)) {
                errors.push(`${at}: the tool '${capability.config.tool}' has a check '${check.name}' that asks a human and has no role granted \`approve\` on \`mcp/${namespace}/${toolName}\` to decide it, and a headless call is held for an approval request nobody could decide`);
            }
        }
        for (const flow of contract.flows ?? []) {
            const steps = flow.steps.filter((step) => step.capability === capability.name);
            if (steps.length === 0) continue;
            const where = `flow '${flow.name}'`;
            if (flow.trigger.type !== 'headless') {
                errors.push(`${where} is ${flow.trigger.type} but runs ${at}: an external tool is called by a conversation through the assistant, and a flow step calls it only in a \`headless\` flow`);
            }
            if (steps.length > 1) {
                errors.push(`${where} runs ${at} in ${steps.length} steps: a call is made once per step and its idempotency key names the step, so each step needs a capability of its own`);
            }
            for (const rule of contract.events?.rules ?? []) {
                for (const effect of rule.do) {
                    if (effect.type !== 'flow' || effect.start !== flow.name) continue;
                    const role = effect.as_role;
                    if (role === undefined || !executors.has(`${role}\0mcp/${namespace}/${toolName}`)) {
                        errors.push(`rule '${rule.name}' starts ${where} ${role === undefined ? 'with no `as_role`' : `as '${role}'`}, which holds no \`execute\` grant on 'mcp/${namespace}/${toolName}': the run would be refused at its call`);
                    }
                }
            }
            const target = capability.config.on_unknown;
            if (!flow.steps.some((step) => step.name === target)) {
                errors.push(`${where}: ${at} declares \`on_unknown: ${target}\`, which is no step of the flow — name the step the run continues at when the call's outcome is not known`);
            } else if (steps.some((step) => step.name === target)) {
                errors.push(`${where}: ${at} declares \`on_unknown: ${target}\`, the very step that calls the tool, which can never be run again once its outcome is unknown`);
            } else if (!dependsOnAny(flow.steps, target, new Set(steps.map((step) => step.name)))) {
                errors.push(`${where}: ${at} declares \`on_unknown: ${target}\`, which does not depend on the step that calls the tool: it would run whatever the call came to, and may run before it`);
            }
        }
    }
    return errors;
}

/** Whether `from` is, through `depends_on`, downstream of one of `roots`. */
function dependsOnAny(steps: ReadonlyArray<{ readonly name: string; readonly depends_on?: readonly string[] | undefined }>, from: string, roots: ReadonlySet<string>): boolean {
    const byName = new Map(steps.map((step) => [step.name, step] as const));
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length > 0) {
        const name = stack.pop() as string;
        if (seen.has(name)) continue;
        seen.add(name);
        for (const dependency of byName.get(name)?.depends_on ?? []) {
            if (roots.has(dependency)) return true;
            stack.push(dependency);
        }
    }
    return false;
}
