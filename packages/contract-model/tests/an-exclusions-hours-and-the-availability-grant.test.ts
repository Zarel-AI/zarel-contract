// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An exclusion declares the hours its interval lies within (`exclusive.within`), and the free
 * times they derive are granted by `availability`, a grant of its own. The shape of `within` is the
 * schema's; what its names may name is the publish's (`exclusionHoursFaults`, in the expression engine);
 * a grant of `availability` on an entity with no hours is refused here, through `ContractParser.parse`,
 * the door every publish goes through, and over the stored shape.
 */
import { stringify } from 'yaml';
import { CheckSchema as RawCheckSchema, parseWithinMatchValue, withinResourceKey, withinWeekdayKey } from '../src/parser/entity-schemas';
import { ContractParser } from '../src/parser/contract-parser';
import { availabilityViolations } from '../src/parser/contract-validator-availability';
import { pseudoRoleRefusal } from '../src/parser/authorization-schemas';

/** A check's kind is named: these tests write a bare `limit:` / `exclusive:` block, so the kind is added to what they parse. */
const kinded = (c: unknown): object => ({ kind: typeof c === 'object' && c !== null && 'limit' in c ? 'limit' : typeof c === 'object' && c !== null && 'exclusive' in c ? 'exclusive' : 'guard', ...(c as object) });
const CheckSchema = {
    parse: (c: unknown): ReturnType<typeof RawCheckSchema.parse> => RawCheckSchema.parse(kinded(c)),
    safeParse: (c: unknown): ReturnType<typeof RawCheckSchema.safeParse> => RawCheckSchema.safeParse(kinded(c)),
};


const WITHIN = { entity: 'working_hours', match: [{ field: 'professional', is: 'professional' }, { field: 'weekday', is: 'weekday(starts_at)' }], from: 'opens_at', to: 'closes_at' };
const EXCLUSIVE = { over: 'professional', from: 'starts_at', to: 'starts_at + session_length', within: WITHIN };
const CHECK = { name: 'no_double_booking', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], exclusive: EXCLUSIVE, message: 'slot_unavailable' };

const refusals = (input: unknown): string[] => {
    const parsed = CheckSchema.safeParse(input);
    return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

/** What a trigger parses to: the verb itself (`{ verb: create }` is the spelling a contract writes). */
const PARSED_ON = ['create', 'update'];

describe('an exclusion\'s `within`', () => {
    it('parses whole and round-trips with its exclusion', () => {
        expect(CheckSchema.parse(CHECK)).toEqual({ ...CHECK, on: PARSED_ON });
    });

    it('is optional: an exclusion without hours stays one', () => {
        const { within: _within, ...bare } = EXCLUSIVE;
        expect(CheckSchema.parse({ ...CHECK, exclusive: bare })).toEqual({ ...CHECK, on: PARSED_ON, exclusive: bare });
    });

    it.each([
        ['an unknown key', { ...WITHIN, tz: 'UTC' }, /^exclusive\.within: /],
        ['no entity', { ...WITHIN, entity: undefined }, /^exclusive\.within\.entity: /],
        ['an empty match', { ...WITHIN, match: [] }, /^exclusive\.within\.match: match names at least the resource/],
        ['a match value that is a call but not weekday', { ...WITHIN, match: [{ field: 'professional', is: 'professional' }, { field: 'weekday', is: 'day(starts_at)' }] }, /^exclusive\.within\.match\.1\.is: a match value is a field/],
        ['a match value that is an expression', { ...WITHIN, match: [{ field: 'professional', is: 'professional + 1' }] }, /^exclusive\.within\.match\.0\.is: /],
        ['no from', { ...WITHIN, from: undefined }, /^exclusive\.within\.from: /],
        ['no to', { ...WITHIN, to: undefined }, /^exclusive\.within\.to: /],
    ])('refuses %s', (_why, within, message) => {
        const issues = refusals({ ...CHECK, exclusive: { ...EXCLUSIVE, within } });
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatch(message);
    });
});

describe('the match vocabulary', () => {
    it('reads a field, or the weekday of a field, and nothing else', () => {
        expect(parseWithinMatchValue('professional')).toEqual({ kind: 'field', field: 'professional' });
        expect(parseWithinMatchValue('weekday(starts_at)')).toEqual({ kind: 'weekday', field: 'starts_at' });
        expect(parseWithinMatchValue('weekday(a.b)')).toBeNull();
        expect(parseWithinMatchValue('month(starts_at)')).toBeNull();
    });

    it('names the resource key and the weekday key of a match', () => {
        expect(withinResourceKey(WITHIN.match)).toBe('professional');
        expect(withinWeekdayKey(WITHIN.match)).toBe('weekday');
        expect(withinWeekdayKey([{ field: 'professional', is: 'professional' }])).toBeUndefined();
    });
});

interface Overrides {
    readonly within?: boolean;
    readonly authorization?: ReadonlyArray<Record<string, unknown>>;
}

const document = ({ within = true, authorization }: Overrides = {}): string => stringify({
    spec_version: '1.0',
    metadata: { name: 'availability_test' },
    roles: [{ name: 'receptionist' }],
    entities: [
        { name: 'professionals', fields: [{ name: 'name', type: 'string' }] },
        {
            name: 'working_hours',
            fields: [
                { name: 'professional', type: 'reference', references: 'professionals' },
                { name: 'weekday', type: 'number' },
                { name: 'opens_at', type: 'time' },
                { name: 'closes_at', type: 'time' },
            ],
        },
        {
            name: 'appointments',
            checks: [{ kind: 'exclusive', ...CHECK, exclusive: within ? EXCLUSIVE : { over: 'professional', from: 'starts_at', to: 'starts_at + session_length' } }],
            fields: [
                { name: 'professional', type: 'reference', references: 'professionals' },
                { name: 'starts_at', type: 'datetime' },
                { name: 'session_length', type: 'duration' },
            ],
        },
    ],
    timezone: 'America/Argentina/Buenos_Aires',
    authorization: authorization ?? [{ role: 'public', grants: [{ on: 'records/appointments', actions: [{ availability: {} }] }] }],
});

const refusalOf = (overrides: Overrides): string => {
    try {
        ContractParser.parse(document(overrides));
    } catch (error) {
        return JSON.stringify((error as { errors?: unknown }).errors) ?? (error as Error).message;
    }
    throw new Error('it published');
};

describe('a grant of `availability`', () => {
    it('CONTROL: publishes on an entity whose exclusion declares its hours, to `public` as to a role', () => {
        expect(() => ContractParser.parse(document())).not.toThrow();
        expect(() => ContractParser.parse(document({ authorization: [{ role: 'receptionist', grants: [{ on: 'records/appointments', actions: [{ availability: {} }, { read: { fields: { kind: 'all' } } }] }] }] }))).not.toThrow();
    });

    it('is refused on an entity whose exclusion declares no hours, naming why', () => {
        const refusal = refusalOf({ within: false });
        expect(refusal).toContain('holds \'availability\' on \'records/appointments\'');
        expect(refusal).toContain('declares `within`');
    });

    it('is refused on an entity that declares no exclusion at all', () => {
        expect(refusalOf({ authorization: [{ role: 'public', grants: [{ on: 'records/professionals', actions: [{ availability: {} }] }] }] }))
            .toContain('\'records/professionals\'');
    });

    it('takes no `fields` and no `when`: it answers intervals, and no row\'s field', () => {
        expect(refusalOf({ authorization: [{ role: 'public', grants: [{ on: 'records/appointments', actions: [{ availability: { fields: { kind: 'only', only: [{ field: 'starts_at' }] } } }] }] }] }))
            .toMatch(/is not applicable to .{1,3}availability/);
        expect(refusalOf({ authorization: [{ role: 'public', grants: [{ on: 'records/appointments', actions: [{ availability: { when: 'owner' } }] }] }] }))
            .toMatch(/is not applicable to .{1,3}availability/);
    });

    it('is refused to `owner`, which scopes nothing here, and open to `public`', () => {
        expect(pseudoRoleRefusal('records', 'availability', 'owner', 'records/court')).toMatch(/no one's/);
        expect(pseudoRoleRefusal('records', 'availability', 'public', 'records/court')).toBeUndefined();
    });

    it('is refused to a contract with hours and no timezone: the hours would name no instant', () => {
        const stored = { entities: [{ name: 'appointments', checks: [{ exclusive: EXCLUSIVE }] }], authorization: [] };
        expect(availabilityViolations(stored as never).join()).toContain('declares no `timezone`');
        expect(availabilityViolations({ ...stored, timezone: 'UTC' } as never)).toEqual([]);
    });

    it('is refused to an entity whose free times would be derived from two exclusions', () => {
        const two = { entities: [{ name: 'appointments', checks: [{ exclusive: EXCLUSIVE }, { exclusive: EXCLUSIVE }] }], authorization: [], timezone: 'UTC' };
        expect(availabilityViolations(two as never).join()).toContain('declares `within` on 2 exclusions');
    });

    it('is judged again over the stored shape: dropping the hours of an exclusion leaves the grant refused', () => {
        const stored = {
            entities: [{ name: 'appointments', checks: [{ exclusive: { over: 'professional', from: 'starts_at', to: 'ends_at' } }] }],
            authorization: [{ role: 'public', grants: [{ on: 'records/appointments', actions: [{ availability: {} }] }] }],
        };
        expect(availabilityViolations(stored as never)).toHaveLength(1);
        expect(availabilityViolations({ ...stored, timezone: 'UTC', entities: [{ name: 'appointments', checks: [{ exclusive: { ...EXCLUSIVE } }] }] } as never)).toEqual([]);
    });
});

describe('a window limit over a calendar period needs the contract\'s timezone', () => {
    const entities = [{ name: 'contacts', checks: [{ limit: { calendar: 'week' } }] }, { name: 'plain', checks: [{ limit: {} }] }];

    it('is refused without a timezone, naming the entity', () => {
        expect(availabilityViolations({ entities })).toEqual([expect.stringMatching(/^Entity 'contacts' declares a window limit over a calendar week.*no `timezone`/)]);
    });

    it('passes with one', () => {
        expect(availabilityViolations({ entities, timezone: 'America/Bogota' })).toEqual([]);
    });
});

describe('an expression that reads the tenant\'s wall clock', () => {
    const shape = (expression: string, timezone?: string): Parameters<typeof availabilityViolations>[0] => ({
        entities: [{ name: 'visits', checks: [{ name: 'not_past', expression }] }], ...(timezone === undefined ? {} : { timezone }),
    });

    it.each([
        ['first_day < today()', 'today()'],
        ['hour(now()) < 8 or closed', 'hour(now())'],
        ['starts_at < datetime(day, time(9, 0, 0))', 'datetime(…)'],
    ])('is refused with no `timezone`, naming what reads it: %s', (expression, read) => {
        expect(availabilityViolations(shape(expression))).toEqual([expect.stringContaining(`Check 'visits.not_past' reads \`${read}\``)]);
        expect(availabilityViolations(shape(expression, 'UTC'))).toEqual([]);
    });

    it('is refused in a window limit\'s bound and in a check\'s details', () => {
        const refused = (check: Record<string, unknown>): string[] => availabilityViolations({ entities: [{ name: 'visits', checks: [{ name: 'c', ...check }] }] } as never);
        expect(refused({ limit: { max: 'hour(now()) < 12 ? 5 : 10' } })).toEqual([expect.stringContaining('reads `hour(now())`')]);
        expect(refused({ expression: 'closed', details: [{ expression: 'today()' }] })).toEqual([expect.stringContaining('reads `today()`')]);
    });

    it('is refused in a computed field too', () => {
        expect(availabilityViolations({ entities: [{ name: 'visits', fields: [{ name: 'at', compute: { expression: 'datetime(day, hour)' } }] }] }))
            .toEqual([expect.stringContaining('Computed field \'visits.at\'')]);
        expect(availabilityViolations({ entities: [{ name: 'visits', fields: [{ name: 'is_due', compute: { expression: 'due < as_of' } }] }] }))
            .toEqual([expect.stringContaining('Computed field \'visits.is_due\' reads `as_of`')]);
    });

    it.each(['starts_at < now()', 'hour(now(tz)) < 8', 'due < today(tz)', 'year(day) == 2030'])('needs none when it reads an instant, a named zone or a date: %s', (expression) => {
        expect(availabilityViolations(shape(expression))).toEqual([]);
    });
});
