// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';

import { TRANSITION_DELIMITER } from '../domain/types/sub-name-segment.js';

// Slug Schema: Lowercase alphanumeric, underscores, cannot start/end with underscore.
//
// Rejects consecutive `__`, and a trailing `_`, because `__` is the reserved
// delimiter for `transition` sub_name encoding in `contract."semantics/labels"`
// (`<field>__<from>__<to>`). Slugs are used as field names, flow-step names,
// tool names, and other identifiers that may be embedded in a sub_name segment.
// `__` inside one splits it in two; a `_` at its end runs into the delimiter, so
// `status_` + `open` joins as `status___open` and reads back as `status` + `_open`.
// The leading `_` is already refused by the pattern. What a segment
// must be is `isSafeSubNameSegment` (`domain/types/sub-name-segment.ts`); every
// slug satisfies it.
/**
 * The slug character set, as a pattern STRING so it can be compared across the
 * TypeScript↔SQL boundary. The database schema restates it once, on the
 * `contract.profile_name` DOMAIN that both sides of the `channels[].profile` →
 * `treatment.profiles[].name` reference are typed with; a fitness gate pins the
 * two literals to each other so neither language's half can drift alone.
 */
export const SLUG_PATTERN = '^[a-z][a-z0-9_]*$';

/**
 * The width of a slug column, in characters. THE DDL'S NUMBER, restated here because
 * nothing generates TypeScript from the database schema — and pinned to
 * it, character for character, by the fitness gate `slug-column-widths-bind-their-parsers`,
 * which DERIVES its worklist from the DDL rather than restating this table a third time:
 * every column carrying `CHECK (col ~ '^[a-z][a-z0-9_]*$')`, plus the two DOMAINs that
 * carry it, must appear in that gate's map bound to one of these constants.
 *
 * ONE CONSTANT PER COLUMN, not one per distinct value. Four of them are `32` today, and a
 * single shared `NARROW_SLUG_MAX_LENGTH` was the first spelling — until the parity gate
 * reported `ContractEntityName` and `ContractFieldName` as one rule under two names, which
 * is what a shared constant makes them. They are three independent columns that happen to
 * be the same width; an `ALTER` widening one is a change to one of these numbers, and the
 * DDL-derived gate names which.
 *
 * WITHOUT A BOUND HERE, an over-long slug reached Postgres and raised `22001`
 * (`string_data_right_truncation`), which the classifier did not type, so the caller read
 * a 500 for a name one character too long. `classifyDbError` now types `22001` as a
 * client fault, so the floor is a 422 either way; these bounds are what makes it a 400
 * that NAMES THE FIELD, before the write is issued.
 */
export const SLUG_MAX_LENGTH = 64;

/** `contract.entities.name` — `VARCHAR(32)`. @see SLUG_MAX_LENGTH */
export const ENTITY_NAME_MAX_LENGTH = 32;

/** `contract."entities/fields".name` — `VARCHAR(32)`. @see SLUG_MAX_LENGTH */
export const FIELD_NAME_MAX_LENGTH = 32;

/**
 * The CHARACTER rule alone — pattern plus the refusal of `__` and of a trailing `_`, and no length.
 *
 * Every bounded slug schema is built FROM this rather than by adding a second `.max()` to a
 * bounded one. Zod keeps both checks, so `SlugSchema.max(32)` reports TWO `too_big` issues and
 * the renderers join them: one field, one refusal, two different stated maxima — measured as
 * `name: must be at most 64 characters …, name: entity name must be at most 32 characters …`.
 */
export const SlugCharacterRule = z.string()
    .regex(
        new RegExp(SLUG_PATTERN),
        'Must be lowercase, start with a letter, and contain only lowercase letters, digits, and underscores (snake_case)',
    )
    .refine(s => !s.includes(TRANSITION_DELIMITER), {
        message: 'must not contain "__" (reserved for state-transition encoding in contract."semantics/labels")',
    })
    .refine(s => !s.endsWith('_'), {
        message: 'must not end with "_" (it would run into the "__" that joins state-transition names in contract."semantics/labels")',
    });

export const SlugSchema = SlugCharacterRule
    .max(SLUG_MAX_LENGTH, `must be at most ${SLUG_MAX_LENGTH} characters (the width of the column that stores it)`);

/**
 * An ENTITY name, and every reference to one. `contract.entities.name` is `VARCHAR(32)`,
 * narrower than the slug default, and so is every column that stores a reference to an
 * entity name (`"entities/fields".entity_name`, `actions.entity_name`,
 * `capabilities.entity`, `events.entity`, `"authorization/records/policies".entity_name`,
 * `"entities/fields/transitions".entity_name`).
 *
 * A REFERENCE TAKES THE SCHEMA OF ITS TARGET, which is the rule
 * `profile-channel-vocabulary` was written for: a reference judged by a looser schema than
 * its definition can name something the definition cannot express, and the two sides drift
 * without either looking wrong on its own.
 */
export const EntityNameSchema = SlugCharacterRule
    .max(ENTITY_NAME_MAX_LENGTH, `entity name must be at most ${ENTITY_NAME_MAX_LENGTH} characters (the width of contract.entities.name)`);

/**
 * A FIELD name, and every reference to one — `contract."entities/fields".name` is
 * `VARCHAR(32)`, as are `entities.display_field`, `"entities/fields".display_field`,
 * `"entities/fields".references` and `"entities/fields/transitions".field_name`.
 * Same construction and same reason as {@link EntityNameSchema}.
 */
export const FieldNameSchema = SlugCharacterRule
    .max(FIELD_NAME_MAX_LENGTH, `field name must be at most ${FIELD_NAME_MAX_LENGTH} characters (the width of contract."entities/fields".name)`);
