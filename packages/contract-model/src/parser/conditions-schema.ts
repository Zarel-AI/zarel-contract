// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import { ownValue } from '@zarel-ai/core';
import {
    RECORD_CONDITION_KEY,
    TRANSITION_CONDITIONS_KEY,
    transitionConditionsIssue,
    recordConditionIssue,
    PROVIDER_LIST_CONDITION_KEYS,
    unsupportedConditionKeys,
    type PolicyConditionShape,
} from '../domain/types/authorization-conditions.js';

/**
 * The write-time half of the closed conditions
 * vocabulary: a policy declaring `conditions` with keys the platform does not
 * understand fails validation AT PUBLISH, naming the keys, instead of
 * persisting a policy that can never grant (the evaluator is fail-closed).
 *
 * The vocabulary is shape-scoped — every condition-bearing
 * policy schema binds its own `PolicyConditionShape`, so a key valid on one
 * shape (e.g. the provider keys on `runtime_system`) is rejected on the
 * others with the same `unsupported key` message. One factory, four bound
 * instances; the scoping rule lives in the evaluator module, never here.
 */
export const supportedConditionsSchema = (
    shape: PolicyConditionShape,
): z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>> =>
    z.record(z.string(), z.unknown()).optional()
        .superRefine((conditions, ctx) => {
            const offending = unsupportedConditionKeys(conditions ?? null, shape);
            if (offending.length > 0) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `conditions carry unsupported key(s): ${offending.join(', ')} — the supported vocabulary is closed`,
                });
            }
            // A provider allow-list is a list of provider names: any other value is a condition `providerListPredicate` can
            // never satisfy, which would be stored as a grant that grants nothing.
            for (const key of PROVIDER_LIST_CONDITION_KEYS) {
                if (conditions === undefined || !Object.prototype.hasOwnProperty.call(conditions, key)) continue;
                const list = ownValue(conditions, key);
                if (!Array.isArray(list) || !list.every((entry) => typeof entry === 'string' && entry.length > 0)) {
                    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `\`${key}\` is a list of provider names` });
                }
            }
            if (conditions !== undefined && Object.prototype.hasOwnProperty.call(conditions, RECORD_CONDITION_KEY)) {
                const issue = recordConditionIssue(ownValue(conditions, RECORD_CONDITION_KEY));
                if (issue !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [RECORD_CONDITION_KEY], message: issue });
            }
            if (conditions !== undefined && Object.prototype.hasOwnProperty.call(conditions, TRANSITION_CONDITIONS_KEY)) {
                const issue = transitionConditionsIssue(ownValue(conditions, TRANSITION_CONDITIONS_KEY));
                if (issue !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [TRANSITION_CONDITIONS_KEY], message: issue });
            }
        });
