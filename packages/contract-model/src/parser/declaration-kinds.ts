

/**
 * A table holding rows that are PART of a declaration rather than declarations of
 * their own — a field of an entity, a template of a channel.
 *
 * ## Why the column is recorded rather than derived
 *
 * The naming convention is `<parent>/<child>` with the child carrying
 * `<parent_singular>_name`, and deriving the column from it would be a guess that is
 * **already wrong for one of the seven**: `contract."mcp_servers/allowed_tools"` hangs
 * off `namespace`, because that is what keys `contract.mcp_servers`. Every column here
 * was read out of `pg_constraint` against a live schema, for the reason the catalog's
 * `dependsOn` graph edges were measured the same way.
 *
 * ## It names the DECLARATION, not the immediate parent
 *
 * `entities/fields/transitions` holds its foreign key into `entities/fields`, so its
 * immediate parent is another child table — but its own key carries `entity_name`
 * too, so it reaches the declaration in one hop like every other child. That is a
 * measured property of this schema, not an assumption about it: a future child that
 * named only its immediate parent could not be joined to the row that answers "whose
 * is this?", and would have to record the chain instead.
 */
export interface ChildTable {
    /** The child table, schema-qualified. */
    readonly table: string;
    /**
     * This table's column carrying the name of the DECLARATION its rows belong to,
     * joined against the parent kind's own identity column.
     */
    readonly declarationNameColumn: string;
}

interface DeclarationKindBase {
    /** Stable identifier. Never derived from a table or section name. */
    readonly kind: string;
    /**
     * The top-level document key a tenant authors this kind under, or `null` when
     * the kind is not authored in the contract document at all.
     *
     * This is the graph edge that binds the catalog to the PARSER, the third surface a
     * kind must exist on. Storage coverage (catalog ↔ DDL) and authoring coverage
     * (catalog ↔ parser) together are what make an unregistered kind impossible
     * rather than merely discouraged: adding one to the catalog forces both a table
     * and a parser key, and adding either without the catalog fails its gate.
     *
     * Several kinds share one section — every policy kind is authored
     * under `authorization` — so this is many-to-one by design.
     */
    readonly section: string | null;
    /** The table the kind's values live in, schema-qualified. */
    readonly table: string;
    /**
     * Rows that INHERIT this kind's ownership and carry no discriminator of their own.
     *
     * A child is only ever reachable through a parent row that already answers "whose
     * is this?", so an `is_system` column here would be a second answer to a settled
     * question — and a second answer that can disagree. (Ownership is
     * whole per declaration, so a tenant never extends a contributed one.)
     *
     * **`declarationNameColumn` is the JOIN to that answer, not a second copy of it**.
     * Inheriting ownership is worthless without a way to REACH the parent, and
     * without it the reset deleted every child row unconditionally — emptying a
     * preserved declaration while leaving the declaration itself standing. Measured, not
     * predicted: a field seeded under the contributed `channel_identities` entity was
     * deleted by the real wipe, with no error and no gate in red.
     */
    readonly childTables: readonly ChildTable[];
    /** The columns forming the declaration's identity. */
    readonly identity: readonly string[];
    /**
     * Kinds whose rows this kind's rows REFERENCE by foreign key.
     *
     * Direction matters and is easy to invert: `action.dependsOn = ['entity']`
     * because `contract.actions` carries an FK INTO `contract.entities`. The delete
     * order is the reverse topological sort of this graph — a referencing kind is
     * deleted before the kind it references.
     *
     * A graph edge to `role` is the exception: since ADR-0141 D15 no table holds a key on a role name
     * (a grant or a cap may name a pseudo-role), so the graph edge says the kind's rows NAME a role, and
     * is what a role's delete takes with it.
     */
    readonly dependsOn: readonly string[];
    /**
     * WHICH system layer a bundle speaks for in this kind's system-owned rows, or `null` for none.
     *
     * Two facts used to share one boolean (`contributed`), and a ruling split
     * them by making the platform a second system writer: `za_is_system_writer()` is
     * `current_user IN ('zarel_capability', 'zarel_platform')`.
     *
     * `'capability'` — **a bundle NAMES the declaration**, identically for every tenant.
     *   This is the load-bearing half, and it is not a synonym for "the product's":
     *   `ContributedNameRepository.reconcile` treats a contributed row no bundle names
     *   as WITHDRAWN and refuses, and `contributedDeclarationRefusals` REFUSES any
     *   declaration of this kind from a tenant's document when the name is in the
     *   contributed set. Both derive their kind set from `CONTRIBUTABLE_KINDS`, which is
     *   this value's census, and both read the contributed rows through
     *   `contributedRowsOf`, so both rest on "a contributed name is a bundle name".
     *
     * `null` — no system layer writes this kind; every row is the tenant's.
     *
     * The platform's own rows are not a value here. They are the plan envelope, derived PER
     * TENANT and per plan, which no bundle can ever name, and they live on a kind a bundle
     * contributes too (`role`), so they are told apart by a mark of their own:
     * `platformMark`.
     *
     * The predecessor flag (`layerable`) asked "COULD a capability contribute this?" and
     * 23 of 23 kinds answered yes, which is how the discriminator column landed on
     * seventeen tables while eight held zero contributed rows. Both successors ask a
     * measured question instead, so each set tracks reality and shrinks when it does.
     */
    readonly systemLayer: 'capability' | null;
    /**
     * The column marking the rows the PLATFORM writes on this kind, beside the ones a bundle
     * contributes — absent where the platform writes none.
     *
     * Only `role` has one: the owner's role is the plan envelope (the owner role always equals
     * it), which `zarel_platform` writes `is_system` and `is_owner`, while a capability contributes
     * roles (`payments`) that are `is_system` and not `is_owner`. `is_system` alone answers "a
     * system layer owns this row", which keeps the REPLACE wipe off both; it does not say whose.
     * So a reader of the CONTRIBUTED rows excludes the marked ones (`contributedRowsOf`), or it
     * reports the owner's role WITHDRAWN for every tenant and strips it from every document.
     *
     * The plan-layer tables the owner envelope census counts are this kind's and the kinds that
     * inherit its layer (`inheritsSystemFrom`).
     */
    readonly platformMark?: 'is_owner';
    /**
     * How a removed row of this kind leaves. Absent: it is TOMBSTONED — `softDelete`
     * stamps `deleted_at`, and a re-declaration of its key resurrects it. `'physical'`: the table
     * pins `deleted_at` NULL with a CHECK, so it has no soft-delete lifecycle and its rows are
     * removed physically — a pure association row whose key a tombstone would hold after the
     * statement was withdrawn (`contract."treatment/profiles/channels"`, one profile per channel).
     * `lint-no-physical-delete` holds this field and the DDL's CHECK to each other, both ways.
     */
    readonly lifecycle?: 'physical';
    /**
     * The column a DEPENDENT kind holds this kind's name in, where it is not `<kind>_name`.
     *
     * `rowsReferencing` reaches a declaration's dependents by that column, and the convention is
     * wrong for `role`: every policy table names the role it grants to in `role`, so the derivation
     * found no dependent at all, and a role's delete left all of its grants live; and for
     * `llm_service`, whose policy table names it `name`; and for `mcp_server`, keyed by and
     * named by `namespace`. Read from the DDL, like `dependsOn`.
     */
    readonly referencedAs?: string;
    /**
     * This kind's rows take their layer from a parent row of ANOTHER kind.
     *
     * Distinct from `childTables`, and the distinction is what the reset turns on.
     * A child table is part of its parent's declaration and is reached only THROUGH it,
     * so its delete needs no predicate at all. These are separate kinds with their own
     * tables, joined to a parent by a name column — the owner envelope's grants are
     * `authorization/policies` and `authorization/system/policies` keyed by `role`,
     * neither of which is a child of `role` (`role.childTables` is empty). Without this
     * the wipe deletes them unconditionally, leaving the owner role standing with an
     * empty envelope: the lockout this field exists to refuse.
     *
     * The layer is inherited rather than stored: a second `is_system`
     * column here would be a second answer to a question `contract.roles` already
     * answers, and two answers can disagree. Enumerating the tables in the reset
     * instead is the kind of hand-maintained list this catalog exists to replace.
     *
     * `when` narrows a POLYMORPHIC table to the rows that actually name the parent.
     * `semantics/labels` is keyed by `(element_type, element_name)`, so without it a
     * tenant entity named `admin` would inherit the owner role's answer.
     */
    readonly inheritsSystemFrom?: {
        /** The kind whose row answers "whose is this?". */
        readonly kind: string;
        /** This table's column holding the parent declaration's name. */
        readonly column: string;
        /** Column/value pairs a row must match for the inheritance to apply. */
        readonly when?: Readonly<Record<string, string>>;
    };
}

/**
 * Secret ownership, expressed so that filing it wrongly does not COMPILE.
 *
 * The rule is "a secret-owning kind MUST have a declaration to key against —
 * a kind declaring secrets with no `table` to reference fails at build, not at
 * runtime". A `resolved` kind is never stored per tenant and a `tenant-singleton`
 * is a column on the identity row, so neither can be the target of the foreign key
 * `runtime.secrets` carries; only a `layered-table` kind can. Rather than assert
 * that at load time or in a fitness test, the field is **attached to the storage
 * class that can carry it** — `ownsSecrets: true` on a `resolved` kind has no arm
 * to match and is a type error at the catalog literal, which is the earliest
 * moment it can be caught and the only one that cannot be skipped.
 *
 * That is the whole of the new information. Everything else the generator emits
 * derives from fields the catalog already carries: the generated column is
 * `<kind>_name`, the constraint is `fk_secret_<kind>`, and the reference target is
 * `table` + `identity`. A second field would be a second place to disagree.
 */
type SecretOwnership =
    | { readonly storage: 'layered-table'; readonly ownsSecrets?: boolean }
    | { readonly storage: 'resolved'; readonly ownsSecrets?: never }
    | { readonly storage: 'tenant-singleton'; readonly ownsSecrets?: never };

/** The same move for the one field only a `tenant-singleton` kind carries. */
type SingletonColumn =
    | { readonly storage: 'layered-table' | 'resolved'; readonly column?: never }
    | {
        readonly storage: 'tenant-singleton';
        /**
         * The column on `contract.tenants` holding the value. A reset clears this
         * column; it never deletes the identity row.
         */
        readonly column: string;
    };

export type DeclarationKind = DeclarationKindBase & SecretOwnership & SingletonColumn;

const TENANT_NAMED = ['tenant_name', 'name'] as const;

/**
 * The catalog.
 *
 * `dependsOn` graph edges are the intra-`contract` foreign keys, measured against a live
 * schema. Cross-plane FKs are deliberately ABSENT: the contract plane writes nothing
 * in `runtime`, so the delete order derived from this graph must
 * range over contract tables only. Runtime dependents are handled separately —
 * live ones block a removal explicitly, historical ones hold no constraint at all.
 */
export const DECLARATION_KINDS: readonly DeclarationKind[] = [
    // ── layered-table: has FK dependents, so a contributed row must exist ──────
    {
        kind: 'entity',
        section: 'entities',
        storage: 'layered-table',
        table: 'contract.entities',
        // `entities/fields/transitions` hangs off `entities/fields`, not off the
        // entity directly; both inherit the entity's ownership.
        childTables: [
            { table: 'contract.entities/fields', declarationNameColumn: 'entity_name' },
            // Keyed `(tenant_name, entity_name, field_name)` — it carries `entity_name`
            // itself, so it joins to the entity directly despite hanging off the field.
            { table: 'contract.entities/fields/transitions', declarationNameColumn: 'entity_name' },
            // An entity's write guards, and each guard's details, keyed by the entity too.
            { table: 'contract.entities/checks', declarationNameColumn: 'entity_name' },
            { table: 'contract.entities/checks/details', declarationNameColumn: 'entity_name' },
        ],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: 'capability',
    },
    {
        kind: 'channel',
        section: 'channels',
        storage: 'layered-table',
        table: 'contract.channels',
        childTables: [
            { table: 'contract.channels/templates', declarationNameColumn: 'channel_name' },
        ],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: 'capability',
    },
    {
        // FOUR FK dependents — `runtime.secrets` RESTRICT among them — which
        // is why this is `layered-table` and not `resolved`. Classifying it by
        // assumption instead of by checking the foreign keys is how the storage-class
        // defect stayed invisible: the kind that is never deleted is precisely the kind
        // that was filed in the wrong storage class.
        kind: 'llm_service',
        section: 'llm',
        storage: 'layered-table',
        table: 'contract.llm/services',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        // Its policy table names the service it grants in `name`, not `llm_service_name`.
        referencedAs: 'name',
        systemLayer: null,
        ownsSecrets: true,
    },
    {
        // Gains identity so its secret has something to key to. Strictly
        // smaller than `llm_service`: no authorization policy table exists or is
        // needed, because the topic gate invokes embeddings internally rather than a
        // principal.
        kind: 'embedding_service',
        section: 'embeddings',
        storage: 'layered-table',
        table: 'contract.embeddings/services',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
        ownsSecrets: true,
    },
    {
        kind: 'role',
        section: 'roles',
        storage: 'layered-table',
        table: 'contract.roles',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        // Every policy kind names the role it grants to in `role`, not `role_name`.
        referencedAs: 'role',
        // The owner's role is the plan envelope: content a tenant cannot author, that the
        // platform recomputes on every plan change and prunes of grants the new envelope no
        // longer covers. Two independent measurements agree on that — what the seed writes
        // (`SeedAuthorizationInput`) and what `zarel_platform` may write in the contract plane
        // (the grant census). No bundle can name it, since it is per tenant and per plan.
        //
        // A capability contributes roles too (`payments`), identically for every tenant,
        // so this kind is `'capability'`, and the owner's row is told apart by `platformMark`:
        // without it the materializer would report the owner's role WITHDRAWN for every tenant
        // and the import seam would strip it from every document.
        systemLayer: 'capability',
        platformMark: 'is_owner',
    },
    {
        // Which channels a treatment profile applies to. Keyed by
        // CHANNEL (`identity` below), so "at most one profile per channel" is the primary
        // key rather than a constraint bolted onto a many-to-many.
        //
        // A kind of its own rather than a `childTable` of a profile kind: it carries a
        // foreign key into `channels`, so the delete order has to see it as a node in the
        // graph, not as a column of its parent.
        kind: 'profile_channel',
        section: 'treatment',
        storage: 'layered-table',
        table: 'contract.treatment/profiles/channels',
        childTables: [],
        identity: ['tenant_name', 'channel_name'],
        dependsOn: ['channel'],
        systemLayer: null,
        lifecycle: 'physical',
    },
    {
        kind: 'semantic_label',
        section: null,
        storage: 'layered-table',
        table: 'contract.semantics/labels',
        childTables: [],
        identity: ['tenant_name', 'element_type', 'element_name', 'sub_name', 'locale'],
        dependsOn: [],
        // A publication deletes a label it no longer states, and no read filters a tombstone.
        lifecycle: 'physical',
        // No system layer of its OWN: labels are always written by whoever authors the
        // element they name. This read "layered precisely BECAUSE contributed entities
        // need contributed labels", and that is STALE rather than a
        // live defect — measured against the only bundle that exists, whose entity says
        // it in the source: "No `i18n`: labels are authored per locale in the semantics
        // table, WHICH A CONTRIBUTED DECLARATION HAS NO ROWS IN. Every resolver falls
        // back to the name." So a REPLACE deletes no contributed label, because there
        // are none to delete.
        systemLayer: null,
        // The one row here the reset must not take is the OWNER ROLE's label, which the
        // platform seeds (`SeedRoleLabel`) and maintains (`converge-owner-seed`), and
        // which the grant census names as part of the envelope. `when` is load-bearing:
        // this table is polymorphic on `element_type`, so without it a tenant ENTITY
        // named `admin` would inherit the owner role's answer.
        inheritsSystemFrom: { kind: 'role', column: 'element_name', when: { element_type: 'role' } },
    },

    // ── the five authorization policy tables ──────────────────────────────────
    // None carries a system layer of its own, and TWO inherit one. This block used to
    // say the t=0 envelope was "the TENANT's own content once it is stamped with the
    // owner's identity"; a ruling reversed that. The split between the two that
    // inherit and the four that do not is the measured grant census, not a preference:
    // `zarel_platform` may write exactly `authorization/policies` and
    // `authorization/system/policies` in the contract plane (plus `roles` and
    // `semantics/labels`), so those two ARE the envelope. A record, flow, llm-service or
    // channel policy naming the owner role is the TENANT's grant on the tenant's own
    // declaration — dropping it from the document must delete it, which is the whole
    // point of the storage-class fix.
    {
        kind: 'section_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/policies',
        childTables: [],
        identity: ['tenant_name', 'section', 'role', 'action'],
        dependsOn: ['role'],
        systemLayer: null,
        inheritsSystemFrom: { kind: 'role', column: 'role' },
    },
    {
        kind: 'record_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/records/policies',
        childTables: [],
        // `entity_name`, not `entity` — same class of drift as `mcp_server`'s, found by
        // the same gate in the same pass. Three of them existed at once.
        identity: ['tenant_name', 'entity_name', 'role', 'action'],
        dependsOn: ['role', 'entity'],
        systemLayer: null,
    },
    {
        kind: 'flow_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/flows/instances/policies',
        childTables: [],
        // `flow_name`, not `flow` (see `record_policy`).
        identity: ['tenant_name', 'flow_name', 'role', 'action'],
        dependsOn: ['role', 'flow'],
        systemLayer: null,
    },
    {
        kind: 'llm_service_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/llm/services/policies',
        childTables: [],
        identity: ['tenant_name', 'name', 'role', 'action'],
        dependsOn: ['role', 'llm_service'],
        systemLayer: null,
    },
    {
        // The channel elevation ceiling, one grant per (channel, role).
        // Symmetric with `record_policy`/`flow_policy`: a policy kind that depends on the
        // declaration it names, so the delete order takes the grants before the channel.
        // `contributed: false` even though the CHANNEL it points at may be contributed —
        // that is the whole point of the inversion. The tenant's grant names the product's
        // row; the product never names the tenant's role.
        kind: 'channel_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/channels/policies',
        childTables: [],
        identity: ['tenant_name', 'channel_name', 'role', 'action'],
        dependsOn: ['role', 'channel'],
        systemLayer: null,
    },
    {
        // Who may call an external MCP tool, one `execute` grant per (tool, role). A policy
        // kind that depends on the declaration it names, like `channel_policy`: its foreign key is
        // on the tool row, a child of `mcp_server`, so the delete order takes the grants before the
        // server and its tools.
        kind: 'mcp_tool_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/mcp/policies',
        childTables: [],
        identity: ['tenant_name', 'namespace', 'tool_name', 'role', 'action'],
        dependsOn: ['role', 'mcp_server'],
        systemLayer: null,
    },
    {
        kind: 'system_policy',
        section: 'authorization',
        storage: 'layered-table',
        table: 'contract.authorization/system/policies',
        childTables: [],
        identity: ['tenant_name', 'action', 'role'],
        dependsOn: ['role'],
        systemLayer: null,
        inheritsSystemFrom: { kind: 'role', column: 'role' },
    },

    // ── resolved: no FK pressure, so the contributed half is never stored ─────
    {
        kind: 'action',
        section: 'actions',
        storage: 'resolved',
        table: 'contract.actions',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: ['entity'],
        systemLayer: null,
    },
    {
        // `layered-table`, and NOT by inspection: `flow_policy` is a layered-table
        // kind that references it, so a contributed policy needs a flow ROW to point
        // at. The catalog's coverage gate derives this and caught it classified as
        // `resolved` — the same misclassification that hid the storage-class defect in
        // `llm_service`, found mechanically this time instead of years later.
        kind: 'flow',
        section: 'flows',
        storage: 'layered-table',
        table: 'contract.flows',
        childTables: [
            { table: 'contract.flows/steps', declarationNameColumn: 'flow_name' },
            { table: 'contract.flows/on_completion', declarationNameColumn: 'flow_name' },
        ],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        // `resolved`: nothing in the contract or runtime planes holds a foreign key to a
        // payments service. Its credential is sealed by edge-custody, keyed by the service's
        // name, never by a `runtime.secrets` row (`docs/policies/payments.md`).
        kind: 'payment_service',
        section: 'payments',
        storage: 'resolved',
        table: 'contract.payments/services',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        kind: 'event_rule',
        section: 'events',
        storage: 'resolved',
        table: 'contract.events',
        childTables: [
            { table: 'contract.events/effects', declarationNameColumn: 'event_name' },
        ],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        // `resolved`: nothing holds a foreign key to a schedule. A rule names one by its
        // `schedule:` selector, which publish resolves, and the clock's runtime state names
        // it in `runtime."schedules/slots"`, which the clock reconciles against this table.
        kind: 'schedule',
        section: 'schedules',
        storage: 'resolved',
        table: 'contract.schedules',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        // `layered-table`, by the one rule that assigns the class: its bearer
        // credential moved out of the runtime's environment into `runtime.secrets`, keyed to
        // this declaration, which makes that store an FK dependent. The credential is the
        // tenant's own and names the declaration it was written for, so another tenant's
        // contract has nothing to point at.
        kind: 'mcp_server',
        section: 'mcp_servers',
        storage: 'layered-table',
        table: 'contract.mcp_servers',
        childTables: [
            // NOT `mcp_server_name`: `contract.mcp_servers` is keyed by `namespace`, so
            // the child names it that way too. This is the entry that makes deriving the
            // column from the table-name convention wrong rather than merely fragile.
            { table: 'contract.mcp_servers/allowed_tools', declarationNameColumn: 'namespace' },
            // A tool's arguments hang off the tool and name the server the same way.
            { table: 'contract.mcp_servers/allowed_tools/inputs', declarationNameColumn: 'namespace' },
            { table: 'contract.mcp_servers/allowed_tools/outputs', declarationNameColumn: 'namespace' },
            { table: 'contract.mcp_servers/allowed_tools/checks', declarationNameColumn: 'namespace' },
        ],
        // NOT `TENANT_NAMED` — there is no `name` column. The DDL says it in its own
        // header ("one row per (tenant_name, namespace)"), and this said `name` until
        // a round-trip probe queried the table and PostgreSQL refused. Nothing read
        // `identity` for this kind, so the drift was latent rather than harmless: the
        // secret codegen builds a foreign-key target from exactly these columns, so a
        // kind that later owns a secret would have emitted a reference to a column that
        // does not exist. `catalog-identity-columns-exist` now gates the whole census.
        identity: ['tenant_name', 'namespace'],
        dependsOn: [],
        // Its policy table names the server it grants on in `namespace`, as its children do.
        referencedAs: 'namespace',
        systemLayer: null,
        ownsSecrets: true,
    },
    {
        // `layered-table` by the one rule that assigns the class: the upstream's client secret is a
        // `runtime.secrets` row keyed to this declaration, which makes that store an FK dependent —
        // the `mcp_server` precedent, and the reason it cannot ride the `identity` singleton
        // (a column on the identity row has no key a secret could reference). Authored under the
        // same `identity` root and charged to the same section as the singleton beside it: the
        // singleton keeps `recovery`, this table keeps the list.
        kind: 'identity_upstream',
        section: 'identity',
        storage: 'layered-table',
        table: 'contract.identity/upstreams',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
        ownsSecrets: true,
    },
    {
        // NOT ceiling-bearing: the earlier ceiling design is RETIRED. `quotas` is wholly
        // the tenant's and nothing contributes a maximum into it; its relationship to
        // the plan's own limits is a validation between two independent mechanisms,
        // at another level and another moment, not a layering of one declaration.
        kind: 'quota',
        section: 'quotas',
        storage: 'resolved',
        table: 'contract.quotas',
        childTables: [],
        // A role, optionally narrowed to ONE channel — TWO columns, not a composed
        // `role@channel` string, so the narrowing can carry a foreign key.
        // The narrowing exists for `public`: a real role that needs different caps per
        // channel is expressed by declaring a role per channel and granting each `use`
        // on its own, which the elevation clamp already resolves — `public` is a
        // pseudo-role that can hold no grant, so it is the one principal that cannot
        // be split that way.
        identity: ['tenant_name', 'role', 'channel_name'],
        // The narrowing references a channel declaration, so the delete order must see
        // the graph edge: a channel goes after the caps that name it. `role` like every policy kind's:
        // no key since ADR-0141 D15 (a cap may name a pseudo-role), but a cap naming a DEFINED
        // role is that role's, and its delete takes it — a revived role carries no old cap.
        dependsOn: ['channel', 'role'],
        systemLayer: null,
    },
    {
        kind: 'schema',
        section: 'schemas',
        storage: 'resolved',
        table: 'contract.schemas',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        kind: 'constraint',
        section: 'constraints',
        storage: 'resolved',
        table: 'contract.constraints',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        kind: 'capability_declaration',
        section: 'capabilities',
        storage: 'resolved',
        table: 'contract.capabilities',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        kind: 'treatment_profile',
        section: 'treatment',
        storage: 'resolved',
        table: 'contract.treatment/profiles',
        childTables: [],
        identity: TENANT_NAMED,
        dependsOn: [],
        systemLayer: null,
    },
    {
        // ── tenant-singleton: a column on the identity row ────────────────────
        // None of these is `contributed`, and that is structural rather than a
        // choice: a capability cannot contribute a tenant's time zone, domain or
        // planning weights — it does not know them. So they have nothing to resolve
        // from and never carry a discriminator.
        kind: 'timezone',
        section: 'timezone',
        storage: 'tenant-singleton',
        table: 'contract.tenants',
        column: 'timezone',
        childTables: [],
        identity: ['tenant_name'],
        dependsOn: [],
        systemLayer: null,
    },
    {
        // The recovery method kinds the tenant offers.
        kind: 'identity',
        section: 'identity',
        storage: 'tenant-singleton',
        table: 'contract.tenants',
        column: 'identity',
        childTables: [],
        identity: ['tenant_name'],
        dependsOn: [],
        systemLayer: null,
    },
];

/**
 * The kinds a capability BUNDLE contributes — the census `CONTRIBUTABLE_KINDS` mirrors.
 *
 * The materializer reconciles this set against the bundles and refuses a name none of
 * them carries, so a kind whose platform rows no bundle can name is here only with its
 * `platformMark`, which `contributedRowsOf` reads to leave those rows out.
 */
export function contributedKinds(): readonly DeclarationKind[] {
    return DECLARATION_KINDS.filter((k) => k.systemLayer === 'capability');
}

/**
 * The column values selecting a contributed kind's CONTRIBUTED rows: `is_system`, and not the
 * platform's mark where the kind has one (`role`: `is_system AND NOT is_owner`).
 *
 * The one statement of "which rows a bundle speaks for", read by every reader of the contributed
 * set — the materializer's withdrawal check, and the name set the import seam drops from a
 * document — so a kind the platform writes too cannot be read as wholly contributed by one of them.
 */
export function contributedRowsOf(kind: DeclarationKind): Readonly<Record<string, boolean>> {
    if (kind.systemLayer !== 'capability') {
        throw new Error(`Declaration kind '${kind.kind}' is not contributed; it has no contributed rows to select.`);
    }
    return kind.platformMark === undefined
        ? { is_system: true }
        : { is_system: true, [kind.platformMark]: false };
}

/**
 * The kinds that own a secret — the source `runtime.secrets` is generated from.
 *
 * Sorted by `kind` so the generated artifacts are stable under catalog reordering:
 * a diff in `docker/schema/` should mean a kind changed, never that two entries
 * swapped places in an array.
 */
export function secretOwningKinds(): readonly DeclarationKind[] {
    return DECLARATION_KINDS
        .filter((k) => k.ownsSecrets === true)
        .slice()
        .sort((a, b) => a.kind.localeCompare(b.kind));
}

/**
 * Whether a kind's table carries the `is_system` discriminator.
 *
 * **The conjunction is the rule, and each half is doing work.** `layered-table` alone
 * would put the column on every kind no system layer writes — `profile_channel`,
 * `semantic_label` — where every row is the tenant's by construction and the
 * discriminator would be dead weight (and, worse, a column a reviewer would later try to
 * use). `systemLayer` alone would put it on the `resolved` kinds, whose system half is
 * never stored at all.
 *
 * So: **the column exists exactly where a system layer writes AND a row MUST
 * materialize for foreign keys to resolve**.
 *
 * **Either layer counts.** The reset narrows on the column, and what it must not
 * take is any row the tenant cannot author — the plan envelope as much as a bundle's
 * contribution. Both live on `contract.roles`, where the platform's rows carry `is_system`
 * beside their `platformMark`, so the wipe keeps the owner role; a column on the contributed
 * rows alone would let it delete the owner role, which is the deadlock making the platform a
 * system writer dissolved.
 *
 * The second half used to read "a capability MAY contribute", and that predicted
 * yes for 23 of 23 kinds — which is how the column reached seventeen tables while
 * eight of them held nothing contributed at all.
 */
export function isSystemDiscriminated(kind: DeclarationKind): boolean {
    return kind.storage === 'layered-table' && kind.systemLayer !== null;
}

/**
 * Every table the catalog governs — a kind's own table plus its inheriting children.
 *
 * `tenant-singleton` kinds are excluded: they are columns on the identity row, which
 * is not a declaration table and is never deleted by a reset.
 */
export function governedTables(): readonly string[] {
    return DECLARATION_KINDS
        .filter((k) => k.storage !== 'tenant-singleton')
        .flatMap((k) => [k.table, ...k.childTables.map((c) => c.table)]);
}

/**
 * Every table carrying an `is_system` column.
 *
 * The set the DDL is gated against — and that is asserted rather than
 * merely claimed: `declaration-kind-catalog-covers-schema` compares this against the
 * columns actually declared in `docker/schema/`, so the two cannot drift in either
 * direction (a table that grows the column without a kind, or a kind that claims one
 * the schema does not have, both fail). The RLS half — that the column is ENFORCED,
 * not merely present — is asserted live in data-access's `system-row-write-ownership`.
 *
 * This prose used to say `layer`, and to describe children as carrying their own.
 * Both were retired: ownership is whole per declaration, and a child is
 * reachable only through a parent that already answers whose the row is.
 */
export function systemDiscriminatedTables(): readonly string[] {
    // PARENT TABLES ONLY. A child inherits its parent's ownership and carries no
    // column of its own: `entities/fields`, `entities/fields/transitions` and
    // `channels/templates` are all reachable only through a row that already answers
    // "whose is this?". Including them was what put the column on seventeen tables.
    return DECLARATION_KINDS.filter(isSystemDiscriminated).map((k) => k.table);
}

export function kindByName(kind: string): DeclarationKind | undefined {
    return DECLARATION_KINDS.find((k) => k.kind === kind);
}

/** The singleton configuration columns a reset must CLEAR on `contract.tenants`. */
export function tenantSingletonColumns(): readonly string[] {
    return DECLARATION_KINDS
        .flatMap((k) => (k.storage === 'tenant-singleton' ? [k.column] : []))
        .sort();
}
