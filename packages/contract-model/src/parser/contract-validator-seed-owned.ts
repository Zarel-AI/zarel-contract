// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An entity that declares `seed_owned` belongs to the tenant's data file. A restore of the file
 * writes each of its rows to what the file states, so a row changes by a reviewed change to the file
 * and nothing else: a role that could write one at runtime would write a value the next restore
 * overwrites. Judged over a document at the YAML door and over the contract as it would be stored at
 * every other, as the synced-entity pass is.
 *
 * A row's value moves without a transition when the file moves it, so a field the state machine
 * governs has no place on one. Nobody is there to answer a `confirm` check when a deploy restores the
 * file, and a `binding` binds what an actor writes, which a file has no actor for: a restore could
 * honour neither, so publish refuses both, and a `strategy: write` computed field, which would write
 * over a value the file states. A mirror's truth is its external system's, never the
 * file's, so an entity cannot be both.
 */
import { ValidationError } from '@zarel-ai/core';
import { iterateGrants, RECORD_WRITE_ACTIONS, type AuthorizationConfig } from '../domain/types/authorization.js';
import { asksAHuman } from './approval-schemas.js';

export interface SeedOwnedEntityShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly seed_owned?: boolean | undefined;
        readonly sync?: unknown;
        readonly checks?: ReadonlyArray<{ readonly name: string; readonly approved_by?: 'nobody' | 'actor' | 'others' | undefined }> | undefined;
        readonly fields: ReadonlyArray<{ readonly name: string; readonly transitions?: unknown; readonly binding?: unknown; readonly compute?: { readonly strategy?: string } | null | undefined }>;
    }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

/** Every refusal of the seed-owned pass, collected. */
export function seedOwnedEntityViolations(contract: SeedOwnedEntityShape): string[] {
    const errors: string[] = [];
    const owned = new Set<string>();
    for (const entity of contract.entities) {
        if (entity.seed_owned !== true) continue;
        owned.add(entity.name);
        const origin = `Entity '${entity.name}' declares seed_owned`;
        if (entity.name === 'users') {
            errors.push(`${origin}: 'users' holds the people who sign in, which the tenant manages at runtime.`);
        }
        if (entity.sync !== undefined) {
            errors.push(`${origin} and sync: a mirror's truth is its external system's, and a seed-owned row's is the data file's.`);
        }
        for (const field of entity.fields) {
            if (Array.isArray(field.transitions) && field.transitions.length > 0) {
                errors.push(`${origin}, and its field '${field.name}' declares transitions: a restore moves a seed-owned value without one.`);
            }
            if (field.binding !== undefined && field.binding !== null) {
                errors.push(`${origin}, and its field '${field.name}' declares a binding: a restore writes what the file states, and has no actor to bind.`);
            }
            if (field.compute?.strategy === 'write') {
                errors.push(`${origin}, and its field '${field.name}' is a \`strategy: write\` computed field: the file states every value it owns, and a value written over it would differ from the file at every restore.`);
            }
        }
        for (const check of entity.checks ?? []) {
            if (asksAHuman(check)) {
                errors.push(`${origin}, and its check '${check.name}' asks a human (a \`confirmation\` or an \`approval\`): no one is there to answer it when a deploy restores the file.`);
            }
        }
    }
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records') continue;
        if (owned.has(grant.name) && RECORD_WRITE_ACTIONS.has(grant.action)) {
            errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}', a seed-owned entity whose rows only a restore of the tenant's data file writes.`);
        }
    }
    return errors;
}

/** {@link seedOwnedEntityViolations}, thrown as one `ValidationError`: the publish's form. */
export function validateSeedOwnedEntities(contract: SeedOwnedEntityShape): void {
    const errors = seedOwnedEntityViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
