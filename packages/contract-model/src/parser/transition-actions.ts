// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A TRANSITION THAT NAMES `as` IS AN ACTION.
 *
 * The transition is the unit of behaviour: `as` names the `update` action that takes it, and the action's entity,
 * state field and from-states are the transition's own. Every transition of one entity that names the same `as` is
 * ONE action, so its writes unite (the state field, plus each transition's `writes`). No `actions:` entry repeats
 * what a transition says, and the passes that read the contract's action names (flow steps, constraints, MCP tool
 * names, the menu) read them from here beside the declared ones.
 */

/** What the derivation reads of a contract: the entities' fields' transitions. */
export interface TransitionActionsSource {
    readonly entities?: ReadonlyArray<{
        readonly name: string;
        readonly fields?: ReadonlyArray<{
            readonly name: string;
            readonly transitions?: ReadonlyArray<{ readonly as?: string | undefined; readonly writes?: ReadonlyArray<string> | undefined }> | undefined;
        }>;
    }>;
}

/** An action a transition derives: always an `update`, exposed as the tool of its name, with no precondition (the transition's from-state is the write floor's). */
export interface TransitionAction {
    readonly name: string;
    readonly entity: string;
    readonly type: 'update';
    readonly effects: { readonly writes: Array<{ entity: string; field: string }> };
    /** A derived action has no precondition: the transition's from-state is the write floor's. */
    readonly preconditions?: undefined;
    readonly expose_as_mcp_tool: true;
}

/** The actions the transitions of `contract` name with `as`, one per (entity, name). */
export function actionsOfTransitions(contract: TransitionActionsSource): TransitionAction[] {
    const derived = new Map<string, { name: string; entity: string; writes: Set<string> }>();
    for (const entity of contract.entities ?? []) {
        for (const field of entity.fields ?? []) {
            for (const transition of field.transitions ?? []) {
                if (transition.as === undefined) continue;
                const key = `${entity.name}\u0000${transition.as}`;
                const action = derived.get(key) ?? { name: transition.as, entity: entity.name, writes: new Set<string>() };
                derived.set(key, action);
                for (const written of [field.name, ...(transition.writes ?? [])]) action.writes.add(written);
            }
        }
    }
    return [...derived.values()].map((action) => ({
        name: action.name,
        entity: action.entity,
        type: 'update',
        effects: { writes: [...action.writes].map((field) => ({ entity: action.entity, field })) },
        expose_as_mcp_tool: true,
    }));
}

/** Every action name a contract answers to: the declared `actions` and the transitions' `as`. */
export function actionNamesOf(contract: TransitionActionsSource & { readonly actions?: ReadonlyArray<{ readonly name: string }> | undefined }): Set<string> {
    return new Set([...(contract.actions ?? []).map((action) => action.name), ...actionsOfTransitions(contract).map((action) => action.name)]);
}
