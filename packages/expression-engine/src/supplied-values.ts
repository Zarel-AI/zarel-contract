// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { ACTOR_BASE, AS_OF_NAME, extractDependencies, parseExpression } from '@zarel-ai/expression-core';

/**
 * The two values a computed field reads that no record holds, which whoever evaluates it supplies: `actor`, the acting
 * person, and `as_of`, the day it is read for. A field that reads one has one value per person or per day, so a value
 * stored or cached for the record would be another's.
 */
export type SuppliedName = typeof ACTOR_BASE | typeof AS_OF_NAME;

/** The supplied values SQL evaluates a computed field with. One absent refuses a field that reads it. */
export interface SuppliedValues {
    /** The acting person's `users` record id, as text. */
    readonly actor?: string | undefined;
    /** The day, as the epoch milliseconds of its UTC midnight: what a `date` value is read as. */
    readonly asOf?: number | undefined;
}

export const isSuppliedName = (name: string): name is SuppliedName => name === ACTOR_BASE || name === AS_OF_NAME;

/** Whether a computed expression reads `supplied`. One that does not parse reads nothing here: the syntax pass refuses it. */
function reads(expression: string, supplied: SuppliedName): boolean {
    try {
        return extractDependencies(parseExpression(expression)).some((dep) => (dep.entity === undefined ? dep.field : dep.entity) === supplied);
    } catch {
        return false;
    }
}

export const readsActor = (expression: string): boolean => reads(expression, ACTOR_BASE);
export const readsAsOf = (expression: string): boolean => reads(expression, AS_OF_NAME);
