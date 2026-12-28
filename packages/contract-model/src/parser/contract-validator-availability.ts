// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The free times of an entity are DERIVED from its exclusion's `within:` (the hours its interval
 * must lie within), so a grant of `availability` on an entity with none grants nothing, and is refused
 * at publish. Judged over a document at the YAML door and over the contract as it would be stored at
 * every other (`effectiveAvailabilityRefusals`), as the synced-entity pass is. The absence of `within:` is
 * never a diagnostic by itself — most entities have no availability read.
 *
 * The hours are wall-clock in the tenant's zone, so a contract declaring `within` on any entity declares a
 * `timezone`: without one no hours name an instant, every write of that entity would be refused unjudged,
 * and the read could answer nothing. At most one exclusion of an entity declares `within`: the free times
 * of an entity are derived from ONE of them.
 *
 * The same holds for a window limit that counts a `calendar` period: the day, week or month is read
 * on the tenant's wall clock, so the contract declares a `timezone`, or the limit could never name the
 * instant its period began and would refuse every write it runs on. And for an expression that reads the
 * tenant's wall clock (`today()`, `hour(now())`, `datetime(date, time)`): with no zone it is `null`, so a
 * check reading it would never fire and a computed field would hold nothing.
 */
import { ValidationError } from '@zarel-ai/core';
import { parseExpression, tenantZoneReadOf } from '@zarel-ai/expression-core';
import { iterateGrants, RECORD_AVAILABILITY_ACTION, type AuthorizationConfig } from '../domain/types/authorization.js';

export interface AvailabilityShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly fields?: ReadonlyArray<{ readonly name: string; readonly compute?: { readonly expression: string } | null | undefined }> | undefined;
        readonly checks?: ReadonlyArray<{
            readonly name?: string | undefined;
            readonly expression?: string | undefined;
            readonly exclusive?: { readonly within?: unknown } | undefined;
            readonly limit?: { readonly calendar?: string | undefined; readonly max?: string | undefined } | undefined;
            readonly details?: ReadonlyArray<{ readonly expression: string }> | null | undefined;
        }> | undefined;
    }>;
    readonly authorization?: AuthorizationConfig | undefined;
    readonly timezone?: string | null | undefined;
}

/** What an expression reads of the tenant's zone. One that does not parse reads nothing here: the syntax pass refuses it. */
function zoneReadOf(expression: string | undefined): string | undefined {
    if (expression === undefined) return undefined;
    try {
        return tenantZoneReadOf(parseExpression(expression));
    } catch {
        return undefined;
    }
}

/** The expressions of an entity that read the tenant's zone, each named with what it reads. */
function zoneReadsOf(entity: AvailabilityShape['entities'][number]): string[] {
    return [
        ...(entity.fields ?? []).map((field) => ({ site: `Computed field '${entity.name}.${field.name}'`, read: zoneReadOf(field.compute?.expression) })),
        ...(entity.checks ?? []).flatMap((check) => [check.expression, check.limit?.max, ...(check.details ?? []).map((detail) => detail.expression)]
            .map((expression) => ({ site: `Check '${entity.name}.${check.name ?? ''}'`, read: zoneReadOf(expression) }))),
    ].flatMap(({ site, read }) => (read === undefined ? [] : [`${site} reads \`${read}\`, the tenant's wall-clock, and the contract declares no \`timezone\`.`]));
}

/** Every refusal of the availability pass, collected. */
export function availabilityViolations(contract: AvailabilityShape): string[] {
    const withHours = new Set(contract.entities
        .filter((entity) => (entity.checks ?? []).some((check) => check.exclusive?.within !== undefined))
        .map((entity) => entity.name));
    const declaresZone = contract.timezone !== undefined && contract.timezone !== null && contract.timezone !== '';
    const errors: string[] = [];
    for (const entity of contract.entities) {
        const declaring = (entity.checks ?? []).filter((check) => check.exclusive?.within !== undefined).length;
        if (declaring > 1) errors.push(`Entity '${entity.name}' declares \`within\` on ${declaring} exclusions: its free times are derived from one.`);
        if (declaring > 0 && !declaresZone) {
            errors.push(`Entity '${entity.name}' declares \`within\`, hours in the tenant's wall-clock, and the contract declares no \`timezone\`.`);
        }
    }
    for (const entity of contract.entities) {
        for (const check of entity.checks ?? []) {
            if (check.limit?.calendar !== undefined && !declaresZone) {
                errors.push(`Entity '${entity.name}' declares a window limit over a calendar ${check.limit.calendar}, read in the tenant's wall-clock, and the contract declares no \`timezone\`.`);
            }
        }
    }
    if (!declaresZone) errors.push(...contract.entities.flatMap(zoneReadsOf));
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records' || grant.action !== RECORD_AVAILABILITY_ACTION) continue;
        if (!withHours.has(grant.name)) {
            errors.push(`Role '${grant.role}' holds 'availability' on 'records/${grant.name}', and no exclusion of that entity declares \`within\`: its free times are derived from the hours an exclusion states.`);
        }
    }
    return errors;
}

/** {@link availabilityViolations}, thrown as one `ValidationError`: the publish's form. */
export function validateAvailability(contract: AvailabilityShape): void {
    const errors = availabilityViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
