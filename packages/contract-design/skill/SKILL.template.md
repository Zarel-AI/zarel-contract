---
name: zarel-contract-design
description: Author, modify, and explain Zarel contracts, written in YAML. Use when creating or editing a Zarel contract (entities, roles, flows, authorization, events, schemas, capabilities) or explaining what an existing contract does. Emits validated contract YAML only — never executes or interprets contracts at runtime.
---

# Zarel YAML Contract Authoring

You author, modify, validate, and explain **Zarel contracts**, written in YAML. A contract is a
declarative specification that defines an entire tenant application — its data model, access
control, LLM behaviour, governance, flows, and event integrations. The Zarel runtime
reads the contract and configures itself; no application code is written.

## Scope (hard boundary)

- **YES**: design, write, edit, and explain contract YAML; validate it with the bundled validator.
- **NO**: do not execute a contract, simulate the runtime, "run" a flow, or interpret a contract
  as if you were the engine. This skill **emits YAML only**. What the runtime does with a valid
  contract at execution time is out of scope.

## Authoritative schema

The machine-readable schema is bundled at [`references/schema.json`](references/schema.json)
(JSON Schema, generated from the canonical Zod source). Use it for exact shapes, enum values, and
autocomplete. This document explains the semantics; `schema.json` is the source of truth for the
literal shape.

## Contract structure

A contract is a set of top-level sections, and **the schema requires none of them**. `roles` was the
last required key and stopped being one (T129): the bootstrap remainder omits `roles` BY
CONSTRUCTION, because `roles` is precisely what the privileged t=0 seed already wrote, so requiring
it made that document unparseable.

**Optional in the schema is not the same as omittable in every publish.** The validator accepts a
document the import seam will still refuse, so two rules live at that seam and nowhere else:

- **What a publish replaces is the REQUEST's `replaces`, not an absence in the document.** The request carries a
  required `replaces`, a selector: `{ kind: all }`, `{ kind: only, only: [entities, flows] }` or `{ kind: none }`. A section it
  names is replaced whole (what the document leaves out is removed, so `roles: []` and a missing `roles:` are the same "none" once
  `roles` is named), a section it does not name is kept as stored, and a document that carries a section the request does not name
  is refused naming it. `replaces` is a request field, never a YAML key, and `mode: upsert | replace` no longer exists (a request
  sending `mode` is refused naming `replaces`).
- **A grant must name a role the SAME document declares.** `authorization` is validated against this
  contract's `roles:` ∪ the owner roles ∪ the pseudo-roles `owner`/`public` — a role that exists only
  in the database, persisted by an earlier publish, is NOT a valid target. So an overlay carrying
  `authorization:` must carry the `roles:` it grants to.

A **fragment** (a document composed of what it adds, such as a birth setup's services and their `use` grants) is sent with the request's `adds` selector (default `{ kind: none }`) naming the sections it carries: they are written into what is stored and nothing is removed, and a section cannot be in both `replaces` and `adds`. A COMPLETE document replaces the sections it carries.

<!-- BEGIN GENERATED: toplevel-keys -->
A contract has **21 top-level keys** (none required):

`spec_version`, `metadata`, `roles`, `entities`, `authorization`, `llm`, `embeddings`, `payments`, `treatment`, `channels`, `mcp_servers`, `quotas`, `timezone`, `identity`, `actions`, `schemas`, `capabilities`, `flows`, `constraints`, `events`, `schedules`.
<!-- END GENERATED: toplevel-keys -->

<!-- Blocks between GENERATED markers are emitted from the Zod schema by
     generators/generate-skill-shapes.ts — do not edit by hand; run
     `npm run generate-skill-shapes`. -->

```yaml
spec_version: "1.0"          # major.minor, default "1.0"
metadata:
  name: my-app               # the tenant's name (`-`, never `_`). Falls back to the JWT tenant when omitted.
  domain: "domain_name"      # optional, max 50 chars
roles:                       # write the key on a `replace` publish, and for any role you grant to
  - name: user
    auto_assign: true        # held by every person of the tenant
entities: [...]              # your data model
```

### Semantic plane (i18n)

Human-readable `label` / `description` text is **not** in the structural contract. It lives in a
sibling `<name>.i18n.<locale>.yaml` file (metadata, roles, entities, fields, actions,
flows, events, and topic-refusal copy). The structural schemas are strict and **reject** inline
`label` / `description` keys — omit them here and put display text in the i18n sibling.

**A sidecar names only what the contract declares, in every locale.** What a contract carries and the
engine would not use is refused, never ignored: a key for an entity, field, transition, check, flow, step,
`on_completion` / `on_error` entry, identity upstream, channel template or `topic_refusals` key (only `_hard_fallback` and a
declared hard-refusal category) the contract does not declare (a typo, or a resource renamed in the contract
and not in the sidecar; "the contract" is the one the publish leaves in force, so a fragment may label what the tenant already stores), a sidecar that is of an unsupported locale or does not parse, and a body for a
channel template in the canonical locale (that body is the template's own `body`), all refuse the publish,
and `node scripts/validate.mjs <contract.yaml>` refuses them first, reading the `<name>.i18n.<locale>.yaml`
files beside the contract and printing which locales it judged (a library call judges sidecars only when it is handed them). The tenant's owner role is the platform's, and so are its labels: a sidecar that labels it is refused, and `--owner-role <name>` makes the refusal say so. Rename a resource in its sidecars in the same change.

**What people call an entity, besides its label, is its `aliases`**, in the same sibling, one list
per locale — never in the structural contract, so no language leaks into it:

```yaml
# stop_loss.i18n.es.yaml
entities:
  holdings:
    label: Posiciones
    aliases: [tenencia, acciones]
```

Aliases are an entity's only (not a field's, role's or flow's): 1–20 non-empty names per locale,
unique ignoring case. The model is told the reader's locale's aliases and the canonical (`en`)
ones; the `auto_derived` topic gate reads every locale's. Write the words a person would use and
no label covers — jargon, a singular, a synonym. An alias that repeats one of the entity's labels
adds nothing, and the publish warns (`alias_duplicates_label`); one that is another entity's label
or alias tells the model one word means two entities, and the publish warns too
(`alias_names_another_entity`).

**What a generic record verb is for is `operations.<verb>.description`**, in the same sibling and per locale — the one sentence
the verb's MCP tool and the conversation prompt carry for it. Say there when to use it, when not to, and what to read first:

```yaml
# appointments.i18n.en.yaml
entities:
  appointments:
    operations:
      create:
        description: Book an appointment once the service, the professional, the day and the time are known; read the professional's free times first.
```

The verbs are `create`, `read`, `list`, `update`, `delete` and `availability`; each is optional, and a verb with none keeps the tool's
generic sentence. A verb an action governs (an action whose `entity` and `type` name it) has the ACTION's `description` instead, and the
publish refuses a text beside it, naming the action. A rule of conduct for the model is `treatment.instructions`, never an operation's text.

## Naming rules

- All `name` fields are lowercase slugs: `^[a-z][a-z0-9_]*$` (entity/field/role/flow/etc.).
- Entity names must be ≥ 2 chars and must not collide with a reserved intent namespace, nor with an MCP tool name (`flow_instance`, `state_machine_events` — see contracts.md §2).
- **Two of your own declarations must not compose the same MCP tool name.** Record tools are
  `<verb>_<entity>` (`create`/`get`/`list`/`update`/`delete`, and only for the verbs the entity is
  actually GRANTED), and each transition field adds `request_<entity>_<field>_transition` and
  `list_<entity>_<field>_pending_approval_requests`. The namespace is flat, so the two families
  can meet: an entity named `<entity>_<field>_pending_approval_requests` granted `list` composes
  exactly what the transition surface on `<entity>.<field>` already emits, and two transition
  fields can meet the same way (`aa.bb_cc` against `aa_bb.cc`). Both refused at publish with rule
  `unique-tool-name`, naming both sources.
- **An exposed action's name may not shadow any of those either** (rule `alias-shadows-tool`),
  except the record tool for its own `(entity, verb)` pair — there the alias replaces the generic.
- Event identifiers may be dotted slugs: `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$` (e.g. `order.placed`).
- Reserved pseudo-roles usable on OPERATIONAL on-paths (`records/`, `flows/`, `llm/services/`,
  `system`): `owner` (the principal's own rows) and `public` (any principal, including the
  anonymous session). These are the **only** two pseudo-roles — `self` and `system` are not
  reserved (`system` is just an ordinary tenant-declared slug). Do **not** use pseudo-roles on
  CONFIG-section on-paths — declared roles only.

## Entities & fields

**Declare `users` in every contract**: the platform gives every person a `users` record, and a publish that omits the entity is refused
(`cannot be removed while live rows still reference it`). Declare the identity fields the people need and nothing else:
`name` (required, `unique`), and `full_name`, `email` (`unique`, `format: email`, `personal: false` when it is the sign-in identifier). A record points at a person with
`references: users`. `users` is born with no data subject and **cannot declare `data_subject: true`**: the subject of personal data is another entity (a `clients` or `suppliers` one) that
holds the personal fields.

Every entity needs `name` and `fields`. Optional: `checks`, `default_sort` — the order a list comes back in when
its caller names none, as `[{field, dir: asc|desc}]`, first entry deciding first.
Each `field` must be a stored, non-JSON field of the entity, or `created_at` /
`updated_at`.

Field `type` is one of:

<!-- BEGIN GENERATED: field-types -->
`string`, `number`, `boolean`, `enum`, `enum[]`, `date`, `datetime`, `time`, `period`, `duration`, `reference`, `reference[]`, `currency`, `address`, `geolocation`, `markdown`
<!-- END GENERATED: field-types -->

(`ref` / `ref[]` are accepted aliases for `reference` / `reference[]`.)

- `enum` fields need `options: [...]` (option values must not contain `.`).
- `reference` / `reference[]` fields need `references: <entity_name>` (must resolve to a defined entity).
- `currency` fields need `config.default_currency`.
- **Temporal types (ADR-0122) — pick by what the value *is*:**
  - `date` = a **calendar day** (`2026-01-15`, no time-of-day/zone); `datetime` = a **moment/instant**
    (`2026-11-05T09:00:00[America/New_York]` or `…Z`, DST-aware — use for `*_at` timestamps);
    `time` = a **time-of-day** (`09:00:00`, no date/zone — opening hours, cutoffs).
  - **Two span types that do NOT interchange** (mixing them is a publish error):
    `duration` = a **fixed-millisecond** span (number-backed, exact/uniform; from subtracting two
    points, e.g. `end_date - start_date`; admits numeric bounds + `non_negative`); `period` = a
    **calendar** span (ISO-8601 `P1M`/`P2W`, **no** time part, non-uniform — authored directly, no
    bounds, only structural `==`). Rule of thumb: `datetime + period` keeps the **wall-clock** across
    DST ("same time next month"); `datetime + duration` moves the exact **instant** ("N ms later").
  - **Joined to a text with `+`, a `date`/`time`/`datetime` reads as the text its field stores** (`'Due ' + due_on` →
    `Due 2026-12-10`; a `time` is `09:00:00`), decided by its type; a `duration` joins as its millisecond number, a
    `period` as `P1M`. A `datetime` joined to a text must be a field or literal, and a `? :` whose branches differ in
    type (one temporal) cannot be joined — both are publish errors.
  - There is **no interval/range/timeslot type** — compose one from scalars (two `time`s, or
    `datetime` + `duration`, etc.). Full algebra: `docs/contract-reference/yaml_contract_reference.md` §4.6.
  - **Temporal functions (NG-002)** in `compute`/`checks` expressions: clock `now()`→`datetime`,
    `today()`→`date` (**`checks`-only** — a computed `now()` is a publish error, computed fields must
    be deterministic; the headline `expression: 'appointment > now()'`); extractors
    `year/month/day(date|datetime)`, `hour/minute/second(time|datetime)`, `weekday(…)`→`number`;
    casts/ctors `date(dt)`|`date(y,m,d)`, `time(dt)`|`time(h,m,s[,ms])`, `datetime(date,time)`,
    `period(y,m,w,d)`, `duration(d,h,m,s)`; plus `abs/ceil/floor/round/min/max` (dimension-preserving).
    A wall-clock extractor over a `datetime` needs a **field / literal / `now()`** operand (not a
    computed datetime). `today()`, `datetime(date,time)` and `hour(now())` read the contract's root `timezone:`, and publish
    refuses them without it. Unknown or ill-typed calls are publish errors. Full catalog: §4.7.
- **`as_of`** is the day a computed field is read for, a `date` the engine supplies, because `now()` and `today()` are refused in one:
  the slot's date in an event rule that follows a `schedule`, today anywhere else, in the root `timezone:`, which it requires. A field
  that reads it (`last_day < as_of`, `due_day == day(as_of)`) has one value per day, so it is `strategy: read` with `cache: false`.
- Computed fields: `compute: { expression, strategy: write|read, cache: true|false }`. A computed
  field must not be `required`, and computed expressions must not form cycles across entities. A
  `strategy: write` field reads only its own record: to read another record, declare it `read`. A
  **policy the rules read** (a ratio, a limit, a score floor) is not a literal in an expression but a
  field of a **single-record entity** (`records: { single: true }`), read by the entity's name in a
  computed field, a check or a `rule_engine` condition: `requested_amount <= account.current_limit *
  credit_policy.approval_ratio`. It is read as a referenced record is, `null` when the entity holds
  none (guard it with `!= null`), and a change of it is a record write that changes the next verdict
  with no publication. Its name must not also be a field of the declaring entity, and a `strategy:
  write` field may not read it. A reader of a `read` field over it that may not read the entity
  whole needs the field named in its grant's `fields`, as for a reference. A webhook's `payload.include` cannot name a `read` field. **A computed field must yield the type it
  declares**, or publish refuses it: `quantity * unit_price` over two `number`s is a `number`, so
  a `total` declared `currency` needs a `currency` operand (`money · number` is `money`), and
  `items.max(due_date)` over a `date` is a `date`. Nothing is compared when the declared type is
  `reference`, `reference[]`, `address` or `geolocation`, when the expression's type is `unknown`
  (the `min`/`max` of a `string`), or when the whole expression is a string literal that reads as
  the declared temporal type.

```yaml
entities:
  - name: tickets
    fields:
      - name: title
        type: string
        required: true
        constraints:
          min_length: 3
          max_length: 200
      - name: priority
        type: enum
        options: [low, high]
        default: low
      - name: is_high_priority
        type: boolean
        compute: { expression: "priority == 'high'", strategy: read, cache: false }
```

### Field value constraints

Per-field, single-value conformance goes under `constraints` (closed + type-aware — only keys
valid for the field's `type` are accepted; an unknown or type-mismatched key fails validation):

- string / date / markdown: `min_length`, `max_length`, `pattern`, `format`
- number: `minimum`, `maximum`, `exclusive_minimum`, `exclusive_maximum`, `multiple_of`
- currency: the `number` keys, plus `currency_codes` (the ISO 4217 codes the field may hold, top level only; a payment block's service currency is judged against it, and `config.default_currency` must be one of them)
- `reference[]`: `min_items`, `max_items`, `unique_items`
- any type: `unique` (DB uniqueness, top-level only) and composition operators `all_of`,
  `any_of`, `one_of`, `not` (which nest the same per-type constraints; `unique` is not allowed inside them)

`required` is a field-level flag (presence), not a constraint.

### Field binding DSL

`binding` makes a field's value authoritative regardless of what an LLM proposes. Exactly one of
three forms, each a block that names its `kind`, and a field cannot declare
both `compute` and `binding`:

- `binding: { kind: bind, from: actor.user_name }` or `{ kind: bind, from: actor.tenant_name }` — server derives the
  value; any proposed value is overwritten.
- `binding: { kind: assert, rule: "value <= quote.cap" }` — the proposed `value` must satisfy a DSL rule,
  else 422. Identifiers are restricted to `value`, `persisted.<field>`, and `<reference>.<field>`,
  where `<reference>` is a single `reference` field of this entity and `<field>` a field of the
  record it points at, read-computed fields included. Guard nulls with `!= null` / `== null`.
- `binding: { kind: immutable }` — once set non-null, the value cannot change (use it to
  anchor a reference that an `assert` depends on).

### Entity-level checks

`checks` are write-time guards over the whole record and its referenced records. Each:
`{ name (unique per entity), kind? (guard|limit|exclusive, default guard; a `limit:` or `exclusive:` block belongs to the check of that kind), on: [{ kind: verb, verb: create|update|delete } | { kind: transition, transition: <field>.<from>-><to> } | { kind: update, update: [fields] }], expression? (boolean, default `true`),
approved_by? (nobody | actor | others; default nobody), approvers? (≥ 1, only with others), approval_timeout_seconds?, approval_reminder_seconds?, message (i18n key),
details?: [{ label, expression }] }`. The `expression` uses the computed-field grammar (reference
navigation, forward `coll.count()` aggregation over a `reference[]` field, comparisons, `and` /
`or`), plus `persisted.<field>` — the value BEFORE this write — on any check that is not
`create`-only, and `actor.user_name` / `actor.tenant_name` — who makes the write, `null` for a writer
with no identity, so a rule held to the writer says `actor.user_name == null or …`. `actor.user_name` is the platform's opaque reference to
a person, never what a field of `users` holds: to ask "is this record mine", declare a computed boolean over the reference,
`is_mine: { compute: { expression: "employee == actor", strategy: read, cache: false } }`, and read it in the check (`is_mine != true` refuses
a request for somebody else, `is_mine != false` a decision on one's own) and in a grant's `when`. An amount of `currency` compares with
money only, so "is it zero" is `price <= price * 0`. **Never a reverse aggregation** (`entity@backRef.count()`) in a check or in a composed
computed expression — publish refuses it, because only a computed field whose WHOLE expression it is
can read another entity's rows. Declare it as that computed field (`clients.app_count:
apps@client.count()`) and read the field (`client.app_count >= 5`). That field is one SQL aggregate,
so its value and filter read only the other entity's own `number`/`duration`/`date`/`string`/`boolean`
fields with literals, arithmetic and comparisons — no navigation, function call, `reference`,
`datetime`, `time`, `period` or `currency` operand; each operator between operands of one type, text
compared only with `==`/`!=`, every condition a boolean (`units != 0`, not `units`); `sum`/`avg` only
of a number or duration, `min`/`max` also of a date. `count` reads no value: its condition is the
filter, the second argument (`apps@client.count(1, status == "active")`).

A reverse aggregation may follow a **chain of stored references** after the `@`, when its rows reach
the owner through their parents: `cash_accounts.withdrawn: withdrawal_requests@account.cash_account.sum(amount, status != 'rejected')`
reads the withdrawals whose `account` is a payout account whose `cash_account` is this record, so
a withdrawal carries no copy of its parent's `cash_account` and no check holds the copy to its parent.
The first link is a field of the aggregated entity, each next one a field of the entity the link
before references, and the last references the entity that holds the aggregation. Every link is a stored
scalar `reference` (never computed, never `reference[]`, never `personal`), and there are at most **3**
links; publish refuses a longer path, naming the limit. It is still one SQL aggregate, the same
placement rules apply (a read-computed field, never a check), and the filter and a lookup's
`<reference>.` root work as with one link.

**An aggregate of no rows is empty, not zero** — by the language's design: `count` of none is `0`, but `sum`, `min` and `max` of none
are `null`, so `total > limit` is not true over no rows and a check on it does not fire. Write the empty case where it matters:
`rows.count() == 0 or rows.sum(amount) <= limit`.

**TRIGGER POLARITY — the single most important thing to get right.** A check's `expression`
describes the situation you are guarding AGAINST, and the `effect` fires when it is **TRUE**. Write
the bad case, not the good one:

```yaml
    checks:
      - name: end_after_start           # deny (the default): fires when the range is VIOLATED
        on: [{ kind: verb, verb: create }, { kind: verb, verb: update }]
        expression: "start_date != null and end_date != null and end_date <= start_date"
        message: end_after_start_required
```

Read it as "if this is true, do the thing". An invariant phrased the old way ("the condition that
must hold") now fires on exactly the writes it used to allow.

**One key says who decides: `approved_by`.**

- **`approved_by: nobody` (the default)** — a fired check refuses the write.
- **`approved_by: actor`** — the person writing confirms their own act. Instead of rejecting, the write stops and returns
  `409 confirmation_required` with a prompt and a consent token; re-sending the identical write with the token
  commits it. Every actor who reached the check is asked (the grants have already decided who may write); to spare a
  role or a state, say so in the check's `expression` (`... and not actor.has_role('system')`). With nobody present to
  ask (an unattended run, an API key) the write is refused, never held. Beside a fired `others` on the same write it asks nothing more:
  the write is held, and the signature carries it out.
- **`approved_by: others`** — other people decide. The write is HELD for an approval request whoever acts, a present person
  included, who never counts among the signers. Who may sign is a role granted `approve` on the entity, whose `checks` selector names the check (or whose `transitions` selector names the transition, for an explicit transition request). `approvers: N` (≥ 1, default 1, only with `others`)
  needs N DISTINCT deciders, one rejection rejects, the originator never counts; `approval_timeout_seconds` and
  `approval_reminder_seconds` (≥ 300, shorter than the deadline) bound the request. Absent, the hold stands seven days; at most 30 days (`approval_timeout_seconds: 172800` for two days).

`approvers`, `approval_timeout_seconds` and `approval_reminder_seconds` beside any other `approved_by` are refused. The retired keys
`confirmation`, `approval`, `effect`, `confirm_roles`, `timeout_seconds` and `remind_every_seconds` are refused, naming their successor.

```yaml
    checks:
      - name: confirm_full_approval
        on: [{ kind: verb, verb: update }]
        expression: "approved_amount != null
                     and approved_amount != persisted.approved_amount
                     and approved_amount >= persisted.billed_amount"
        approved_by: actor
        # every writer who reaches the check is challenged
        message: confirm_full_approval
```

**A check a headless flow can reach needs `approved_by: others` and a role granted `approve` on it.** The request is decided by
the holders of an `approve` grant whose `checks` selects the check, never `public` or `owner`. A check
with `approved_by: actor` has nobody present to ask, so publish refuses a headless flow that can reach it.


**Gate on the transition, not the state.** An update check is evaluated over the MERGED view —
`persisted` fields overlaid with the requested ones — so a field the caller never sent is still
present. A condition written purely over state is therefore STICKY: the guard above without its
middle clause re-fires on every later edit of an already-approved claim, demanding fresh consent
for a write that changes nothing it gates. Add the change predicate
(`x != persisted.x`) whenever the condition would otherwise stay true after the write it is
about. `entity.checks` compile in `engine` mode, where `==`/`!=` are strict and do not propagate
null, so the predicate still fires on the first write that sets the field.

**Check that the guard can actually fire.** A `binding.assert` on the same field runs BEFORE
checks and DENIES, so the guard only ever sees writes the assert already allowed. The example
above pairs with `assert: "value <= persisted.billed_amount"`, so the guard's `>=` fires at
exactly the boundary the assert still permits — paying the claim in full. An earlier version of
this contract asserted `<= billed` while the guard fired above `billed * 1.2`: those sets are
disjoint for every non-negative bill, so the guard was **dead on every input** — silently,
because nothing in its own declaration is wrong. A guard's reachability is a question about all
the gates on that field, and the fix is to re-aim the GUARD: raising the assert to make room
would turn a routing threshold (who approves) into a payout ceiling (what may be paid).

The prompt shown to the human is the guard's i18n `description`, under
`entities.<entity>.checks.<check>.description` in **every** locale sibling (a missing one fails
`lint:arch`). Omit `expression` for an unconditional confirm — it defaults to `true`, i.e. always
fires.

**Guard optional operands.** The grammar is three-valued: a comparison against a null operand
yields null, which is falsy, so under trigger polarity the guard **does not fire and the write
proceeds ungated**. On an optional field, say so explicitly — `approved_amount != null and …`. The
parser warns when you forget.

Naming by effect: a rule about **one field's value** → field `constraints`; a rule spanning
**≥ 2 fields or any reference** → entity `checks`; field-injection defense → field `binding`. Set
`on: [{ kind: verb, verb: create }, { kind: verb, verb: update }]` for a cross-field range (a create-only range check silently bypasses
updates).

## Roles

```yaml
roles:
  - name: user
    auto_assign: true
  - name: agent
  - name: admin
```

Only `name`, `auto_assign`, and `assumable` are structural (display text is i18n). A role marked
`assumable: true` may be named as the `as_role` of an event `flow` effect (definer-rights
elevation — see Events, ADR-0120 §6). The schema mandates none — but any role you grant to must be declared
here in the same document. See Contract structure above.

## Authorization

All access control lives under the top-level `authorization` key: a **list**, one
entry per role, each carrying that role's `grants`. A grant names an `on`-path and
the `actions` permitted on it.

`role` and `on` are **values**, not map keys — the same convention as
`roles[].name`, `entities[].name` and `llm.services[].name`. That is what
lets the published `schema.json` state the vocabulary: with the on-path in key
position a schema can only describe the *shape* of a key, never the closed set of
permitted values. A role may therefore be named anything, including `role`, `on`,
`grants` or `actions`, with no escaping.

**The tenant's owner holds the role `admin`, which no contract declares, and it holds only what the contract grants it.** Always write an `admin` entry:
`use` with `scope: [contract, runtime]` on every `llm/services/<name>` (the Dashboard's assistant is the contract plane's), and `create`, `read` and `list` with
`fields: { kind: all }` on every entity of the contract. A restore of sample data creates each row as the importer, and a value the importer's grant does not let it create is
dropped from the row, with only "The item was refused." to say so. The owner's own person is `users` id 1, so sample people start at 2, and a row that
references another of its entity (a person's `manager`) comes after it.

**A field computed from records the role cannot read whole is granted by name.** A `read` or `list` of `{ kind: all }` over such a field (a count of other
people's registrations, the sum of lines not shown yet) is refused at publish: list the fields instead, with it if the role should see it, without it if not.
When the role should see it only from some state on, leave it out and grant a computed field that is `null` until then (`was_sent ? total : null`).

### On-paths

**Config sections** — gate editing the contract itself. Actions `read` / `update`.

<!-- BEGIN GENERATED: authorization-spec-sections -->
`metadata`, `entities`, `roles`, `actions`, `schemas`, `capabilities`, `flows`, `constraints`, `events`, `schedules`, `llm`, `embeddings`, `payments`, `treatment`, `channels`, `channels/keys`, `mcp_servers`, `quotas`, `timezone`, `identity`, `identity/keys`, `labels`, `authorization`
<!-- END GENERATED: authorization-spec-sections -->

Use declared tenant roles only on config on-paths — no pseudo-roles.

**Operational roots** — gate operating the running app:

- `records/<entity>` — actions `create`, `read`, `update`, `delete`, `list`,
  `assign_owner`, `erase` (the `data_subject` entity only: erases a data subject; no qualifier; never `owner` or `public`), `availability` (free intervals only; needs an exclusion declaring `within`; never `owner`; it is also the assistant's tool
  `availability_<entity>`, so grant it to every role that books in a conversation). `read` opens one record by its id and `list` the collection: a role that does both holds both. Every statement is a map and writes each qualifier the action takes: `fields: { kind: all }` or `fields: { kind: only, only: [{ field: <name> }, …] }`
  (`assign_owner` names no field; `approve` has no `fields`: it writes `transitions` and `checks` selectors, both required). `owner` scopes to
  records the actor owns. `assign_owner` lets a role create records of that entity
  owned by someone else (an invitation shell); without it a create's owner is the actor.
- `flows/instances/<flow>` — actions `trigger`, `resume`, `inspect` (a caller's own runs), and `read`, `answer`
  (the runs other people started; see the runtime resources below).
- `llm/services/<service>` — action `use`, optionally scoped
  `scope: [contract, runtime]` (a bare `use` means `[runtime]`).
**Runtime resources** — what the runtime keeps, each a path with its own verbs. A grant names the path and a
standard verb; a path or a verb outside this table is refused:

| `on` | Verbs | What they admit |
| --- | --- | --- |
| `audit/traces` | `read` | every trace, its events and its evidence bundle, refused writes included |
| `audit/refusals` | `update` | mark a refused write as a case every later proposal of the contract is run against |
| `audit/checkpoints` | `read` | the chains' signed heads, never an event |
| `audit/coverage` | `read` | how many recorded writes a chain attests |
| `flows/instances` | `read`, `answer` | every flow's runs: read them, or answer a callback of a run the caller did not start |
| `flows/instances/<flow>` | `read`, `answer` | the same, for that flow's runs alone |
| `schedules/firings` | `read` | each schedule's firings, what they ran and its next slots |
| `roles/assignments` | `update` | grant, change and revoke a person's role |
| `credentials/<kind>` | `read`, `update` | a credential of that kind: `llm_service`, `embedding_service`, `mcp_server`, `payment_service`, `identity_upstream`, `channel` |
| `identity/codes` | `create` | issue the code that sets another person's password |
| `events/subscriptions` | `update` | create, change and remove a webhook subscription |
| `channels/bindings` | `verify` | attest that a channel account is the person it is bound to |
| `channels/directives` | `read` | the channel egress outbox, metadata only |
| `payments/issues` | `read` | what payments left unsettled |
| `payments/transactions` | `retry` | run a refused payment outcome again |
| `records` | `assign_owner` | the tenant-wide form of `assign_owner`: create a record of any entity owned by someone else (a restore, a seed) |
| `system` | `import_tenant_data`, `promote_contract` | the tenant as a whole: import a snapshot of its data; ask for the attested contract of a tenant that granted this one a copy |

- Each node is matched on its own: `flows/instances/refund_flow` reaches that flow's runs and no other flow's, and
  implies nothing on `flows/instances`. Grant the narrowest node the role needs.
- `update` on `credentials/llm_service` and `credentials/embedding_service` writes `providers`:
  `{ kind: all }` or `{ kind: only, only: [anthropic] }`. No other runtime verb takes a qualifier: write `{}`.
- Never a pseudo-role's: `update` on `audit/refusals`, `answer`, `create` on `identity/codes`, `verify`,
  `assign_owner` on `records`, `import_tenant_data`. Granting `read` on `audit/checkpoints` or `audit/coverage` to
  `public` is how a tenant publishes evidence a third party checks with no account.
- `answer` on a flow's runs is the grant of the API key an external system answers an `event_request` with; it
  reads nothing, which `read` does.
- `on: system` takes only its two verbs. `view_traces`, `manage_credentials` and the other actions it once held
  are refused, naming the path and verb that replaced each.

There is **no `spec` / `runtime` split**: a grant is `(role, on-path)`, and the
plane is not a structural axis.

### Shape

```yaml
authorization:
  - role: admin
    grants:
      - on: entities
        actions: [{ read: {} }, { update: {} }]
      - on: audit/traces
        actions: [{ read: {} }]
      - on: credentials/llm_service
        actions: [{ read: {} }, { update: { providers: { kind: all } } }]
  - role: agent
    grants:
      - on: records/tickets
        actions:
          - create: { fields: { kind: all } }
          - read: { fields: { kind: all } }
          - update:
              fields:                      # attenuated action
                kind: only
                only:
                  - field: status
                    transitions: { kind: all }   # a field with a state machine declares the transitions it opens
                  - field: assignee
  - role: owner
    grants:
      - on: records/tickets
        actions: [{ read: { fields: { kind: all } } }]
  - role: user
    grants:
      - on: flows/instances/intake_flow
        actions: [{ trigger: {} }]
```

Rules: a role appears at most once; an `on`-path appears at most once within a
role's grants; an action appears at most once within a grant; `grants` and
`actions` are non-empty.

### Letting each person read the rows that concern them

A record has ONE owner (`owner_name`), so an `owner` grant serves one person per row. A row that concerns several people (a lease its
renter and its property's owner both read, an appointment its customer and its professional both read) carries a reference to each of
them, and each role's grant says which rows it opens with `when`: the name of ONE boolean field of the record, on `read`, `list`, `update`
and `delete` (and `create`, over the values written). A computed boolean may read `actor`, the person acting, so it has a value per reader:

```yaml
entities:
  - name: leases
    fields:
      - { name: renter, type: reference, references: users, required: true }
      - { name: property_owner, type: reference, references: users, required: true }
      - name: is_my_lease_as_renter
        type: boolean
        compute: { expression: renter == actor, strategy: read, cache: false }   # one value per reader: read strategy, never cached
      - name: is_my_lease_as_owner
        type: boolean
        compute: { expression: property_owner == actor, strategy: read, cache: false }
authorization:
  - role: renter
    grants:
      - on: records/leases
        actions:
          - read: { fields: { kind: all }, when: is_my_lease_as_renter }
          - list: { fields: { kind: all }, when: is_my_lease_as_renter }
  - role: property_owner
    grants:
      - on: records/leases
        actions:
          - read: { fields: { kind: all }, when: is_my_lease_as_owner }
          - list: { fields: { kind: all }, when: is_my_lease_as_owner }
```

A row the `when` leaves out does not exist for that reader (`404`, and absent from a list). `when` narrows and never widens; `false`, `null`
or a field that cannot be computed is no match. A transition inside an `update` grant may carry its own `when` besides.

## State transitions (field-level)

A field of any type may declare `transitions` (a state machine on that field). Each transition:
`{ name: <from>-><to>, as?, writes?, requires_reason?, after?, opens? }`; `after` is `{ kind: span, span: P1D }` or `{ kind: field, field, unit }`.

- `actions` names the `update` actions that may take the transition (non-empty when present). A write
  through a named action moves the field only along a transition naming it, and a transition without `actions`
  is taken by no named action (see `actions` below).

- The field must have a `default` (the initial state), and the default must appear as a `from` in
  at least one transition. **A record is born at that state**: a create or an import states no other value for the field (it is
  dropped from an import by a role that may not create it, and refused from a create), so data that must stand later in the cycle
  is created at the initial state and taken through its transitions.
- For `enum` fields, every `from`/`to` must be a declared option.
- **A transition names no role.** Who takes it is the `update` grants of `authorization:` on
  `records/<entity>`: the transitions live INSIDE the `fields` entry of the state field they move,
  `- update: { fields: { kind: only, only: [{ field: status, transitions: { kind: only, only: [{ transition: 'open->submitted', when?: <boolean field> }] } }] } }`
  (no `<field>.` prefix). A field with a state machine MUST declare `transitions` (`{ kind: all }` for every one; there is no default),
  a field without one must not, and an `update` has no grant-level `transitions`. `fields: { kind: all }` is every field with every
  transition; restricting one field's transitions means listing the fields (there is no "all except"). An `update` whose `fields`
  omit the state field takes no transition. The two pseudo-roles still exist as grant roles:
  - **`owner`** — a grant to `owner` opens the transition to the record's owner (matched via `owner_name`)
    alone. Ownership is a per-record fact, not an assignable authority, so a transition only the owner
    takes is never escalated to a human approver: if the actor is not the owner it is denied outright.
  - **`public`** — any principal, including the anonymous (not-logged-in) session, may drive it.
  - In the tool catalog, a `public` transition is visible to everyone; an `owner` transition is coarsely
    visible to any principal (the per-record owner check runs when the transition is actually
    driven — a non-owner who sees it is denied), mirroring how owner-scoped entity actions are shown.
  - The key `allowed_roles` is retired and refused by name.

```yaml
      - name: status
        type: enum
        options: [open, submitted, closed]
        default: open
        transitions:
          - name: open->submitted
          - name: submitted->closed
# authorization (the `update` grant's `fields` entry for `status`):
#   owner `{ field: status, transitions: { kind: only, only: [{ transition: 'open->submitted' }] } }` (only the record's owner submits it),
#   agent `{ field: status, transitions: { kind: only, only: [{ transition: 'submitted->closed' }] } }`
```

A transition may carry `requires_reason: true`: the write must send a non-empty `reason`, or it is refused. The reason is checked
and then kept only on the approval request the transition raises; it is NOT stored on the record, so a contract that must keep why a
record was rejected declares a field for it (`decision_reason`) and a check that refuses the transition while it is empty (and, where a record can be
decided twice, while it equals `persisted.decision_reason`, the words an earlier step left). That field is never called `reason`: an update
takes `reason` as this argument, so publish refuses an update grant or action that names such a field. It carries no go-ahead: to pause a state change for a
human, declare a check on the transition, `on: [{ kind: transition, transition: status.submitted->closed }]` with `approved_by: actor` (consent of the person
taking it) or `others` (held for approvers). Since a headless `system` actor holds no human role, a transition only `system` takes
must not be asked of a person with `actor` — nothing could ever satisfy it. The prompt is the check's
i18n `description`.

A check on a transition runs only when the state moves, so it does not protect a field afterwards: whoever may write `payment_reference` while paying may
rewrite it once paid. Hold it with a check on the field, `on: [{ kind: update, update: [payment_reference] }]` and
`expression: "persisted.status != 'approved'"`.

A check on a transition confirms a state change; a check on `delete` or `update` confirms the rest (a delete,
or a condition over values). A guard fires on a CONDITION, never on an action's name — an action
that writes no field has nothing to guard.

## Runtime (LLM engine, assistant treatment, profiles)

`llm` is the LLM **ENGINE** only: `services` is a non-empty array of LLM services (there
is no scalar `provider`/`model`, and — per ADR-0133 — no nested `assistant`). Each service:
`{ name, provider (a slug naming a provider the deployment installed: `anthropic` and `gemini` ship with the engine), model, priority (lower = preferred), temperature?, max_tokens? }` (no root-level `llm.temperature` or `llm.max_tokens`). **API keys are never in the contract** — they come from
environment/credentials.

`treatment` is the baseline conversation **TREATMENT** (behavior + presentation), lifted
out of `llm`. Behavior fields:

- `persona` (max 2000 chars) — replaces the default system-prompt preamble.
- `instructions` (≤ 20 items, ≤ 500 chars each) — the ONE list of rules, injected as numbered
  rules after the platform's own invariants. The platform already says: never state a value the
  result data does not hold, never ask for an internal identifier, and which language to reply in —
  do not restate them. The old `response_instructions`, `base_response_rules` and
  `data_integrity_rules` lists are refused.
- There is no term list here: what people call an entity is its `aliases` in the i18n sibling
  (see *Semantic plane*).
- `topic_scope` (optional pre-LLM topic gate): `strategy` (`auto_derived` default,
  `embedding_similarity`, `llm_classifier`), `description` (required for the non-default
  strategies; also requires `embeddings` for `embedding_similarity`), `confidence_threshold`
  (0–1; only with `llm_classifier` or `embedding_similarity`, refused under `auto_derived`),
  `off_topic_instruction`, and `hard_refusals` (fail-closed regulatory tier:
  `confidence_threshold` clamped to `[0, 0.7]`, `categories: [{ name }]` with unique slugs). The
  classifier `description` and each category's deterministic `control_message` live in the i18n
  sibling under `topic_refusals` (plus `_hard_fallback.control_message`) — never in this file.
- `drift_detection: { max_turns_without_domain_action: 1–20 }` (optional).

Presentation fields (same shape on the baseline and on every profile): `style` (`tone`:
`formal|neutral|casual|technical`, `verbosity`: `low|medium|high`, `greeting`,
`signature`, `emojis`: each `include|omit|model_decides` (default), `max_length`), `format` (`type`: `text|markdown|json|structured`,
`envelope`: `none|conversation_message|email|raw`), `output` (`forbid_text_body` — json/structured
only), and `locale`. Coherence: json format is
incompatible with `greeting: include`, and `forbid_text_body: true` is incompatible with
text/markdown. A treatment hides no field: keep a record's field from a reader by leaving it out of
the `fields` selectors of that role's `read` and `list` grants. Keep it from the model by declaring
`model: reference` or `model: absent` on the field. One that declares nothing is the strictest of
`reference` when `personal` or `users.name`, and what it computes or binds from, so `is_adult` over a
`personal` `birth_date` is hidden too: say `model: visible` when the assistant must reason over it. A write takes a hidden value by `bind`. A field of type `address`, or with `format: email`, `phone` or `identity_document`, must declare `personal: true` (a person's value) or `personal: false` (a business one, or the sign-in identifier that is `unique`): publish refuses it otherwise.

`treatment.profiles[]` are named **partial overrides** of the baseline treatment — same shape plus a
unique slug `name`. A profile names its `channels`; the runtime resolves the effective treatment as
`treatment ⊕ profile` (field-level merge, most-specific wins; list fields append). There is no
`match`/`priority` — a profile claims its channels by name, one profile per channel.

Two runtime **singletons** (not part of the treatment, not profile-overridable): `timezone`
(a validated IANA identifier — the single tenant-timezone source zoneless `datetime` values resolve
against, NG-003) and `treatment.rails` (`coercion.enforce_machine_format` /
`coercion.enforce_email_envelope`, `safety.require_structured_for_machine_audience`).

```yaml
llm:
  services:
    - name: default
      provider: gemini
      model: gemini-3.5-flash-lite
      priority: 0
treatment:
  persona: "You are a support desk assistant."
  instructions:
    - "Answer in the register of a support desk."
  style: { tone: neutral, verbosity: medium }
  format: { type: markdown }
  profiles:
    - name: api_json
      channels: [api]
      format: { type: json }
      output:
        forbid_text_body: true
  rails:
    coercion: { enforce_machine_format: true }
timezone: America/New_York
```

## Governance — DISSOLVED

There is no `governance:` root (ADR-0144). What it held is declared where it is configured:

```yaml
actions:
  - name: update_order_status
    preconditions:
      - { op: entity_exists, entity: orders, scope: owner }

quotas:
  - role: public
    max_chained_actions_per_turn: 1          # 1 = the assistant does not chain
    composite_write: { max_depth: 3, max_records: 20, max_duration_ms: 2000 }
```

### Conversation ceilings

`quotas[]` also caps conversation per role, as a `caps:` list of `{ measure: turns|tokens|messages,
scope: user|total, window: session|day|month, max }`. The metered combinations are turns/user/session,
turns/user/day, turns/total/day, tokens/user/session|day|month, tokens/total/day|month and messages/total/day|month (the messages a `message` effect sends); any other
is refused, and so is a duplicate. `scope: user` caps each actor and `scope: total` the whole class.
The effective cap is the MAX over the actor's roles, and a role with no cap wins it, unless an entry
says `enforcement: hard`. A hard entry's caps bind every actor holding the role, whatever else that actor
holds, and a refusal by one is chained as evidence. `enforcement` is `soft` (the default) or `hard`;
a role that declares no cap writes `caps: []` (unlimited), and a `hard` entry with no `caps` is refused.

```yaml
quotas:
  - role: public
    enforcement: hard
    caps:                                    # every actor holds `public`: the tenant's ceiling
      - { measure: tokens, scope: total, window: month, max: 20000000 }
  - role: claims_triage_key                  # a role held by one API key: a per-key ceiling
    enforcement: hard
    caps:
      - { measure: tokens, scope: user, window: day, max: 200000 }
```

Do not author `enforcement_mode`, `scoring_weights`, `planning_adaptive_triggers`,
`max_cumulative_tri`, `planning_mode`, `max_actions_per_envelope`, `composite_limits`,
`planning_limits` or `execution_limits` — the schema is `.strict()` about the roots and those
keys reach nobody.

## Actions

There is no `process_model` and no `phases:` — both are refused by name at publish. A record's lifecycle
gate is the state machine's (`transitions` on the field); a tenant-wide phase gated nothing per record.

`actions` are first-class actions referencing an entity by name:

```yaml
actions:
  - name: edit_request
    entity: requests
    type: update
    expose_as_mcp_tool: true       # the model reaches it as a tool of its name
    preconditions:
      - { op: entity_exists, entity: requests }
    effects:
      writes:                      # its whole input: what its tool and form take
        - { entity: requests, field: note }
```

Actions carry no `risk` block. There is no risk score and no confirmation flag on an action:
whether a write needs a human is declared per-CONDITION as a `confirm` guard (above), not per-action
as a number.

An action's `type` must be a real entity verb — `create`, `read`, `update`, `delete`, or `list`
(the dispatcher synthesises an entity intent from it). Several actions may cover one (entity, type)
pair, and once one does, every write of that verb names its action, on every door, even when there
is only one: a generic `update_<entity>` or a bare `/runtime/records` write of it is refused
`action_required`. A `create` or `update` action declares `effects.writes`, the closed list of the
fields it writes, which is its whole input: each a stored field of its own entity, never a computed
one, and on a `create` never a field with `transitions` (a record is born at its initial state; an
`update` action moves it). A write through the action stating another field is refused. An action that moves a field with
`transitions` is declared by the transition, not in `actions:`: `- name: pending->approved` with `as: approve_request` and
`writes: [<other fields>]` is that `update` action, taken only along the transitions that name it; a transition without
`as` is taken by no named action. A `read`,
`list` or `delete` action declares no `writes`. Precondition `op`: `entity_exists` only — a question about whether a record of the entity exists;
`entity_state`, `entity_state_not` and `field_present` read a record's state and are refused by name
(that gate is the state machine's). `preconditions[].entity` must reference a defined name.

## Schemas, capabilities & flows

`schemas` are transient schemas for flow-step validation: a `fields:` list in the **field vocabulary**
(the entity field types and what a field declares of them — `options`, `references`, `constraints`, and a
flag making the value mandatory — no `integer`, `object`,
`array`, `format` or `nullable`; a whole number is `number` with `constraints: { multiple_of: 1 }`); every
entry is an object, and `take: [names]` beside `fields:` names the fields of the entity `from:` names whose
own declaration the schema takes. `flows[].trigger.inputs` are declared the same way (`type` required). A validated value may
carry only declared keys. They are referenced by `schema_ref`.

`capabilities` are typed building blocks for flow steps (6 types; a step that writes a record names an `action:` of the tenant's instead of a capability):

- `llm` — `config.prompt_template`; optional `output_schema`, `on_low_confidence` (no `temperature`: an llm capability's config is closed)
- `validation` — `config.schema_ref` (must exist in `schemas`); optional `on_failure: abort_flow|continue`. The step's `input:` map is what is judged, so every property the schema requires must be a key of it. A `{{trigger.payload.<name>}}` in a conversational flow must name a declared `trigger.inputs` entry
- `rule_engine` — `config.rules` (≥ 1, each `{ condition, output }`); optional `config.default`
- `observability` — `config.captures` (≥ 1)
- `event_request` — `config.event_name`; optional `timeout_seconds`
- `external_tool` — `config.tool` (`<namespace>.<tool>` of an `mcp_servers[].allowed_tools` entry) and `config.on_unknown` (a **step of the same flow that depends on the tool step**, never the calling step: where the run continues when the call may have left and its outcome is not known — nothing defaults it, and the tool step is never re-run). **Headless flows only**, over a server run `as: tenant`; the tool names `resolve_roles` (who settles an unknown outcome, a role a person can hold); every guard of the tool that asks a human names `approval.roles`; the event rule that starts the flow has an `as_role` holding `execute` on `mcp/<namespace>/<tool>`. The tool declares its answer as `outputs:` (`name`, `type`, `required`, `options` — same types as `inputs` but no `reference`), which a later step reads as `{{state.<output_key>.<name>}}`; the server's advertised `outputSchema` must say exactly that. For the third party's own idempotency, an input of type `string` may `binding: { kind: bind, from: call.idempotency_key }`: the key of one `(run, step)`, stable across retries. Worked example: `docs/plans/payments-examples/headless-external-tool.yaml`

`flows` are deterministic multi-step workflows. `trigger.type` is `conversational` or
`headless`; a `conversational` trigger requires `intent` (a natural-language description of when to
enter the flow) and may set `confidence_threshold` (0–1); `entry_instruction` no longer exists and is refused. `steps` form a
DAG via `depends_on` (no cycles), each step names exactly one of a `capability` and an `action`, provides `input` (string→string
map, templated), and optionally an `output_key`. Templates: `{{state.key}}`, `{{trigger.user_message}}`,
`{{context.tenant_name}}`. Each `on_completion` entry requires a unique `name`. Its reply is not structural: it is the
entry's `control_message` in the i18n sidecars (`flows.<flow>.on_completion.<name>.control_message`), which the user
receives verbatim (entries evaluated in order; first matching `condition` wins). A step's optional
`on_error.action` is `abort_flow`, `fallback` (with a `fallback` value) or `respond_to_user`; the reply
of a `respond_to_user` step is not structural either: it is
`flows.<flow>.on_error.<step>.control_message` in the i18n sidecars, and `on_error.instruction` is refused.

```yaml
schemas:
  - name: input_schema
    fields:
      - { name: message, type: string, constraints: { min_length: 5 } }
      - { name: topic, type: enum, options: [billing, support], required: true }

capabilities:
  - type: validation
    name: validate_input
    config: { schema_ref: input_schema, on_failure: abort_flow }
  - type: rule_engine
    name: route
    config:
      rules:
        - { condition: "priority == 'high'", output: { team: "escalation" } }
      default: { team: "general" }

flows:
  - name: intake_flow
    trigger:
      type: conversational
      intent: "user asks for help or support"
      confidence_threshold: 0.7
    steps:
      - { name: validate, capability: validate_input, input: { message: "{{trigger.user_message}}" }, output_key: validated }
      - { name: route, capability: route, depends_on: [validate], input: { priority: "{{state.validated.priority}}" }, output_key: routing }
    on_completion:
      - { name: notify }   # reply: flows.intake_flow.on_completion.notify.control_message
```

## Constraints

Cross-cutting constraints (audit; a person's value is declared `personal` on its field, not here) live in the top-level `constraints[]`. Each
requires a unique `name`; `type` + `rule` identify the handler; `enforcement` is `strict`
(default) or `advisory`; `applies_to` restricts to specific capabilities.

```yaml
constraints:
  - name: audit_all
    type: compliance
    rule: audit_trail
    enforcement: strict
```

## Events

The top-level `events` section declares **event-condition-action (ECA) rules** (ADR-0120 —
supersedes the old `events.hooks` shape, which no longer exists). Its one key is
`events.rules[]`, an array of ECA rules. There is no `events.delivery`: webhook retry is the
platform's (5 attempts, exponential backoff, then dead-lettered), and the key is refused.

### Rules

Each rule is `{ on, <trigger bindings>, when?, do: [...] }`. The `on` field discriminates the
trigger. Every rule needs a **unique** `name` (a dotted-slug identifier, `^[a-z][a-z0-9_]*(\.…)*$`)
and a non-empty `do` list. `when` (optional) is the name of ONE boolean field of the rule's `entity`, stored or computed,
never an expression: declare the logic as a computed field (`strategy: read`, `cache: false`) and name it, as a grant's `when` does.
The rule takes the record only when the field is `true`. The field may not read `actor`, since a rule has no reader, and on `record.deleted` it reads the deleted record alone. To react to a
change, use `state.transitioned` or `fields:`: a rule reads the record as it is, never the value it held before. Only a
`system.event` rule takes a `condition`, an expression over its payload; `approval.*` rules take neither.

The triggers (`on` values), each with its own binding fields (`record.due` and `system.event` are under *The rest of the language*):

- `record.created` — `{ entity, actor_is? }`
- `record.updated` — `{ entity, fields?, actor_is? }` (`fields: [...]` restricts firing to when one
  of those fields changed)
- `record.deleted` — `{ entity, actor_is? }`
- `state.transitioned` — `{ entity, field, from, to }` (one rule per transition — the `from`/`to`
  endpoints sit directly on the rule; there is no nested `transitions[]` array)
- `approval.requested` — `{ entity, field, from?, to? }` OR `{ entity, verb }` (exactly one of
  `field` and `verb`): an approval became pending (an approval request was raised, on any door).
  `field` reaches requests for a transition on that state field; `verb` (`create` | `update` |
  `delete`) reaches writes a headless flow held for a human. No `when`; webhook effects only.
  A `field` rule's `payload.include` may name only `approval_request_id`, `id`, `entity`, `field`,
  `from`, `to`, `required_roles`, `link` (the dashboard page of that request — not a
  credential), `reminder` (`n` on a re-announcement, absent on the raise). A `verb` rule's may name
  only `approval_request_id`, `id` (not on `create`), `entity`, `verb`, `guards` (each
  `{ name, deciders }`: approving needs one of every guard's `deciders`), `required_roles`, `link`,
  `reminder`
- `approval.expired` — the same two selectors: a pending request passed its deadline undecided.
  Same restrictions as `approval.requested`; `payload.include` may name its keys except
  `reminder`, plus `expired_at`
- `flow.completed` — `{ flow }`
- `flow.failed` — `{ flow }`

`actor_is` (record.* only) is a structural trigger qualifier evaluated at the matcher: `owner` fires
only when the acting principal **is** the record's own owner (the structural signature of a
self-action, e.g. self-registration); `other` fires only when someone else, identifiable, acts on
it (e.g. an inviter creating a person's `users` record); `any` (the default when absent) imposes no
constraint. An actor that cannot be identified (the unqualified `anonymous`) satisfies neither
`owner` nor `other`.

Reference rules: `entity` / `field` / `flow` must name declared entities/fields/flows; for
`state.transitioned` the `field` must exist on `entity`.

### Effects (`do:`)

`do` is an **ordered** list of typed effects — a discriminated union on `type`, with **three** forms (`webhook`, `flow` and `message`; `message` is
described under *The rest of the language*):

- `webhook` — `{ type: webhook, emit, payload: { include: [<field>, ...] } }`. An outbound
  notification: `emit` is the event name and must be **unique across all rules**; `payload.include`
  is a non-empty list of record fields to include.
- `flow` — `{ type: flow, start, as_role?, payload: { <key>: "<template>", ... } }`. Starts a
  declared flow via the durable `flow.start` job. `start` names a declared **headless** flow — a rule
  starts a run with no conversation to ask in, so naming a `conversational` flow is refused at
  publish — a headless flow calls no LLM, so an `llm` step in one is refused at publish too — and a
  `confirm` a headless flow reaches HOLDS the write for an approval request,
  so it must have a decider (an `approval` naming a real role); `payload` maps
  string keys to templated string values (e.g. `"{{record.id}}"`): a `{{record.<field>}}` must name
  `id` or a field of the rule's `entity`, and a `{{event.<key>}}` on a closed payload one of its keys.
  `as_role` (optional) runs the
  flow with **definer-rights** as that role instead of the occurrence actor — it must name a
  declared tenant role with `assumable: true` (never a pseudo-role).

```yaml
events:
  rules:
    - name: ticket.created
      on: record.created
      entity: tickets
      do:
        - type: webhook
          emit: ticket.created
          payload: { include: [id, title] }
    - name: ticket.closed
      on: state.transitioned
      entity: tickets
      field: status
      from: open
      to: closed
      when: is_high_priority          # a boolean field of `tickets`, computed: priority == 'high'
      do:
        - type: webhook
          emit: ticket.closed
          payload: { include: [id] }
        - type: flow
          start: escalation_flow      # a declared flow
          as_role: agent              # a role declared with assumable: true
          payload: { ticket_id: "{{record.id}}" }
```

## The rest of the language

Each section below is a root of the contract or a part of one that the sections above leave out. Every closed vocabulary
(a `kind`, a `measure`, a trigger, an action) is listed with ALL its values, generated from the schema, in
[`references/vocabularies.md`](references/vocabularies.md): look a value up there, and never conclude that a value is
impossible from a list written in prose. The full reference is `docs/contract-reference/yaml_contract_reference.md` of the engine's
repository, which a project that pins the engine as a package does not hold: `references/schema.json` and the validator are the
authority it has.

### Metadata `branding`

`metadata.branding` is what the Desk shell and the sign-in pages show: `logo_url` (`https://` or a site-relative path),
`accent_color` (`#RRGGBB`), `terms_url` and `privacy_url` (absolute `https://`).

### Channels

`channels[]` declares the surfaces a tenant accepts traffic on and sends messages through. `name` is a hyphen slug
(`whatsapp`, not `whats_app`). `transport` names an adapter transport; **leave it out for a built-in surface** (`desk`, `cli`,
`api`), whose transport is inferred. `audience` is `human` or `machine` (who is on the other end) and `modality` is `synchronous` or
`asynchronous` (whether a reply is awaited). `templates[]` are the messages the tenant sends: `id` (hyphen slug), `version`
(integer; **a version is immutable**, so a change of text is a new version), `body` (the text in the canonical locale, with
`{{variable}}` markers), `variables` (a list of `{ name, example? }`, one for each marker) and an optional `category`. The text in another
locale is a `channel_template` element of the locale sidecar, with the same variables. The fields a template must or may carry beyond these are
its transport's, and publish refuses a template that omits or adds one; `node scripts/validate.mjs` refuses them first, against the descriptors of the transports the engine installs.
`channels/keys` is a separate authorizable section from `channels`: a grant on one confers nothing on the other.

```yaml
channels:
  - name: whatsapp
    transport: whatsapp-cloud            # one the engine installs, below
    audience: human
    modality: asynchronous
    templates:
      - id: appointment-reminder
        version: 1
        category: utility                # whatsapp-cloud requires one: utility | marketing | authentication
        body: "Hi {{name}}, your appointment is at {{starts_at}}."
        variables: [{ name: name }, { name: starts_at }]
```

The engine installs `smtp` (only delivers codes and notices: **a channel cannot name it**), `smtp-relay` (reaches an `email`-format address), `whatsapp-cloud` (reaches a `phone`-format address) and `telegram-bot` (reaches
no one by an address: a party must have written first), and the built-in `web-session` and `principal-direct`, which answer in the response and send nothing.
A `message` effect needs `smtp-relay`, `whatsapp-cloud` or `telegram-bot`, and a `to` of the kind it reaches; `node scripts/validate.mjs` refuses the rest, and WARNS of a transport it does not know, since
only the installation can say whether it has it.

### Schedules and the other events

`schedules[]` are named cadences: `{ name, cron, timezone? }`. `cron` has **five** fields (minute, hour, day-of-month, month,
day-of-week; each `*`, a number, `a-b`, `a,b` or a step `*/n`), with no seconds, no `@` macros and no names. `timezone` is an IANA zone,
absent meaning the contract's root `timezone:`; with neither the document is refused. A cron that never fires, or whose slots come
within five minutes of each other, is refused. Label each in the sidecars, under `schedules.<name>` (`label`, `description`). A schedule does nothing by itself: a rule reacts to it with
`on: system.event`, `event: schedule.fired`, `schedule: <name>` (its `{{event.<key>}}` payload keys are `schedule`, `slot`, `slot_local`, `slot_date`,
`slot_day`, `timezone`, `missed`), once per slot, or with `on: record.due`, `entity`, `schedule: <name>`, once per slot for each record.

The triggers (`on:`) the Events section lists as bindings are not all: besides them,

- **`record.due`** — `{ entity, field, offset }` fires once per record at a time relative to one of its fields: `offset` is a **signed**
  fixed-length ISO-8601 span (`-PT24H` is 24 hours before, `PT1H` or `+P1D` after; it must last longer than nothing, so `PT0S` is refused — `PT1S` is the nearest to the moment itself; a month or a year has no fixed length),
  and `field` a stored `datetime` or `date` (a `date` is due from its UTC midnight), never a `personal` or a read-strategy computed one. A
  write that moves the field re-arms the rule; a moment already past when it is armed does not fire.
  **`{ entity, schedule }`** in place of `field` and `offset` fires at every slot of that declared schedule, once for each live record its
  `when` is true on, judged for the slot's date (`as_of`). Use it for whatever repeats over records (the rent of every active lease, a weekly nudge on every open ticket): never a
  flow that lists records and loops, nor a record that arms the next one. `when: is_rent_due`, a
  computed field `status == 'active' and due_day == day(as_of)`; the payloads read the slot beside the record: `payload: { due_date: "{{event.slot_date}}" }`. Each record is owed its
  effects once per slot, and one that fails holds no other back. A `flow` effect on either must declare `as_role`, since a time has no actor.
- **`system.event`** — `{ event }`, one of the platform's events, whose whole set is `events.rules[].event` in
  [`references/vocabularies.md`](references/vocabularies.md). `flow.completed` and `flow.failed` also take `flow`, and `schedule.fired` takes
  `schedule`. A `flow` effect on a `system.event` rule must declare `as_role`, as a slot has no actor.

### The `message` effect

A rule's `do:` has **three** effect types: `webhook`, `flow` and `message`. A `message` sends one message on a channel when a record
event happens (only `record.*`, `record.due` and `state.transitioned` rules send one):

```yaml
events:
  rules:
    - name: appointment_reminder
      on: record.due
      entity: appointments
      field: starts_at
      offset: -PT24H
      when: is_booked                    # a boolean field of `appointments`
      do:
        - type: message
          as_role: notifier              # a role declared with assumable: true that holds `use` on channels/whatsapp
          to: client.phone               # owner | role:<name> | <reference field>.<personal field whose `format` the channel's transport reaches>
          channel: whatsapp              # a declared channel on an adapter transport
          template: appointment-reminder # a template that channel declares
          variables:                     # one entry per variable the template declares, and no other
            - { name: name, from: id }   # `from` names `id` or a field of the rule's entity
            - { name: starts_at, from: starts_at }
```

`to` names a party or a field, **never an address**. A business requirement on whom to contact (an opt-out, a limit per window, the hours) is a
`check` on the entity, never part of the message. What a transport allows is the adapter's outcome at send and never undoes the record.

### Entities and fields: the rest of what they declare

- `display_field` (on an entity, and on a `reference` field): the field a reference is labelled by; never a `personal` one.
- `constraints.unique_where: '<condition>'` beside `unique: true` — a record claims its value only while the condition holds for it, so a
  cancelled booking frees its slot: `constraints: { unique: true, unique_where: 'status != "cancelled"' }`.
- `options_from: <entity>.fields` — an `enum` / `enum[]` field whose options are the NAMES of an entity's fields, derived at publish, in place of
  an `options:` list: a field declares exactly one of the two.
- **Personal data.** A field declared `personal: true` is sealed under the key of its data subject. One entity declares `data_subject: true`
  (at most one); an entity whose records hold a subject's data names the `required` `reference` field to it as `subject_field`. A
  `personal` field may only live on the subject entity or on one with a `subject_field`, and never carries `unique`, a `reference`, a state
  machine, a sort or a `display_field`. Erasing a subject is `erase` on the subject entity's `records/<entity>`, never an `owner` or `public` grant.

```yaml
entities:
  - name: clients
    data_subject: true
    display_field: name
    fields:
      - { name: name, type: string, required: true }
      - { name: phone, type: string, personal: true, constraints: { format: phone } }
  - name: appointments
    subject_field: client
    fields:
      - { name: client, type: reference, references: clients, required: true }
```

### Payments

`payments.services[]` are the tenant's own accounts with an installed provider: `{ name, provider, currency, modes, checkout_lifetime_minutes? }`.
`modes` is a list of `one_time` and `recurring`, `currency` the one ISO 4217 code it charges in, and `checkout_lifetime_minutes` (30–1440,
default 60) how long a checkout stays payable. A payment is **a state transition that opens an operation**, written as `opens` on the transition
(`operation`, `with`, `outcomes`):

- `operation: payments.checkout` — `with: { service, amount, payer }` (or `lines`), where `amount` names a `currency` field of the record and `payer`
  `owner` or a declared role; or **`lines: { from, description, quantity, unit_amount }`**, each naming a field of the line records (`from` a `reference[]` field
  of the record, or `<entity>@<reference field>`), `quantity` a `number` and `unit_amount` a `currency`. `outcomes` maps `succeeded`, `failed` and `expired` to a state.
- `operation: payments.refund` — `with: { service, amount }` where `amount` is a block `{ kind: full }`, `{ kind: from, from: <currency field> }` or
  `{ kind: lines, lines: {…} }`; `outcomes` maps `refunded`, `partially_refunded` and `failed`. It needs a `check` with `approved_by: actor` (or `others`) on its transition.
- `operation: payments.subscribe` — on a `recurring` service, `with: { service, item, amount, interval, payer }`: `item` a `reference` field (the plan),
  `amount` a `currency` field charged each `interval` (an ISO 8601 period of one unit, e.g. `P1M`). `outcomes` maps `activated`, `failed` and `expired`, and what is reported while it
  lives: `renewed`, `past_due` and `canceled`, which lead the record from whichever state it is in by then.
- `operation: payments.change` — `with: { service, item, amount, quantity, effective }`, `effective` being `immediately` or `period_end` and `quantity`
  `{ kind: current }` (the default) or `{ kind: from, from: <number field> }`; `outcomes` maps `changed` and `failed`.
- `operation: payments.cancel` — `with: { service, effective }`; `outcomes` maps `canceled` and `failed`. A change and a cancellation act on the record's one live
  subscription of the service, need a check asking a person as a refund does, and their `failed` returns to the state they were opened from. A `set` may read `subscription.<field>`.

The transitions the outcomes lead through and the grants of the role `payments` are **derived: write neither**. A checkout also needs a
confirmed refund transition out of the state it enters. A state an outcome leads to is entered by payments alone, so a record that
gets there both ways has a state for each: `paid` beside `confirmed` for a free one, `payment_failed` beside `accepted`. Amounts are always `currency` fields, never literals.

```yaml
payments:
  services:
    - { name: cobros, provider: acme, currency: USD, modes: [one_time], checkout_lifetime_minutes: 90 }
entities:
  - name: orders
    fields:
      - { name: total, type: currency, config: { default_currency: USD } }
      - name: status
        type: enum
        options: [cart, awaiting_payment, paid, payment_failed, refunding_charge, refunded]
        default: cart
        transitions:
          - name: cart->awaiting_payment
            opens:
              operation: payments.checkout
              with: { service: cobros, amount: total, payer: owner }
              outcomes: { succeeded: { to: paid }, failed: { to: payment_failed }, expired: { to: payment_failed } }
          - name: awaiting_payment->refunding_charge
            opens:
              operation: payments.refund
              with: { service: cobros, amount: { kind: full } }
              outcomes: { refunded: { to: refunded }, failed: { to: awaiting_payment } }
    checks:
      - name: confirm_refund
        on: [{ kind: transition, transition: status.awaiting_payment->refunding_charge }]
        approved_by: actor
        message: confirm_refund
```

### External MCP servers

`mcp_servers[]` (at most 20) declare external Model Context Protocol servers whose tools the LLM may call: `namespace` (prefixes every tool), `transport`
(`http` or `stdio`), `url` (required for `http`), `auth`, `allowed_tools` (the **closed** set of tools, 1–100; there is no "allow everything"), `trust_level`
(`trusted`, `advisory` — the default — or `untrusted`: the prompt guidance the LLM gets about the server's output), `timeout_ms` (100–120000, default 30000) and `retry: { max_attempts: 0–5, backoff_ms: 0–10000 }`.

- `auth: { as: tenant, type: bearer }` — the contract never names the credential; the tenant stores the token for the namespace through the runtime.
  `auth: { as: person, type: authorization_code, registration: metadata_document | pre_registered }` and `{ as: person, type: token_exchange }` act as the
  signed-in person, each with optional `scopes`.
- A tool's `inputs[]` are `{ name, type, required?, options?, binding? }`. A `reference` input also names `references` (the entity) and **`send`**,
  the field of the record that is sent in place of its id; the model never writes an id.
- Who may call a tool is not a field of the tool: it is the `execute` action on `mcp/<namespace>/<tool>` in `authorization`.

```yaml
mcp_servers:
  - namespace: crm
    transport: http
    url: https://crm.example.com/mcp
    auth: { as: tenant, type: bearer }
    trust_level: advisory
    timeout_ms: 10000
    retry: { max_attempts: 2, backoff_ms: 500 }
    allowed_tools:
      - name: find_contact
        inputs:
          - { name: client, type: reference, references: clients, send: name, required: true }
```

### Identity

`identity` declares how people sign in and recover access; it is one root, so a publish states both parts whole.
`recovery.methods` lists the kinds of recovery offered (`email`; each at most once). `upstreams[]` are identity providers a person may sign in
through: `{ name, kind, … }` with `kind` `google`, `microsoft` (with the lower-case GUID `directory`) or `oidc` (with an https `issuer`), and an optional
`link_by_verified_email: <field>`, a unique `string` field of `users` whose value is matched to the email the provider reports as verified. The client id and
secret are never in the contract, and the button's label is a locale sidecar's (`identity.upstreams.<name>.label`).

```yaml
identity:
  recovery: { methods: [email] }
  upstreams:
    - { name: google, kind: google, link_by_verified_email: email }
    - { name: partner, kind: oidc, issuer: https://login.partner.example }
```

### Grants: `locales`, `providers` and the runtime verbs

On a grant, the qualifier `locales` (`{ kind: all }` or `{ kind: only, only: [es] }`) says which locale sidecars a `labels` `update` may write, and `providers`
(the same selector) which providers an `update` on `credentials/llm_service` or `credentials/embedding_service` may write a credential for; no other grant takes either.
Each runtime verb is a gate on one runtime surface: `erase` on the data subject entity's `records/<entity>`
(destroys a data subject's key, which nothing undoes), `promote_contract` on `system` (asks for the attested contract of a tenant that granted this one a copy, to publish it here),
`create` on `identity/codes` (sets another person's password), `retry` on `payments/transactions` (runs a refused payment outcome again), `answer` on a flow's runs (answers an
`event_request`'s callback, and reads none), `update` on `audit/refusals` (marks a refused write as a case of the contract's later changes), `read` on `payments/issues` and on
`channels/directives` (the payment issues and the channel egress outbox) and `read` on `schedules/firings` (each schedule on the runtime plane:
its cron and zone, the rules that react to it with the flows, webhooks and messages they name, its latest firings with what each ran, and its next slots; it needs no
`read` of the `schedules` or `events` sections, which gate the contract plane). `sync` is an action of a `records/<entity>` grant: the integration that
writes a synced entity (`records: { writer: sync, … }`) holds it. The full list is `authorization[].grants[].actions[].<key>` in [`references/vocabularies.md`](references/vocabularies.md).

### Conversation: `messages` ceilings, `embedding_service` and `rails`

A `quotas[].caps[]` `measure` is `turns`, `tokens` or `messages` (the messages a reaction's `message` effect sends: only `scope: total`, `window: day | month`).
`treatment.topic_scope.embedding_service` names the `embeddings.services[]` entry a gate with `strategy: embedding_similarity` embeds with; it is required there.
`treatment.rails` holds `coercion` (`enforce_machine_format`, `enforce_email_envelope`) and `safety` (`require_structured_for_machine_audience`), booleans that fix the format of
a reply to a `machine` audience or an email.

### Flows: `context_data`

An `on_completion` entry may carry `context_data`, a free-form map of string keys to string values stored with the entry. Its keys are data, not names of
contract elements, and the engine documents no reader of it: leave it out unless a template of the engine you are copying carries one.

## Validating a contract

The skill ships a **local, offline validator** — a self-contained bundle of the same parser +
schema + semantic checks the real Zarel importer runs, written by `npm run build:all` (the
`contract-validate` package's build), so it is always the validators the tree states. From the
skill directory:

```bash
node scripts/validate.mjs <path-to-contract.yaml>
```

It requires only Node (no `npm install`, no network, no API key). Exit code `0` = valid; non-zero
= errors printed (schema-shape errors and semantic errors both). The semantic layer resolves
entity/role references, checks flow DAGs for cycles, computed-field cycles, `state_machine`/field
defaults, `schema_ref` existence, and a step's `action` resolving to a declared action, among others.

It also prints **advisory warnings** (contract-hygiene findings, e.g. an action precondition that
duplicates a foreign-key or state-machine guard). Warnings are **non-blocking** — a contract with
warnings still exits `0` and deploys — but addressing them yields a cleaner contract.

Always run the validator on any contract you author or modify before handing it back.

### What the validator cannot know — and what you write meanwhile

Never ask a question and never leave a placeholder in the document: decide, and say the decision in one sentence beside the YAML. Four things belong to the
deployment you publish to, and a contract that validates can still be refused for them:

- **`metadata.name` is the target tenant.** Omit it (a template or a fragment names none); a contract written for one tenant is told which.
- **The `payments` role, and the entities the payments capability adds (`payment_transactions`, …), are contributed by the platform.** Never declare them.
- **A provider is one the deployment installed.** The engine ships `anthropic` and `gemini`: write `llm.services` as `primary` (`anthropic`, `claude-sonnet-5-5`, priority 10) and
  `backup` (`gemini`, `gemini-3.5-flash-lite`, priority 20), `embeddings.services` as `primary` (`gemini`, `gemini-embedding-001`), and a `treatment.topic_scope` of
  `strategy: embedding_similarity` with a `description` of what the assistant is for and an `off_topic_instruction`, so a contract with a conversation is never left with `fake`, one `default` service or no topic gate. A payments
  `services[].provider` is the one the request names; a development stack installs `fake`.
- **A transport is one the installation has.** The validator knows the engine's (see *Channels*) and warns of any other.

`timezone` is the request's place if it names one, otherwise `UTC`: state which in the sentence beside the YAML. A channel template's `category` is one its transport accepts and only a transport that takes one accepts one:
the validator judges both against the engine's transports. **The i18n siblings (`<name>.i18n.<locale>.yaml`) are not standalone contracts**: the validator refuses one given on its own.

A field's `default` is judged as a value of its type: `default: cincuenta` on a `currency` field is refused,
and a currency default is `{ amount, currency_code }` with an ISO 4217 code the field's `currency_codes` lists.

> The validator **does not deploy**. Once a contract validates, load it into a tenant the usual way
> (dashboard or the `zarel` CLI).

## Authoring checklist

1. The schema requires no section, but every granted role must be declared in the same document (`admin` is the owner's, never declared, and always has its grants: see *Authorization*); omit `metadata.name`; declare `users`.
2. All `name`s follow `^[a-z][a-z0-9_]*$` (entity names ≥ 2 chars, non-reserved).
3. `enum` fields have `options`; `reference`/`reference[]` fields have a valid `references`; `currency` fields set `config.default_currency`.
4. No inline `label`/`description` on structural nodes (they belong in the i18n sibling).
5. `binding` fields declare exactly one keyed form; no field has both `compute` and `binding`.
6. A field's `default` is a value of its type. Field-level state transitions: field has a `default`, default appears as a `from`, enum `from`/`to` are valid options, every role a grant of a transition names is declared; a transition carries no rule or go-ahead, a check `on` its transition holds it.
7. Every check with `approved_by: actor` or `others` has a `description` in EVERY locale sibling; `approvers` and the deadline keys sit only beside `others`, and a check that a headless flow can reach must be `others` with an `approve` grant naming it, because that names who decides the held write; check expressions are written in TRIGGER polarity, with optional operands null-guarded and a change predicate wherever a state condition would stay true after the write.
8. `topic_scope.hard_refusals.confidence_threshold` ∈ [0, 0.7] with unique category slugs.
9. Names embedded in `records/<entity>` / `flows/instances/<flow>` on-paths reference defined entities/flows; config-section on-paths use declared roles only.
10. `actions[].entity` references a defined name, and every name in an action's `effects.triggers` is emitted by a webhook in `events.rules` (`trigger-no-rule-emits`).
11. Capability `schema_ref`s exist in `schemas`; flow steps reference defined capabilities and form a cycle-free DAG; conversational triggers set `intent`.
12. Every `events.rules[]`, `constraints[]`, and `flows[].on_completion[]` entry has a unique `name`; each `events.rules[]` webhook `emit` is unique across rules, and every `flow` effect's `start` is a declared flow, named once per rule, with any `as_role` naming an `assumable` role.
13. No computed-field cycles across entities.
14. Run `node scripts/validate.mjs <file>` — exit 0.
