// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The judgement of an exclusion's `within:`, the hours its interval must lie within: ONE function
 * over the whole contract, called by the publish path, so the runtime reads only a declaration this
 * judged. A malformed one is refused at publish; nothing here recognises a free-form check.
 */
import { parseWithinMatchValue } from '@zarel-ai/contract-model/parser/entity-schemas.js';
import type { DocExclusion } from './expression-site-table.js';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';

/** Why `field` of `entity` cannot be read as a stored column by SQL, or `null` when it can. */
function notStored(field: ValidatableField, entity: ValidatableEntity): string | null {
    if (field.personal === true) return `'${entity.name}.${field.name}' is personal — sealed outside the record's data`;
    if (field.compute?.strategy === 'read') return `'${entity.name}.${field.name}' is computed when a record is read — never stored`;
    return null;
}

/** Every reason the `within:` of `exclusion` (on `owner`) is refused, judged over all of the contract's entities. */
export function exclusionHoursFaults(
    exclusion: DocExclusion,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): string[] {
    const { within } = exclusion;
    if (within === undefined) return [];
    const hours = allEntities.find(e => e.name === within.entity);
    if (hours === undefined) return [`within names the entity '${within.entity}', which the contract does not declare`];
    if (hours.name === owner.name) return [`within names '${owner.name}' itself: the hours are another entity's rows`];
    const faults: string[] = [];
    const hoursField = (key: string, name: string): ValidatableField | null => {
        const field = hours.fields.find(f => f.name === name);
        if (field === undefined) {
            faults.push(`within ${key} names '${name}', which is not a field of '${hours.name}'`);
            return null;
        }
        const unstored = notStored(field, hours);
        if (unstored !== null) {
            faults.push(`within ${key} names ${unstored}: no stored row can be read on it`);
            return null;
        }
        return field;
    };
    for (const key of ['from', 'to'] as const) {
        const field = hoursField(key, within[key]);
        if (field !== null && field.type !== 'time') {
            faults.push(`within ${key} names '${hours.name}.${field.name}', a '${field.type}' field: it must be a 'time' field, the wall-clock a stretch ${key === 'from' ? 'opens' : 'closes'} at`);
        }
    }
    if (within.from === within.to) faults.push(`within from and to name the same field '${within.from}': a stretch opens and closes at different fields`);
    const resource: string[] = [];
    const days: string[] = [];
    for (const { field: key, is: text } of within.match) {
        const value = parseWithinMatchValue(text);
        const field = hoursField(`match key '${key}'`, key);
        if (value === null) {
            faults.push(`within match '${key}: ${text}' is neither a field of '${owner.name}' nor weekday(<a field of it>)`);
            continue;
        }
        if (value.kind === 'field') {
            // The availability read is asked for one resource and a window, so the one own field a row can be
            // matched on is the resource the exclusion is over; any other value has no source in that question.
            if (value.field !== exclusion.over) {
                faults.push(`within match '${key}: ${text}' names '${value.field}': a row is matched on the exclusion's own 'over' field '${exclusion.over}', or on weekday(${exclusion.from})`);
                continue;
            }
            resource.push(key);
            const over = owner.fields.find(f => f.name === exclusion.over);
            if (field !== null && over?.references !== undefined && (field.type !== 'reference' || field.references !== over.references)) {
                faults.push(`within match key '${key}' is '${hours.name}.${field.name}', a '${field.type}${field.references === undefined ? '' : ` of ${field.references}`}' field: it must be a reference to '${over.references}', as '${owner.name}.${exclusion.over}' is`);
            }
        } else {
            if (value.field !== exclusion.from) {
                faults.push(`within match '${key}: ${text}' names '${value.field}': the day is the weekday of the exclusion's from field '${exclusion.from}'`);
                continue;
            }
            days.push(key);
            if (field !== null && field.type !== 'number') {
                faults.push(`within match key '${key}' is '${hours.name}.${field.name}', a '${field.type}' field: it must be a 'number' field holding the weekday, 1 = Monday … 7 = Sunday`);
            }
        }
    }
    if (resource.length === 0) faults.push(`within match names no row of the resource: one key must be matched to '${exclusion.over}', so that a row is this resource's`);
    if (resource.length > 1) faults.push(`within match names the resource under ${resource.length} keys (${resource.join(', ')}): one key holds it`);
    if (days.length > 1) faults.push(`within match names the weekday under ${days.length} keys (${days.join(', ')}): one key holds it`);
    return faults;
}
