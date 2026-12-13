// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What the model may see of a field (`regulatory` §1, `contracts` §9).
 *
 * `visible` shows the value; `reference` shows the model that the field holds a value and a reference
 * it may write, which the renderer resolves after the model has finished; `absent` leaves the field
 * out of what the model receives. It answers another question than `personal`, which says how the
 * value is stored: neither implies the other, only the default follows it, and the default follows
 * where a value comes from as well.
 */

import { isPersonNameField } from '@zarel-ai/core';

export const MODEL_VISIBILITIES = ['visible', 'reference', 'absent'] as const;
export type ModelVisibility = (typeof MODEL_VISIBILITIES)[number];

/**
 * What a field's `model:` may SAY: `derived` (the default) names "no declaration, ask {@link modelVisibilityOf}", so absent
 * is a written value. It is a declaration and never a visibility: nothing stores it and no reader resolves to it.
 */
export const MODEL_DECLARATIONS = ['derived', ...MODEL_VISIBILITIES] as const;
export type ModelDeclaration = (typeof MODEL_DECLARATIONS)[number];

/** The visibility a declaration states, or `undefined` for `derived`: the one place a declaration becomes what is stored. */
export function declaredVisibility(model: ModelDeclaration | null | undefined): ModelVisibility | undefined {
    return model === undefined || model === null || model === 'derived' ? undefined : model;
}

/** The stricter of two visibilities: `absent` over `reference` over `visible`. */
export function stricterVisibility(one: ModelVisibility, other: ModelVisibility): ModelVisibility {
    return MODEL_VISIBILITIES.indexOf(one) > MODEL_VISIBILITIES.indexOf(other) ? one : other;
}

/** What {@link modelVisibilityOf} reads of a field. */
export interface ModelVisibilityField {
    readonly entity: string;
    readonly name: string;
    readonly model?: ModelDeclaration | null | undefined;
    readonly personal?: boolean | undefined;
}

/**
 * A field's visibility, the one answer every reader asks for: what it declares, else the stricter of
 * its own (`reference` when it is `personal` or a person's name, sealed either way) and what its
 * sources resolve to. This package parses no expression, so the walk of what a field reads is injected
 * (`modelVisibilityIn`, expression-engine), and asked only of a field that declares nothing. Nothing
 * is stored, so a source that changes moves its derived fields with no write.
 */
export function modelVisibilityOf(field: ModelVisibilityField, sourcesResolveTo: () => ModelVisibility): ModelVisibility {
    const declared = declaredVisibility(field.model);
    if (declared !== undefined) return declared;
    const own = field.personal === true || isPersonNameField(field.entity, field.name) ? 'reference' : 'visible';
    return stricterVisibility(own, sourcesResolveTo());
}

/** What the model's door answers in place of a `reference` field's value. */
export interface HiddenValue {
    readonly $hidden: 'reference';
    /** The record that holds the value, as the door knows it: where the renderer reads it back from. */
    readonly entity: string;
    readonly id: number;
}

/** An object and never a string, so a flow step that carries it whole into a text field is refused by that field's type. */
export function hiddenValueOf(entity: string, id: number): HiddenValue {
    return { $hidden: 'reference', entity, id };
}

export function isHiddenValue(value: unknown): value is HiddenValue {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const { $hidden: kind, entity, id } = value as Record<string, unknown>;
    return kind === 'reference' && typeof entity === 'string' && typeof id === 'number' && Object.keys(value).length === 3;
}

/** How a hidden value reads where it can only be text: a flow's template, a deterministic reply, a profile. */
export const HIDDEN_TEXT = '[hidden]';

/** The field names of an entity that are not `visible`, by what the door does with each. */
export interface ModelHiddenFields {
    readonly reference: ReadonlySet<string>;
    readonly absent: ReadonlySet<string>;
}

/** Whether a query may name `field`: a match or an order over a value the model may not see discloses it. */
export function isModelHidden(hidden: ModelHiddenFields, field: string): boolean {
    return hidden.reference.has(field) || hidden.absent.has(field);
}
