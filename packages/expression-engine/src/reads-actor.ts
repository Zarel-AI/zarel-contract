// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { ACTOR_BASE, extractDependencies, parseExpression } from '@zarel-ai/expression-core';

/**
 * Whether a computed expression reads `actor`, the acting person. Such a field has one value per reader, so a value
 * stored or cached for the record would be some other reader's. An expression that does not parse reads nothing here: the
 * syntax pass refuses it.
 */
export function readsActor(expression: string): boolean {
    try {
        return extractDependencies(parseExpression(expression)).some((dep) => (dep.entity === undefined ? dep.field : dep.entity) === ACTOR_BASE);
    } catch {
        return false;
    }
}
