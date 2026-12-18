// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * gen:secret-kinds — the generator half of the `@gen:secret-owning-kinds` marker.
 *
 * The database schema has carried that marker since the secret store landed, with
 * a comment above it claiming that adding a secret-owning kind "regenerates this CHECK,
 * the generated column below and its constraint together, so a third hand-written fork
 * stays impossible rather than merely discouraged". **Nothing generated it.** Measured
 * against the repo's own convention, every other `@gen:` marker has BOTH a generator
 * (the LLM-provider and embedding-provider generators) AND a
 * consistency test; this one had neither, so the marker borrowed a convention's
 * authority without either of its mechanisms. This module is the missing generator
 * and `secret-kind-codegen-consistency.test.ts` is the missing test.
 *
 * **Three artifacts, one source.** `SECRET_KINDS`, the `chk_secret_kind` CHECK, and the
 * per-kind generated column + foreign key were three hand-maintained lists that could
 * silently disagree. `secret-store-is-derived.test.ts` asserts they AGREE and
 * `secret-outlives-no-declaration.test.ts` asserts the kind→declaration map is
 * total over them — the *consistency* half. What was missing is this: all three DERIVED
 * from the declaration-kind catalog, so agreeing is the only state they can be in.
 *
 * **Everything but the boolean is derived.** The catalog gains exactly one field,
 * `ownsSecrets`; the generated column (`<kind>_name`), the constraint name
 * (`fk_secret_<kind>`) and the reference target (`table` + `identity`) all come from
 * fields the catalog already carries. A field per artifact would have restored the
 * three lists one level up.
 *
 * Pure string rendering, no imports: the test injects a phantom kind to falsify the
 * gate, which a module reaching for the real catalog internally could not support.
 */

import type { DeclarationKind } from '../parser/declaration-kinds.js';

/**
 * A secret owned by a RUNTIME ROW rather than a contract declaration.
 *
 * A webhook subscription's HMAC key is a tenant secret like any other, and it rested in clear on
 * the subscription row. Its owner is not something a contract declares — the tenant creates it at
 * runtime — so it is not a `DeclarationKind` and cannot be one: it has no section, no layered
 * storage, and its identity is an integer `id`. It is the second class of owner the store knows,
 * declared here so that `runtime.secrets` stays the ONE binding table every custodian change has to
 * migrate. `name` holds the row's id as text; the generated column casts it back.
 */
export interface RuntimeRowSecretOwner {
    readonly kind: string;
    /** Schema-qualified, unquoted, as the declaration catalog spells a table. */
    readonly table: string;
    /** The integer column naming the row inside its tenant. */
    readonly idColumn: string;
}

/** Every runtime-row owner, sorted by `kind` for the reason `secretOwningKinds` sorts. */
export const RUNTIME_ROW_SECRET_OWNERS: readonly RuntimeRowSecretOwner[] = [
    // ADR-0152 D2: a person's connection refresh token, opened only to send that person's call.
    { kind: 'mcp_connection', table: 'runtime.mcp/connections', idColumn: 'id' },
    { kind: 'webhook_subscription', table: 'runtime.events/subscriptions', idColumn: 'id' },
];

/** Both classes of owner, as the generator is handed them. */
export interface SecretOwners {
    readonly declarations: readonly DeclarationKind[];
    readonly runtimeRows: readonly RuntimeRowSecretOwner[];
}

/**
 * One owner, as every artifact renders it: the class decides the generated column's type and how
 * `name` is compared, and nothing else — the removal guard and the existence check are one shape.
 */
interface RenderedOwner {
    readonly kind: string;
    readonly table: string;
    /** The owner's own key column, compared against `runtime.secrets.name`. */
    readonly keyColumn: string;
    /** The generated column on `runtime.secrets` discriminating this kind. */
    readonly column: string;
    readonly columnType: 'VARCHAR(64)' | 'INTEGER';
    /** `name` as the generated column stores it. */
    readonly nameValue: string;
    /** The existence arm's comparison of the owner row's key with `NEW.name`. */
    readonly keyMatch: string;
    /**
     * What the existence arm reads as the owner's producer: the row's own `producer` column, where its table holds one
     * (the catalog's `producers`), and `'tenant'` where every row is the tenant's (a runtime row's, too).
     */
    readonly producer: string;
}

function renderedOwners(owners: SecretOwners): RenderedOwner[] {
    return [
        ...owners.declarations.map((k): RenderedOwner => {
            const key = declarationNameColumn(k);
            return {
                kind: k.kind, table: k.table, keyColumn: key,
                column: `${k.kind}_name`, columnType: 'VARCHAR(64)', nameValue: 'name',
                keyMatch: `d.${key} = NEW.name`,
                producer: k.producers === undefined ? '\'tenant\'::text' : 'd.producer::text',
            };
        }),
        ...owners.runtimeRows.map((r): RenderedOwner => ({
            kind: r.kind, table: r.table, keyColumn: r.idColumn,
            column: `${r.kind}_${r.idColumn}`, columnType: 'INTEGER', nameValue: 'name::integer',
            // Compared as TEXT, so a name that is not an integer is simply not found rather than a
            // cast error in the check that is meant to explain the refusal.
            keyMatch: `d.${r.idColumn}::text = NEW.name`,
            producer: '\'tenant\'::text',
        })),
    ].sort((a, b) => a.kind.localeCompare(b.kind));
}

/** The line marker on `SECRET_KINDS` in the secret repository. */
export const SECRET_KIND_TS_MARK = '// @gen:secret-owning-kinds';
/**
 * The line marker on `chk_secret_kind` in the DDL.
 *
 * Suffixed `:check` rather than left bare, because the bare form is a PREFIX of the
 * block markers below — a `line.includes(bare)` lookup would match three lines and
 * silently resolve to whichever the DDL happens to order first. Every marker in this
 * family is now a distinct string, and no reader has to know the file's line order.
 */
export const SECRET_KIND_SQL_MARK = '-- @gen:secret-owning-kinds:check';
/**
 * Block markers for the two regions whose LENGTH varies with the kind count.
 *
 * A single-line marker cannot carry these: adding a kind must ADD lines, not rewrite
 * one. That is the whole reason the generated columns and the foreign keys were
 * hand-maintained while the CHECK next to them carried a marker.
 */
export const SECRET_KIND_SQL_COLUMNS_BEGIN = '-- @gen:secret-owning-kinds:columns:begin';
export const SECRET_KIND_SQL_COLUMNS_END = '-- @gen:secret-owning-kinds:columns:end';
/**
 * Block markers for the per-kind removal guard.
 *
 * **This replaced a per-kind `ON DELETE RESTRICT` foreign key.** The key was the
 * wrong instrument for the same reason three other such keys were dropped: it
 * counts PHYSICAL rows, and `SecretRepository` soft-deletes, so it asserted *"this
 * declaration may never be removed while any record of past use exists"*. Measured
 * before the change — credential revoked, zero live rows, one physical row, material
 * columns already NULLed by `chk_secret_material` — the removal still refused, with no
 * action available to unblock it.
 *
 * The guard replaces it with this distinction: a LIVE secret refuses by name, a
 * tombstoned one holds no reference. One trigger per kind, and the kind travels as a
 * trigger ARGUMENT so `za_refuse_delete_with_live_dependents` needs a single branch
 * rather than one per kind — adding a secret-owning kind attaches a trigger and changes
 * no SQL by hand.
 */
export const SECRET_KIND_SQL_GUARDS_BEGIN = '-- @gen:secret-owning-kinds:guards:begin';
export const SECRET_KIND_SQL_GUARDS_END = '-- @gen:secret-owning-kinds:guards:end';

/**
 * Block markers for the existence check on `runtime.secrets`.
 *
 * **The dropped foreign key did TWO jobs and only one of them was wrong.** It
 * refused the declaration's removal — the unsatisfiable half, now ZA004's — and it
 * refused a secret naming a declaration that does not exist, which is correct and had
 * to be replaced rather than lost. Measured by losing it: dropping the keys turned
 * `secret-repository`'s *"a secret naming a declaration of a DIFFERENT kind is rejected
 * by the database"* red, because the per-kind generated column routed that row at a key
 * that no longer existed.
 *
 * So the direction splits. Removal is guarded on the DECLARATION (ZA004, live rows
 * only); existence is guarded on the SECRET, at write time — the shape
 * `za_require_assignment_user_exists` already uses for the same reason, on a table whose
 * key was also dropped.
 *
 * **And the secret follows its declaration's producer** (spec 20261216-200929-contract-provenance,
 * FR-007, R6; the T068 security review). The arm reads the owner's producer in the write's own
 * statement and admits only the one its writer's door produced: under the parent's door
 * (`zarel.producer_door = 'parent'`, `withProducerDoor`), the parent's; without it, the tenant's.
 * Refused `ZA017`, the producer guard's code. A check the route makes on a read of its own cannot
 * hold this: the declaration it read may be removed, and one of the same name lent, before the
 * write commits.
 *
 * Both sides take one transaction lock per (tenant, kind, name) before they read: this arm, and
 * the removal guard's secret branch. A removal racing an uncommitted secret waits for it and then
 * counts it; a secret racing a removal waits for it and then finds no declaration. Without the
 * lock each judged the other's world before the other committed, so a secret could outlive its
 * declaration, or land under the one lent in its place.
 */
export const SECRET_KIND_SQL_EXISTENCE_BEGIN = '-- @gen:secret-owning-kinds:existence:begin';
export const SECRET_KIND_SQL_EXISTENCE_END = '-- @gen:secret-owning-kinds:existence:end';

/**
 * `contract.llm/services` → `contract."llm/services"`.
 *
 * The catalog stores a table unquoted because it is an identity, not SQL. A slash in
 * the name makes quoting mandatory here, so it happens at the one place that emits SQL.
 */
function quoteQualified(table: string): string {
    const dot = table.indexOf('.');
    if (dot === -1) throw new Error(`Catalog table '${table}' is not schema-qualified.`);
    return `${table.slice(0, dot)}."${table.slice(dot + 1)}"`;
}

/**
 * The key of the transaction lock a secret's write and its declaration's removal both take, spelled over SQL
 * expressions for the tenant, the declaration's kind and its name. The existence arm spells it over the secret
 * (`NEW.tenant_name`, `NEW.kind`, `NEW.name`); the removal guard (`contract.za_refuse_delete_with_live_dependents`,
 * hand-written) over the declaration it removes (`OLD.tenant_name`, `TG_ARGV[0]`, `v_name`), and
 * `secret-kind-codegen-consistency` holds the DDL to both.
 */
export function secretDeclarationLockKey(tenant: string, kind: string, name: string): string {
    return `'runtime.secrets:' || ${tenant} || '/' || ${kind} || '/' || ${name}`;
}

/** The rendered artifacts, one per site the marker claims to own. */
export interface SecretKindArtifacts {
    /** The `SECRET_KINDS` const in the secret repository. */
    readonly tsConstLine: string;
    /** The `chk_secret_kind` CHECK constraint line. */
    readonly sqlCheckLine: string;
    /** One generated column per kind. */
    readonly sqlColumnsBlock: readonly string[];
    /** One removal-guard trigger per kind, on the kind's declaration table. */
    readonly sqlGuardsBlock: readonly string[];
    /** The write-time existence check on `runtime.secrets`, one arm per kind. */
    readonly sqlExistenceBlock: readonly string[];
}

/**
 * The column naming a declaration inside its tenant — the second half of `identity`.
 *
 * Read, never assumed to be `name`: `contract.mcp_servers` is keyed by `namespace`, and a
 * secret keyed to one was the first to make the difference reachable. Only the
 * two-column `(tenant_name, <name>)` identity can be the target of a secret's `name`; any
 * other shape is refused here, at generation, rather than emitted as SQL naming a column
 * that does not exist.
 */
export function declarationNameColumn(kind: DeclarationKind): string {
    const [tenant, name, ...rest] = kind.identity;
    if (tenant !== 'tenant_name' || name === undefined || rest.length > 0) {
        throw new Error(
            `Secret-owning kind '${kind.kind}' has identity [${kind.identity.join(', ')}]; `
            + 'a secret can key only to a (tenant_name, <name>) declaration.',
        );
    }
    return name;
}

export function renderSecretKindArtifacts(owners: SecretOwners): SecretKindArtifacts {
    const kinds = renderedOwners(owners);
    if (kinds.length === 0) {
        // An empty set would render `kind IN ()`, which is a syntax error — and it would
        // arrive as a confusing DDL failure rather than as what it is: a catalog with no
        // kind marked `ownsSecrets`, while a table exists to hold their secrets.
        throw new Error('No secret-owning kind in the catalog — runtime.secrets would have no valid `kind`.');
    }

    const names = kinds.map((k) => k.kind);
    const quoted = names.map((n) => `'${n}'`).join(', ');

    return {
        tsConstLine: `export const SECRET_KINDS = [${names.map((n) => `'${n}'`).join(', ')}] as const; ${SECRET_KIND_TS_MARK}`,
        sqlCheckLine: `        CONSTRAINT chk_secret_kind CHECK (kind IN (${quoted})), ${SECRET_KIND_SQL_MARK}`,
        sqlColumnsBlock: kinds.flatMap((k) => [
            `    ${k.column} ${k.columnType}`,
            `        GENERATED ALWAYS AS (CASE WHEN kind = '${k.kind}' THEN ${k.nameValue} END) STORED,`,
        ]),
        // TWO triggers per kind, because a declaration is removed two ways: a publish deletes it
        // physically, and its REST door tombstones it (`softDelete`). Guarding only the DELETE left
        // the tombstone free to strand a live secret on a dead declaration — the state
        // `za_require_secret_declaration` refuses from the secret's side. The tombstone guard is
        // `BEFORE UPDATE`, not `UPDATE OF deleted_at`: a column list fires only when the statement
        // names the column, so a tombstone written by another BEFORE trigger would pass it. The
        // WHEN keeps it to the live → tombstoned transition.
        sqlGuardsBlock: kinds.flatMap((k) => [
            `DROP TRIGGER IF EXISTS trg_za_${k.kind}_live_dependents ON ${quoteQualified(k.table)};`,
            `CREATE OR REPLACE TRIGGER trg_za_${k.kind}_live_dependents`,
            `    BEFORE DELETE ON ${quoteQualified(k.table)} FOR EACH ROW`,
            `    EXECUTE FUNCTION contract.za_refuse_delete_with_live_dependents('${k.kind}', '${k.keyColumn}');`,
            `DROP TRIGGER IF EXISTS trg_za_${k.kind}_live_dependents_tombstone ON ${quoteQualified(k.table)};`,
            `CREATE OR REPLACE TRIGGER trg_za_${k.kind}_live_dependents_tombstone`,
            `    BEFORE UPDATE ON ${quoteQualified(k.table)} FOR EACH ROW`,
            '    WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)',
            `    EXECUTE FUNCTION contract.za_refuse_delete_with_live_dependents('${k.kind}', '${k.keyColumn}');`,
        ]),
        sqlExistenceBlock: [
            // The refusal of a credential written through another door than its declaration's producer's: its own
            // function, because a function raises one code (`db-error-codes.mjs`) and this one is the producer guard's.
            'CREATE OR REPLACE FUNCTION runtime.za_refuse_credential_produced_elsewhere(p_kind TEXT, p_name TEXT, p_producer TEXT)',
            'RETURNS void AS $$',
            'BEGIN',
            '    RAISE EXCEPTION USING',
            '        ERRCODE = \'ZA017\',',
            '        DETAIL = json_build_object(\'table\', \'runtime.secrets\', \'producer\', p_producer, \'name\', p_name)::text,',
            '        MESSAGE = \'produced_elsewhere: the credential of \' || p_kind || \' \' || p_name || \' is the \' || p_producer || \'\'\'s, written only through its door\';',
            'END;',
            '$$ LANGUAGE plpgsql;',
            '',
            'CREATE OR REPLACE FUNCTION runtime.za_require_secret_declaration()',
            'RETURNS TRIGGER AS $$',
            'DECLARE',
            '    v_producer TEXT;',
            '    v_door TEXT;',
            'BEGIN',
            '    -- A tombstoned secret names history; only a LIVE one must resolve.',
            '    IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;',
            '    -- The removal guard takes the same lock before it counts this secret.',
            `    PERFORM pg_advisory_xact_lock(hashtextextended(${secretDeclarationLockKey('NEW.tenant_name', 'NEW.kind', 'NEW.name')}, 0));`,
            '    CASE NEW.kind',
            ...kinds.flatMap((k) => [
                `        WHEN '${k.kind}' THEN`,
                `            SELECT ${k.producer} INTO v_producer FROM ${quoteQualified(k.table)} d`,
                '             WHERE d.tenant_name = NEW.tenant_name',
                `               AND ${k.keyMatch}`,
                '               AND d.deleted_at IS NULL;',
            ]),
            '        ELSE',
            '            -- Unreachable while `chk_secret_kind` and this CASE are generated',
            '            -- from one catalog; fail loudly rather than admit the row.',
            '            RAISE EXCEPTION \'secret_declaration_not_found: za_require_secret_declaration: unmapped secret kind %\', NEW.kind',
            '                USING ERRCODE = \'ZA006\', DETAIL = json_build_object(\'kind\', NEW.kind)::text;',
            '    END CASE;',
            '    IF v_producer IS NULL THEN',
            '        RAISE EXCEPTION',
            '            \'secret_declaration_not_found: no live % named "%" in tenant "%"\',',
            '            NEW.kind, NEW.name, NEW.tenant_name',
            '            USING ERRCODE = \'ZA006\',',
            '                  DETAIL = json_build_object(\'kind\', NEW.kind, \'name\', NEW.name, \'tenant\', NEW.tenant_name)::text;',
            '    END IF;',
            '    -- The door the write came through: the parent\'s marks its transaction, every other write is the tenant\'s own.',
            '    v_door := CASE WHEN current_setting(\'zarel.producer_door\', true) = \'parent\' THEN \'parent\' ELSE \'tenant\' END;',
            '    IF v_producer IS DISTINCT FROM v_door THEN',
            '        PERFORM runtime.za_refuse_credential_produced_elsewhere(NEW.kind, NEW.name, v_producer);',
            '    END IF;',
            '    RETURN NEW;',
            'END;',
            '$$ LANGUAGE plpgsql;',
            '',
            'DROP TRIGGER IF EXISTS trg_za_require_secret_declaration ON runtime.secrets;',
            'CREATE OR REPLACE TRIGGER trg_za_require_secret_declaration',
            '    BEFORE INSERT OR UPDATE ON runtime.secrets FOR EACH ROW',
            '    EXECUTE FUNCTION runtime.za_require_secret_declaration();',
        ],
    };
}

function replaceMarkedLine(source: string, marker: string, line: string): string {
    const lines = source.split('\n');
    // Count rather than re-scan from an offset: `findIndex`'s second argument is
    // `thisArg`, not a start index, so passing one type-checks and silently reports a
    // duplicate on every input. This gate's own falsification test caught that.
    const hits = lines.filter((l) => l.includes(marker)).length;
    if (hits === 0) throw new Error(`Codegen marker '${marker}' not found — add it once to the generated line.`);
    if (hits > 1) throw new Error(`Codegen marker '${marker}' appears ${hits} times — it must name exactly one line.`);
    lines[lines.findIndex((l) => l.includes(marker))] = line;
    return lines.join('\n');
}

function replaceMarkedBlock(source: string, begin: string, end: string, block: readonly string[]): string {
    const lines = source.split('\n');
    const from = lines.findIndex((l) => l.includes(begin));
    const to = lines.findIndex((l) => l.includes(end));
    if (from === -1) throw new Error(`Codegen marker '${begin}' not found.`);
    if (to === -1) throw new Error(`Codegen marker '${end}' not found.`);
    if (to < from) throw new Error(`Codegen marker '${end}' precedes '${begin}'.`);
    return [...lines.slice(0, from + 1), ...block, ...lines.slice(to)].join('\n');
}

/** The two files the three artifacts live in. */
export interface SecretKindSources {
    readonly ddl: string;
    readonly repository: string;
}

/**
 * Apply every artifact. **Idempotent by construction**, which is what lets the
 * consistency test be a single assertion — `apply(current) === current` — rather than
 * one comparison per site that a new site could be added without.
 */
export function applySecretKindArtifacts(
    sources: SecretKindSources,
    owners: SecretOwners,
): SecretKindSources {
    const art = renderSecretKindArtifacts(owners);
    let ddl = replaceMarkedLine(sources.ddl, SECRET_KIND_SQL_MARK, art.sqlCheckLine);
    ddl = replaceMarkedBlock(ddl, SECRET_KIND_SQL_COLUMNS_BEGIN, SECRET_KIND_SQL_COLUMNS_END, art.sqlColumnsBlock);
    ddl = replaceMarkedBlock(ddl, SECRET_KIND_SQL_GUARDS_BEGIN, SECRET_KIND_SQL_GUARDS_END, art.sqlGuardsBlock);
    ddl = replaceMarkedBlock(ddl, SECRET_KIND_SQL_EXISTENCE_BEGIN, SECRET_KIND_SQL_EXISTENCE_END, art.sqlExistenceBlock);
    return {
        ddl,
        repository: replaceMarkedLine(sources.repository, SECRET_KIND_TS_MARK, art.tsConstLine),
    };
}
