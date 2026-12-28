// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Action surface cross-validations.
 *
 * Hard errors only. The Zod schema (`ActionDefinitionSchema`) handles per-action
 * field shape; this module enforces six invariants that span the actions block:
 *
 *   - Action names are unique within a tenant.
 *   - Action names cannot match a reserved namespace. Action names
 *     share the `action.<name>` dispatcher surface; a name like `entity` or
 *     `external` would create routing ambiguity.
 *   - The action's `type` is a real entity verb (`create | read | update |
 *     delete | list`) — the dispatcher synthesises an entity intent from this.
 *   - An EXPOSED action's name cannot shadow a tool the MCP surface already registers —
 *     a composed record or state-machine name, or a fixed workflow/management one.
 *   - A `create` or `update` action declares the fields it writes, `effects.writes`, which is its
 *     whole input: each a stored field of its own entity, and on a create none a state machine governs.
 *   - No update grant or action names a field called `reason`, which an update takes as its own argument.
 *
 * Several actions may cover one `(entity, type)` pair: that is not a rule here.
 *
 * TWO HALVES, BECAUSE THEY ARE ABOUT TWO CONTRACTS. The first rules are each action's
 * own and its section's: {@link actionDeclarationViolations}. The last reads other sections, which
 * a fragment publish does not hold whole: the entities and grants the contract composes tools from
 * ({@link actionAliasViolations}), deferred with the other rules over the contract as stored
 * (`ValidateContractOptions`).
 * {@link actionSurfaceViolations} is all of them, and it is what a publish and
 * every granular edit — `POST/PUT/PATCH /contract/actions` among them, which parse one action's
 * shape and no contract — are judged by over the contract they leave the tenant holding
 * (`effectiveContractRefusals`, contract-service).
 *
 * Wraps Zod's "unrecognized_keys: value" error (raised by the strict
 * ActionEffectWriteSchema) with a friendlier removal message pointing the
 * author to the entity layer. The wrapping happens at the parser
 * boundary, not here — see contract-parser.ts.
 */

import { ValidationError } from '@zarel-ai/core';
import { iterateGrants, type AuthorizationConfig } from '../domain/types/authorization.js';
import { UPDATE_REASON_KEY } from '../domain/update-reason.js';
import { ACTION_VERBS, RESERVED_INTENT_NAMESPACES } from '../schemas/intent.js';
import { aliasedRecordPairs, composedToolNames, recordToolName, type ContractShape } from '../schemas/mcp-tool-names.js';
import { actionsOfTransitions } from './transition-actions.js';

const RESERVED_NAMES = new Set<string>(RESERVED_INTENT_NAMESPACES);
const VALID_VERBS = new Set<string>(ACTION_VERBS);

/** What the action-surface rules read: the tool-composing shape, the fields and the writes. */
export type ActionSurfaceShape = Omit<ContractShape, 'entities' | 'authorization'> & {
    readonly authorization?: AuthorizationConfig | undefined;
    readonly entities?: ReadonlyArray<{
        readonly name: string;
        readonly fields?: ReadonlyArray<{ readonly name: string; readonly compute?: unknown; readonly transitions?: ReadonlyArray<{ readonly as?: string | undefined; readonly writes?: ReadonlyArray<string> | undefined }> | undefined }>;
    }>;
    readonly actions?: ReadonlyArray<{
        readonly name: string;
        readonly entity: string;
        readonly type: string;
        readonly effects?: {
            readonly writes?: ReadonlyArray<{ readonly entity: string; readonly field: string }> | undefined;
        } | undefined;
    }> | undefined;
};

/**
 * Every action-surface rule over `contract`, as refusals: a parsed document, or the contract a
 * tenant holds (`storedContractShapeOf`). `[]` when it holds none.
 */
export function actionSurfaceViolations(contract: ActionSurfaceShape): string[] {
    return [
        ...actionDeclarationViolations(contract),
        ...actionAliasViolations(contract),
        ...actionWritesViolations(contract),
        ...updateReasonViolations(contract),
    ];
}

/** Every rule over a document, thrown as one `ValidationError`. */
export function validateActionSurface(contract: ActionSurfaceShape): void {
    const errors = actionSurfaceViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}

/** The rules each action and its section answer alone, thrown as one `ValidationError`. */
export function validateActionDeclarations(contract: ContractShape): void {
    const errors = actionDeclarationViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * `reserved-namespace`, `unique-action-name` and `valid-verb`: what each action, and the names of
 * its section, answer without another declaration.
 */
export function actionDeclarationViolations(contract: ContractShape): string[] {
    const errors: string[] = [];
    const seenNames = new Set<string>();

    for (const action of contract.actions ?? []) {
        // 1. Action name not in reserved blocklist.
        if (RESERVED_NAMES.has(action.name)) {
            errors.push(
                `Action '${action.name}' violates rule "reserved-namespace": ` +
                'the name matches a reserved intent namespace ' +
                `(${RESERVED_INTENT_NAMESPACES.join(', ')}). Rename the action.`,
            );
        }

        // 2. Uniqueness of action names within a tenant.
        if (seenNames.has(action.name)) {
            errors.push(
                `Action '${action.name}' violates rule "unique-action-name": ` +
                'this name appears more than once in the actions block. Action names must be unique within a tenant.',
            );
        } else {
            seenNames.add(action.name);
        }

        // 3. Type is a valid entity verb.
        if (!VALID_VERBS.has(action.type)) {
            errors.push(
                `Action '${action.name}' violates rule "valid-verb": ` +
                `type '${action.type}' is not one of ${ACTION_VERBS.join(', ')}. ` +
                'The dispatcher synthesises an entity intent from this verb.',
            );
        }

        // Multiple actions can legitimately cover the same (entity, verb) pair
        // (e.g. `update_order_status` and `cancel_order` both touch
        // `orders.update`). The prompt-renderer suppression rule remains
        // deterministic — suppress the bare `<entity>.<verb>` if any action
        // covers it. Two exposed actions cannot register one alias, because
        // action names are unique; an alias against every other tool is
        // `actionAliasViolations`'.
    }
    return errors;
}

/**
 * `alias-shadows-tool`: an exposed action's name against every tool the contract composes. The
 * exposed actions are `aliasedRecordPairs`' — exposed, with a record verb — whether or not their
 * pair is granted yet: the registrar registers the alias once it is, and the rule refuses the name
 * before then. An action whose `type` is no record verb registers nothing; `valid-verb` refuses it.
 * A self-named alias replaces its own generic and is not judged here; a collision it still makes
 * with another tool is the tool-name rule's (`toolNameCollisions`, over the aliases it emits).
 */
export function actionAliasViolations(contract: ContractShape): string[] {
    const exposed = aliasedRecordPairs(contract);
    // ══ 5. AN ALIAS MAY NOT SHADOW A TOOL THAT ALREADY EXISTS ══════════════════════════════
    // This check was PARKED here for a spec, as `void exposedAliasNames` with a comment saying
    // the unique-action-name rule above was sufficient "because action names are also alias
    // names". That is true among ACTIONS and says nothing about the other four families.
    //
    // What it cost, measured by running it: `registerActionAliasTools` pushes one alias per
    // exposed action with no dedup, AFTER `registerWorkflowTools` and
    // `registerEntityManagementTools` have run, and the MCP SDK throws
    // `Tool bootstrap_state_machine_instance is already registered` on the second claim. There is
    // no `try`/`catch` in `createServerAsync`, so a single colliding name takes down the ENTIRE
    // per-user server — not the colliding tool. It takes `GET /runtime/tools/mcp/list`
    // with it too, because that endpoint composes the same server.
    //
    // REFUSED AT PUBLISH, AGAINST THE AUTHOR WHO WROTE IT. The registration side could skip a
    // colliding name the way the generic entity path does, but silently dropping a tool the
    // author asked for is its own defect: they get a 2xx and a surface missing what they
    // declared. Only the parser can tell the right party.
    //
    // The reserved set is COMPOSED FROM THIS CONTRACT'S OWN ENTITIES, not restated: a tenant with
    // an entity named `flow_instance` composes `get_flow_instance` itself, so the set has to be
    // derived per contract rather than fixed.
    if (exposed.length === 0) return [];
    // THE WHOLE CONTRACT, because the reserved set needs both halves: `entities` for the
    // names and `authorization` for which verbs each entity actually grants. Passing
    // `contract.entities` alone is what the second draft did, and the record half silently
    // reserved nothing.
    const reserved = composedToolNames(contract);
    const errors: string[] = [];
    for (const pair of exposed) {
        const owner = reserved.get(pair.alias_name);
        if (owner === undefined) continue;
        // THE ACTION'S OWN PAIR IS NOT A COLLISION. `createServerAsync` withholds the generic
        // tool for every pair an exposed action covers (`genericPairs = granted \ aliased`),
        // so an action named `update_orders` covering `(orders, update)` registers exactly
        // once — the alias replaces the generic it is named after. Refusing that would reject
        // a legal contract for a conflict the registrar has already resolved.
        if (pair.alias_name === recordToolName(pair.entity, pair.verb)) continue;
        errors.push(
            `Action '${pair.alias_name}' violates rule "alias-shadows-tool": ` +
            '`expose_as_mcp_tool: true` registers an MCP tool under this name, and it is ' +
            `already ${owner}. The MCP server refuses the second registration and the whole ` +
            'tool surface for this tenant fails to build. Rename the action, or drop ' +
            '`expose_as_mcp_tool` so it is dispatched by name without registering a tool.',
        );
    }
    return errors;
}

/** The verbs whose action takes an input, and so declares it: what it creates or writes. */
const INPUT_VERBS: ReadonlySet<string> = new Set(['create', 'update']);

/**
 * `action-writes`: an action's `effects.writes` is the closed list of the fields it writes.
 * It is the action's input — what its MCP tool and its Dashboard form take — and the floor refuses a
 * write through the action that states a field outside it, so a suspension is never recorded as a
 * descriptive edit that happened to carry `status`.
 *
 * A `create` or `update` action declares at least one; a `read`, `list` or `delete` takes no input
 * and declares none. Each entry names a field of the action's own entity, never a computed one, which
 * the system keeps; and on a `create` never a field a state machine governs, which a record is born
 * at its initial state. An `update` action that names a governed field is the action that
 * moves it.
 */
export function actionWritesViolations(contract: ActionSurfaceShape): string[] {
    const fieldsOf = new Map((contract.entities ?? []).map((entity) => [entity.name, new Map((entity.fields ?? []).map((f) => [f.name, f]))]));
    const errors: string[] = [];
    const refuse = (action: string, why: string): void => {
        errors.push(`Action '${action}' violates rule "action-writes": ${why}`);
    };
    for (const action of contract.actions ?? []) {
        const writes = action.effects?.writes ?? [];
        if (!INPUT_VERBS.has(action.type)) {
            if (writes.length > 0) {
                refuse(action.name, `a '${action.type}' action takes no input, so \`effects.writes\` has nothing to declare. Remove it.`);
            }
            continue;
        }
        if (writes.length === 0) {
            refuse(action.name, `a '${action.type}' action declares the fields it writes in \`effects.writes\`: they are its whole input.`);
            continue;
        }
        const fields = fieldsOf.get(action.entity);
        for (const write of writes) {
            if (write.entity !== action.entity) {
                refuse(action.name, `\`effects.writes\` names '${write.entity}.${write.field}', and an action writes only its own entity, '${action.entity}'.`);
                continue;
            }
            const field = fields?.get(write.field);
            if (field === undefined) {
                refuse(action.name, `\`effects.writes\` names '${write.field}', which is no field of '${action.entity}'.`);
            } else if (field.compute !== undefined && field.compute !== null) {
                refuse(action.name, `\`effects.writes\` names '${write.field}', a computed field the system keeps, which no write states.`);
            } else if (action.type === 'create' && Array.isArray(field.transitions) && field.transitions.length > 0) {
                refuse(action.name, `\`effects.writes\` names '${write.field}', which a state machine governs: a create is born at its initial state, and an update action moves it.`);
            }
        }
    }
    return errors;
}

/**
 * `update-reason`: an update takes `reason` as why it takes its transition, never as a field, so a field of that name is
 * written by a create alone. A contract that says an update writes it, by a grant or an action that names it, says what
 * never happens: the value would be dropped, and a check asking for it would refuse every write.
 */
export function updateReasonViolations(contract: ActionSurfaceShape): string[] {
    const holders = new Set((contract.entities ?? [])
        .filter((entity) => (entity.fields ?? []).some((field) => field.name === UPDATE_REASON_KEY))
        .map((entity) => entity.name));
    const refusal = (who: string, entity: string): string =>
        `${who} violates rule "update-reason": it names '${entity}.${UPDATE_REASON_KEY}', and an update takes \`${UPDATE_REASON_KEY}\` as why it takes its transition, never as a field. Give the field another name (\`decision_reason\`).`;
    const errors: string[] = [];
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind === 'records' && grant.action === 'update' && holders.has(grant.name) && grant.fields?.includes(UPDATE_REASON_KEY) === true) {
            errors.push(refusal(`The 'update' grant of role '${grant.role}'`, grant.name));
        }
    }
    for (const action of [...(contract.actions ?? []), ...actionsOfTransitions(contract)]) {
        const names = (action.effects?.writes ?? []).some((write) => write.entity === action.entity && write.field === UPDATE_REASON_KEY);
        if (action.type === 'update' && holders.has(action.entity) && names) errors.push(refusal(`Action '${action.name}'`, action.entity));
    }
    return errors;
}
