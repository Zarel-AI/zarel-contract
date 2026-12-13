// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Check hygiene warnings.
 *
 * Two advisory, non-blocking warnings over entity-level `checks`, emitted at
 * publish (parse) time. They catch the two latent-bug shapes authors of a
 * "cross-field range check" should avoid:
 *
 *   (1) `check-optional-field-unguarded-comparison` — a check compares an
 *       OPTIONAL own field with a range operator (`<`/`>`/`<=`/`>=`) without a
 *       `<field> != null and …` guard. A null operand makes the bare comparison
 *       return null → falsy. Under the TRIGGER polarity introduced later,
 *       that means the guard silently does not fire and the write
 *       proceeds ungated — the opposite direction from the unintended 422 this
 *       warning was originally written for, and the more dangerous one, which is
 *       why it is still worth flagging.
 *   (2) `check-cross-field-create-only` — a check spans ≥2 own fields but runs
 *       `on: [{ kind: verb, verb: create }]` only. Updates then bypass the invariant, a common latent
 *       bug (the range must usually hold on update too).
 *
 * This is a deliberately LEXICAL static analysis (identifier + operator scan),
 * not a full expression-engine AST walk: the contract package is Layer 0 and
 * must not import `@zarel-ai/expression-engine` (an L2 concern). For an advisory
 * warning the lexical pass is sufficient and keeps the layer boundary intact.
 *
 * Warnings are returned (not thrown). The default consumer (`contract-parser`)
 * logs them through `createLogger`. The function never throws.
 */

import type { SystemContract } from './contract-schema.js';

export interface CheckHygieneWarning {
    readonly entity_name: string;
    readonly check_name: string;
    readonly rule: 'check-optional-field-unguarded-comparison' | 'check-cross-field-create-only';
    readonly message: string;
}

// A bare own-field identifier: a word not preceded by `.` (so it is not the
// `<field>` tail of a `related.<field>` access) and not followed by `.` (so it
// is not the `<related>` head of one).
function boundedFieldPattern(field: string): string {
    const f = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return `(?<![\\w.])${f}(?![\\w.])`;
}

function referencesInRangeComparison(expression: string, field: string): boolean {
    const f = boundedFieldPattern(field);
    // field <op> …   OR   … <op> field   (range operators only; `==`/`!=` are exempt)
    return new RegExp(`${f}\\s*(<=?|>=?)`).test(expression)
        || new RegExp(`(<=?|>=?)\\s*${f}`).test(expression);
}

function hasNullGuard(expression: string, field: string): boolean {
    const f = boundedFieldPattern(field);
    return new RegExp(`${f}\\s*(==|!=)\\s*null`).test(expression)
        || new RegExp(`null\\s*(==|!=)\\s*${f}`).test(expression);
}

function ownFieldsReferenced(expression: string, fieldNames: ReadonlySet<string>): Set<string> {
    const referenced = new Set<string>();
    for (const name of fieldNames) {
        if (new RegExp(boundedFieldPattern(name)).test(expression)) {
            referenced.add(name);
        }
    }
    return referenced;
}

export function checkCheckHygiene(contract: SystemContract): CheckHygieneWarning[] {
    const warnings: CheckHygieneWarning[] = [];

    for (const entity of contract.entities) {
        const checks = entity.checks ?? [];
        if (checks.length === 0) continue;

        const fieldNames = new Set(entity.fields.map(f => f.name));
        const optionalFields = new Set(entity.fields.filter(f => !f.required).map(f => f.name));

        for (const check of checks) {
            // A window limit has no guard expression for these rules to read.
            if (check.expression === undefined) continue;
            const expr = check.expression;

            // (1) optional own field compared with a range operator, no null guard.
            for (const field of optionalFields) {
                if (referencesInRangeComparison(expr, field) && !hasNullGuard(expr, field)) {
                    warnings.push({
                        entity_name: entity.name,
                        check_name: check.name,
                        rule: 'check-optional-field-unguarded-comparison',
                        message:
                            `Check '${entity.name}.${check.name}': optional field '${field}' is used in a ` +
                            'range comparison without a null guard. A null value makes the comparison ' +
                            'return null (falsy), so under trigger polarity the guard silently does not ' +
                            'fire and the write proceeds ungated. Guard it, e.g. ' +
                            `'${field} != null and ${field} > …'.`,
                    });
                }
            }

            // (2) cross-field (≥2 own fields) invariant that runs on create only.
            const referenced = ownFieldsReferenced(expr, fieldNames);
            const createOnly = check.on.length === 1 && check.on[0] === 'create';
            if (referenced.size >= 2 && createOnly) {
                warnings.push({
                    entity_name: entity.name,
                    check_name: check.name,
                    rule: 'check-cross-field-create-only',
                    message:
                        `Check '${entity.name}.${check.name}': spans ${referenced.size} fields ` +
                        `(${[...referenced].sort().join(', ')}) but runs on: [{ kind: verb, verb: create }] only. ` +
                        'Updates will bypass it — add \'update\' unless that is intended.',
                });
            }
        }
    }

    return warnings;
}
