// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * gen:producer-ddl — the generator half of the `@gen:producer` marker in `docker/schema/0019-evidence-events.sql`
 * (spec 20261216-200929-contract-provenance, R2).
 *
 * Which tables carry a `producer` column, and which inherit their parent row's, is the declaration-kind catalog's
 * fact (`producers`, `childTables`, `producerFrom`); what each producer may do is the producer rule. The DDL that
 * enforces both in the database is rendered from them here, so it has no source of its own:
 *
 * - on every table holding a producer, the insert trigger that sets it from the writer's identity and the update
 *   trigger that refuses to move it;
 * - `contract.za_refuse_tenant_plane_write`, the trigger that REFUSES, loudly (`ZA017`), a tenant-plane write of a row
 *   another producer produced, or of a row that depends on one: a refused write is never read as an absent row;
 * - the RESTRICTIVE policies, the second wall: the tenant plane (`zarel_contract`, `zarel_contract_worker`, `zarel_app`)
 *   inserts and updates `tenant` rows only (`WITH CHECK`, which raises), and `zarel_capability` reaches `capability`
 *   rows only;
 * - on every child table of such a kind, and every kind that inherits its producer, the same trigger and policies
 *   asking the parent row;
 * - on every table holding `parent` rows and every kind inheriting from one, the RESTRICTIVE policies that bound the
 *   parent's door (`zarel_platform`) to the rows it lent (R6).
 *
 * **Why the policies name no `USING`, and DELETE has one for the purge's role alone.** A restrictive `USING` takes a
 * row out of the statement's scope before any row trigger runs, so the trigger never sees it and the write answers zero
 * rows, no error: the silent refusal a reader can only tell from absence by reading the row again. `WITH CHECK` raises
 * instead, so it stays; a DELETE has no `WITH CHECK`, so for `zarel_contract` and `zarel_app` the trigger alone refuses
 * it, loudly.
 *
 * **The purge.** `zarel_contract_worker` deletes every row of a tenant being purged, whoever produced it (a capability's
 * stub dies with its tenant), and only of one: the platform authorized the tenant's `purge_contract` phase
 * (`runtime.za_plane_purge_is_authorized(tenant, 'contract')`, the one reader of it, of 0018, which the worker may execute). Outside a purge the worker is refused
 * as every tenant-plane writer is, by the trigger, and by a DELETE policy bound to it alone as the second wall: its
 * jobs are not interactive, so a refusal it meets as zero rows is read by the purge's own count of what remains.
 *
 * It replaced a `DO` loop over `information_schema` (the column's presence was the source) and a hand-written
 * `VALUES` list of children (a second source), which four gates held equal to the catalog. The column itself, with
 * its CHECK over the allowed producers, is declared in its table's `CREATE TABLE`, where the schema's column
 * census reads it; `producer-ddl-codegen-consistency` holds those to the catalog too.
 *
 * Pure string rendering over the kinds it is handed: the consistency test injects a phantom kind to falsify the
 * gate, which a module reaching for the real catalog could not support.
 */

import type { DeclarationKind } from '../parser/declaration-kinds.js';
import { closesDependents, holdsProducer, producersWhere, writableBy, type Producer } from '../domain/provenance/producer-rule.js';

export const PRODUCER_DDL_BEGIN = '-- @gen:producer:begin';
export const PRODUCER_DDL_END = '-- @gen:producer:end';

/** The tenant plane's PG roles: the writers of `tenant` rows, and of nothing else on a producer table. */
export const TENANT_PLANE_ROLES = ['zarel_contract', 'zarel_contract_worker', 'zarel_app'] as const;

/** The capability layer's PG role: the writer of `capability` rows. */
export const CAPABILITY_ROLE = 'zarel_capability';

/** The platform's PG role: with the producer door's mark set, the writer of `parent` rows (R6). */
export const PLATFORM_ROLE = 'zarel_platform';

/** The tenant-plane role that purges a tenant: its DELETE reaches every producer's row of a tenant being purged. */
export const PURGE_ROLE = 'zarel_contract_worker';

/** Whether a tenant's contract plane is authorized to purge: of 0018, read by every guard admitting the purge. */
const purgeAuthorized = (tenant: string): string => `runtime.za_plane_purge_is_authorized(${tenant}, 'contract')`;

/** The trigger function that refuses a tenant-plane write of another producer's row, rendered in the block. */
export const REFUSE_FUNCTION = 'contract.za_refuse_tenant_plane_write';

/** `contract.entities/fields` → `contract."entities/fields"`. */
export function quoteTable(table: string): string {
    const dot = table.indexOf('.');
    if (dot === -1) throw new Error(`Catalog table '${table}' is not schema-qualified.`);
    return `${table.slice(0, dot)}."${table.slice(dot + 1)}"`;
}

/** The bare table name a policy expression names a row of, quoted. */
function rowName(table: string): string {
    return `"${table.slice(table.indexOf('.') + 1)}"`;
}

function sqlList(values: readonly string[]): string {
    return values.map((value) => `'${value}'`).join(', ');
}

/**
 * The RESTRICTIVE policies of the tenant plane on one table: `WITH CHECK` on INSERT and UPDATE, which raises, and no
 * `USING`, which would take the row out of scope before the trigger could refuse it (see above). DELETE has a policy
 * bound to the purge's role alone: the rule's rows, or any row of a tenant being purged.
 */
function restrictive(name: string, table: string, roles: readonly string[], predicate: string): string[] {
    const quoted = quoteTable(table);
    return [
        `DROP POLICY IF EXISTS ${name}_insert ON ${quoted};`,
        `CREATE POLICY ${name}_insert ON ${quoted} AS RESTRICTIVE FOR INSERT TO ${roles.join(', ')} WITH CHECK (${predicate});`,
        `DROP POLICY IF EXISTS ${name}_update ON ${quoted};`,
        `CREATE POLICY ${name}_update ON ${quoted} AS RESTRICTIVE FOR UPDATE TO ${roles.join(', ')} USING (true) WITH CHECK (${predicate});`,
        `DROP POLICY IF EXISTS ${name}_delete ON ${quoted};`,
        `CREATE POLICY ${name}_delete ON ${quoted} AS RESTRICTIVE FOR DELETE TO ${PURGE_ROLE} USING ((${predicate}) OR ${purgeAuthorized('tenant_name')});`,
    ];
}

/**
 * The policies that bound the parent's door to what it lends (R6): on a table holding `parent` rows, and on every kind
 * inheriting its producer from one, the platform inserts only rows the parent produced (`WITH CHECK`, which raises), and
 * updates and deletes only rows the parent ALREADY produced (`USING`), so an update cannot take a tenant's row and move it
 * under a lent declaration: `WITH CHECK` alone judges only the new row, and a tenant's grant re-pointed at a lent service
 * passed it. The platform writes no other row of these tables: the owner seed reaches none of them.
 */
function parentDoor(table: string, predicate: string): string[] {
    const quoted = quoteTable(table);
    return [
        `DROP POLICY IF EXISTS parent_door_insert ON ${quoted};`,
        `CREATE POLICY parent_door_insert ON ${quoted} AS RESTRICTIVE FOR INSERT TO ${PLATFORM_ROLE} WITH CHECK (${predicate});`,
        `DROP POLICY IF EXISTS parent_door_update ON ${quoted};`,
        `CREATE POLICY parent_door_update ON ${quoted} AS RESTRICTIVE FOR UPDATE TO ${PLATFORM_ROLE} USING (${predicate}) WITH CHECK (${predicate});`,
        `DROP POLICY IF EXISTS parent_door_delete ON ${quoted};`,
        `CREATE POLICY parent_door_delete ON ${quoted} AS RESTRICTIVE FOR DELETE TO ${PLATFORM_ROLE} USING (${predicate});`,
    ];
}

/** The producers the parent's door writes: those whose rule names it their writer. */
const LENT = producersWhere((producer) => writableBy(producer, 'parent_door'));

/**
 * The refusing trigger on one table. Its arguments are the producers that close the row (`closing`), and, for a row
 * that depends on another table's declaration, where that declaration is: its table, its name column, the column of
 * this row naming it, and the `when` narrowing a polymorphic table to the rows that depend on it.
 */
function refusingTrigger(table: string, verbs: string, args: readonly string[]): string {
    const quoted = quoteTable(table);
    return `CREATE OR REPLACE TRIGGER trg_za_refuse_tenant_plane_write BEFORE ${verbs} ON ${quoted} FOR EACH ROW EXECUTE FUNCTION ${REFUSE_FUNCTION}(${args.map((arg) => `'${arg}'`).join(', ')});`;
}

/** The function the refusing triggers call, rendered with the roles it binds. */
function refuseFunction(): string[] {
    return [
        `CREATE OR REPLACE FUNCTION ${REFUSE_FUNCTION}()`,
        'RETURNS trigger AS $$',
        'DECLARE',
        '    closing text[] := string_to_array(TG_ARGV[0], \',\');',
        '    subjects jsonb[];',
        '    subject jsonb;',
        '    produced text;',
        '    named text;',
        'BEGIN',
        `    IF TG_OP = 'DELETE' AND current_user = '${PURGE_ROLE}' THEN`,
        `        IF ${purgeAuthorized('OLD.tenant_name')} THEN RETURN OLD; END IF;`,
        '    END IF;',
        `    IF NOT (current_user IN (${sqlList(TENANT_PLANE_ROLES)})) THEN`,
        '        IF TG_OP = \'DELETE\' THEN RETURN OLD; END IF;',
        '        RETURN NEW;',
        '    END IF;',
        '    IF TG_OP = \'INSERT\' THEN subjects := ARRAY[to_jsonb(NEW)];',
        '    ELSIF TG_OP = \'UPDATE\' THEN subjects := ARRAY[to_jsonb(OLD), to_jsonb(NEW)];',
        '    ELSE subjects := ARRAY[to_jsonb(OLD)];',
        '    END IF;',
        '    FOREACH subject IN ARRAY subjects LOOP',
        '        IF TG_NARGS = 1 THEN',
        '            produced := subject ->> \'producer\';',
        '            named := subject ->> \'name\';',
        '        ELSE',
        '            CONTINUE WHEN TG_NARGS = 6 AND (subject ->> TG_ARGV[4]) IS DISTINCT FROM TG_ARGV[5];',
        '            named := subject ->> TG_ARGV[3];',
        '            EXECUTE format(\'SELECT producer FROM %s WHERE tenant_name = $1 AND %I = $2\', TG_ARGV[1], TG_ARGV[2])',
        '                INTO produced USING subject ->> \'tenant_name\', named;',
        '        END IF;',
        '        IF produced = ANY(closing) THEN',
        '            RAISE EXCEPTION USING',
        '                ERRCODE = \'ZA017\',',
        '                DETAIL = json_build_object(\'table\', TG_TABLE_SCHEMA || \'.\' || TG_TABLE_NAME, \'producer\', produced, \'name\', named)::text,',
        '                MESSAGE = \'produced_elsewhere: \' || TG_TABLE_SCHEMA || \'.\' || TG_TABLE_NAME || \' of \' || named || \' is the \' || produced || \'\'\'s, written only by it\';',
        '        END IF;',
        '    END LOOP;',
        '    IF TG_OP = \'DELETE\' THEN RETURN OLD; END IF;',
        '    RETURN NEW;',
        'END;',
        '$$ LANGUAGE plpgsql;',
    ];
}

/** The producers of a parent kind a dependent row is refused under: the rule's `closesDependents`. */
function closingProducers(parent: DeclarationKind, relation: 'child' | 'inheriting'): readonly Producer[] {
    const admitted = parent.producers;
    if (admitted === undefined) throw new Error(`Declaration kind '${parent.kind}' holds no producer to inherit.`);
    return producersWhere((producer) => admitted.includes(producer) && closesDependents(producer, relation));
}

/** The parent kind's own name column: the last of its identity, after the tenant. */
/** The function a write of a declaration clears another producer's tombstone of its name with. */
const CLEAR_FUNCTION = 'contract.za_clear_foreign_tombstone';

/**
 * A removed declaration is a tombstone that still holds its key, and a row's producer never moves, so a tombstone of
 * another producer than the writer's could never be revived: the name was nobody's and nobody could declare it (the
 * T068 code review). Between the two producers that declare for ONE tenant, the tenant and its parent, a write clears
 * such a tombstone first, so the write creates its own row in its place; the tombstone's history stays in the audit
 * mirror. A tombstone of the writer's own producer is left for the write to revive, a live row of another producer
 * still holds its name, and a name the product removed (`capability`, `platform`) stays the product's, reserved for
 * its return, as a removed role of the platform's keeps its name. Attached only to a kind both of them declare. Fires after `trg_set_producer_on_insert`
 * (triggers fire in name order), so `NEW.producer` is the writer's. `SECURITY DEFINER`, because the writer's plane may
 * not delete another producer's row: outside RLS, it scopes on the row's own `tenant_name`.
 */
function clearFunction(oneTenants: readonly Producer[]): string[] {
    return [
        `CREATE OR REPLACE FUNCTION ${CLEAR_FUNCTION}()`,
        'RETURNS trigger AS $$',
        'BEGIN',
        `    IF NEW.producer NOT IN (${sqlList(oneTenants)}) THEN`,
        '        RETURN NEW;',
        '    END IF;',
        `    EXECUTE pg_catalog.format('DELETE FROM %I.%I WHERE tenant_name = $1 AND %I = $2 AND deleted_at IS NOT NULL AND producer IS DISTINCT FROM $3 AND producer IN (${sqlList(oneTenants).replace(/'/g, '\'\'')})', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_ARGV[0])`,
        '        USING NEW.tenant_name, pg_catalog.to_jsonb(NEW) ->> TG_ARGV[0], NEW.producer;',
        '    RETURN NEW;',
        'END;',
        '$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;',
    ];
}

function parentNameOf(parent: DeclarationKind): string {
    const name = parent.identity[parent.identity.length - 1];
    if (name === undefined) throw new Error(`Declaration kind '${parent.kind}' names no identity column for its dependents to ask.`);
    return name;
}

/** Whether the dependent row's parent row is one of `producers`'. */
function parentIsOf(
    dependent: string,
    parent: DeclarationKind,
    nameColumn: string,
    producers: readonly Producer[],
    when: Readonly<Record<string, string>> | undefined,
): string {
    const row = rowName(dependent);
    const parentName = parentNameOf(parent);
    const narrowed = Object.entries(when ?? {}).map(([column, value]) => ` AND ${row}.${column} = '${value}'`).join('');
    return `EXISTS (SELECT 1 FROM ${quoteTable(parent.table)} parent WHERE parent.tenant_name = ${row}.tenant_name`
        + ` AND parent.${parentName} = ${row}.${nameColumn}${narrowed}`
        + ` AND parent.producer IN (${sqlList(producers)}))`;
}

/** Whether the dependent row's parent row is none of the closing producers': the tenant plane's predicate. */
function parentPredicate(
    dependent: string,
    parent: DeclarationKind,
    nameColumn: string,
    closing: readonly Producer[],
    when: Readonly<Record<string, string>> | undefined,
): string {
    return `NOT ${parentIsOf(dependent, parent, nameColumn, closing, when)}`;
}

/**
 * The block between the markers, rendered from the kinds it is handed. Sorted by table so a diff means a kind
 * changed, never that two entries swapped places in the catalog.
 */
export function renderProducerDdl(kinds: readonly DeclarationKind[]): readonly string[] {
    const holders = kinds.filter(holdsProducer)
        .slice().sort((a, b) => a.table.localeCompare(b.table));
    if (holders.length === 0) {
        throw new Error('No kind in the catalog holds a producer: every row would read as the tenant\'s and nothing would guard the rest.');
    }
    const lines: string[] = [...refuseFunction(), ...clearFunction(['tenant', ...LENT])];
    for (const kind of holders) {
        const quoted = quoteTable(kind.table);
        const closing = producersWhere((producer) => kind.producers.includes(producer) && !writableBy(producer, 'contract_plane'));
        const own = producersWhere((producer) => kind.producers.includes(producer) && writableBy(producer, 'contract_plane'));
        lines.push(
            `CREATE OR REPLACE TRIGGER trg_set_producer_on_insert BEFORE INSERT ON ${quoted} FOR EACH ROW EXECUTE FUNCTION contract.set_producer_on_insert();`,
            `CREATE OR REPLACE TRIGGER trg_freeze_producer_on_update BEFORE UPDATE ON ${quoted} FOR EACH ROW EXECUTE FUNCTION contract.freeze_producer_on_update();`,
            refusingTrigger(kind.table, 'UPDATE OR DELETE', [closing.join(',')]),
            ...restrictive('producer_tenant_plane', kind.table, TENANT_PLANE_ROLES, `producer IN (${sqlList(own)})`),
        );
        if (kind.producers.includes('capability')) {
            lines.push(
                `DROP POLICY IF EXISTS capability_own_rows ON ${quoted};`,
                `CREATE POLICY capability_own_rows ON ${quoted} AS RESTRICTIVE FOR ALL TO ${CAPABILITY_ROLE} USING (producer = 'capability') WITH CHECK (producer = 'capability');`,
            );
        }
        const lent = LENT.filter((producer) => kind.producers.includes(producer));
        if (lent.length > 0) lines.push(...parentDoor(kind.table, `producer IN (${sqlList(lent)})`));
        // A name the tenant and its parent both declare is freed by the other's removal (T068).
        if (lent.length > 0 && kind.producers.includes('tenant')) {
            lines.push(`CREATE OR REPLACE TRIGGER trg_za_clear_foreign_tombstone BEFORE INSERT ON ${quoted} FOR EACH ROW EXECUTE FUNCTION ${CLEAR_FUNCTION}('${parentNameOf(kind)}');`);
        }
    }

    const dependents: Array<{ table: string; lines: string[] }> = [];
    for (const kind of holders) {
        for (const child of kind.childTables) {
            const closing = closingProducers(kind, 'child');
            dependents.push({
                table: child.table,
                lines: [
                    refusingTrigger(child.table, 'INSERT OR UPDATE OR DELETE', [closing.join(','), quoteTable(kind.table), parentNameOf(kind), child.declarationNameColumn]),
                    ...restrictive('producer_parent', child.table, TENANT_PLANE_ROLES,
                        parentPredicate(child.table, kind, child.declarationNameColumn, closing, undefined)),
                ],
            });
        }
    }
    for (const kind of kinds) {
        const from = kind.producerFrom;
        if (from === undefined) continue;
        const parent = kinds.find((candidate) => candidate.kind === from.kind);
        if (parent === undefined) throw new Error(`Declaration kind '${kind.kind}' inherits its producer from '${from.kind}', which is not a kind.`);
        const closing = closingProducers(parent, 'inheriting');
        if (closing.length === 0) continue;
        const when = Object.entries(from.when ?? {});
        if (when.length > 1) throw new Error(`Declaration kind '${kind.kind}' narrows its parent by ${when.length} columns; the refusing trigger reads one.`);
        const lent = LENT.filter((producer) => parent.producers?.includes(producer) === true);
        dependents.push({
            table: kind.table,
            lines: [
                refusingTrigger(kind.table, 'INSERT OR UPDATE OR DELETE', [closing.join(','), quoteTable(parent.table), parentNameOf(parent), from.column, ...when.flat()]),
                ...restrictive('producer_parent', kind.table, TENANT_PLANE_ROLES,
                    parentPredicate(kind.table, parent, from.column, closing, from.when)),
                ...(lent.length > 0 ? parentDoor(kind.table, parentIsOf(kind.table, parent, from.column, lent, from.when)) : []),
            ],
        });
    }
    for (const dependent of dependents.sort((a, b) => a.table.localeCompare(b.table))) lines.push(...dependent.lines);
    lines.push(...lentGrantsNamingRole(kinds));
    return lines;
}

/** The function ZA004's role branch (0018) asks: what keeps a role from being removed while its parent lent a grant naming it. */
export const LENT_GRANTS_FUNCTION = 'contract.za_lent_grants_naming_role';

/**
 * How many live rows the tenant's parent lent name a role of the tenant (R6): every kind that inherits its producer from a
 * kind a parent lends, and depends on the role, counted where its parent row is lent. The tenant cannot write such a row,
 * so it cannot remove the role it names either: `contract.za_refuse_delete_with_live_dependents` refuses the role's removal
 * (ZA004) while this answers more than none.
 */
function lentGrantsNamingRole(kinds: readonly DeclarationKind[]): string[] {
    const role = kinds.find((candidate) => candidate.kind === 'role');
    if (role === undefined) throw new Error('The declaration-kind catalog holds no role kind, which a lent grant names.');
    const roleColumn = role.referencedAs ?? 'role_name';
    const counts: string[] = [];
    for (const kind of kinds.slice().sort((a, b) => a.table.localeCompare(b.table))) {
        const from = kind.producerFrom;
        if (from === undefined || !kind.dependsOn.includes('role')) continue;
        const parent = kinds.find((candidate) => candidate.kind === from.kind);
        if (parent === undefined || parent.kind === 'role') continue;
        const lent = LENT.filter((producer) => parent.producers?.includes(producer) === true);
        if (lent.length === 0) continue;
        counts.push(`(SELECT count(*) FROM ${quoteTable(kind.table)} lent WHERE lent.tenant_name = p_tenant AND lent.${roleColumn} = p_role AND lent.deleted_at IS NULL`
            + ` AND EXISTS (SELECT 1 FROM ${quoteTable(parent.table)} parent WHERE parent.tenant_name = lent.tenant_name AND parent.${parentNameOf(parent)} = lent.${from.column}`
            + ` AND parent.deleted_at IS NULL AND parent.producer IN (${sqlList(lent)})))`);
    }
    return [
        `CREATE OR REPLACE FUNCTION ${LENT_GRANTS_FUNCTION}(p_tenant text, p_role text)`,
        'RETURNS integer AS $$',
        `    SELECT (${counts.length === 0 ? '0' : counts.join(' + ')})::integer;`,
        '$$ LANGUAGE sql STABLE;',
    ];
}

function replaceMarkedBlock(source: string, begin: string, end: string, block: readonly string[]): string {
    const lines = source.split('\n');
    const from = lines.findIndex((line) => line.includes(begin));
    const to = lines.findIndex((line) => line.includes(end));
    if (from === -1) throw new Error(`Codegen marker '${begin}' not found.`);
    if (to === -1) throw new Error(`Codegen marker '${end}' not found.`);
    if (to < from) throw new Error(`Codegen marker '${end}' precedes '${begin}'.`);
    return [...lines.slice(0, from + 1), ...block, ...lines.slice(to)].join('\n');
}

/** Apply the generated block. Idempotent by construction, so the consistency test is `apply(current) === current`. */
export function applyProducerDdl(ddl: string, kinds: readonly DeclarationKind[]): string {
    return replaceMarkedBlock(ddl, PRODUCER_DDL_BEGIN, PRODUCER_DDL_END, renderProducerDdl(kinds));
}
