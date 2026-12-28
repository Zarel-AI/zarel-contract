/**
 * DOES A DECLARED ACTION GOVERN `(entity, verb)`? The one predicate: the write floor resolves a write against the actions
 * that do (`actionsGoverning` in `@zarel-ai/contract-runtime`), and publish asks it to decide who owns a verb's description,
 * so a verb an action governs has the action's words and never a second text beside them.
 */
export function actionGoverns(action: { readonly entity?: string; readonly type?: string }, entity: string, verb: string): boolean {
    return action.entity === entity && action.type === verb;
}
