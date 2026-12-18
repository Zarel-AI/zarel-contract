/**
 * The parse-equivalence corpus (QI-002, spec tasks T010 + T011).
 *
 * Every expression the product actually ships, plus the shapes the shipped set happens not to
 * contain. The QI-002 gate parses each entry with the **shipped engine parser** and with the new
 * descent parser and asserts deep structural equality.
 *
 * **Why the engine parser is the oracle.** Downstream consumers — type inference, the temporal
 * rewrite, the compiler, the SQL oracle — have only ever seen the AST shape `convertExprEvalNode`
 * happened to emit (data-model.md §1.2). A valid but differently *shaped* tree breaks sibling
 * matching in the temporal rewrite without breaking a single type check. So the reference is the
 * engine's `parseExpression`, uniformly, including for expressions authored at rule sites: the
 * rules DSL's own `ASTNode` is a different representation and is not what this gate is about.
 * Rules-site *evaluation* equivalence is QI-003's job (T026), not this one.
 *
 * **`preMigration`** carries the T035–T037 migration. `text` is the keyword form the contract now
 * ships; `preMigration` is the symbolic form it shipped before. The old parser is fed the symbolic
 * form (its `normalizeLogicalOperators` pre-pass rewrites the symbols), the new parser the keyword
 * form (it rejects the symbols by design, FR-002). Asserting the two produce the *same tree* is
 * what proves the migration is meaning-preserving, so this field is evidence, not an
 * accommodation.
 *
 * **What must NOT be added here.** Shapes where old and new differ *by design* — `not a == b`
 * (FR-003 regroups it) and `a < b < c` (FR-004 rejects it). Those are pinned in
 * `precedence.test.ts` (T017/QI-008). Putting one here would force a divergence allowlist onto a
 * gate that is supposed to have none.
 */

export interface CorpusEntry {
    /** The expression as authored today — the input to the shipped parser. */
    readonly text: string;
    /**
     * The PRE-MIGRATION symbolic form, where one existed — the input to the shipped parser, whose
     * `normalizeLogicalOperators` pre-pass rewrites the symbols. `text` (the keyword form now in
     * the contract) goes to the new parser. Asserting the two produce the SAME tree is what proves
     * the T035–T037 migration was meaning-preserving, so this field is evidence, not an
     * accommodation. Absent ⇒ both parsers get `text`.
     */
    readonly preMigration?: string;
    /** Where this came from, so a corpus entry is always traceable to a real site or a stated gap. */
    readonly origin: string;
}

/**
 * Contract expressions across all five expression sites, frozen as they stood in the contracts named by
 * each `origin` (the demo catalogue is zarel-cloud's). Nothing re-extracts them from a contract at
 * run time: the corpus is a fixed body of realistic expressions, not a mirror of any file.
 */
export const CONTRACT_CORPUS: readonly CorpusEntry[] = [
    // accounts.yaml — computed fields
    { text: 'plan.plan_code', origin: 'accounts.yaml clients.plan_code' },
    { text: 'plan.display_name', origin: 'accounts.yaml clients.plan_display_name' },
    { text: 'apps@client.count()', origin: 'accounts.yaml clients.app_count (reverse aggregation; agent_count before the rename)' },
    { text: 'plan.max_apps', origin: 'accounts.yaml clients.max_apps (max_agents before the rename)' },
    {
        text: 'max_apps == null or app_count < max_apps',
        preMigration: 'max_apps == null || app_count < max_apps',
        origin: 'accounts.yaml clients.has_app_capacity (the plan cap; has_agent_capacity before the rename)',
    },
    { text: 'users@client.count()', origin: 'accounts.yaml clients.user_count (reverse aggregation)' },
    { text: 'plan.max_seats', origin: 'accounts.yaml clients.max_seats' },
    {
        text: 'max_seats == null or user_count < max_seats',
        preMigration: 'max_seats == null || user_count < max_seats',
        origin: 'accounts.yaml clients.has_seat_capacity',
    },
    { text: 'plan.allowed_environments', origin: 'accounts.yaml clients.allowed_environments' },
    { text: 'plan.default_environment', origin: 'accounts.yaml clients.default_environment' },
    { text: 'client.plan_code', origin: 'accounts.yaml apps.plan_code, agents.plan_code before the rename' },
    { text: 'client.primary_email', origin: 'accounts.yaml apps.owner_email, agents.owner_email before the rename' },
    // accounts.yaml — checks and event rules
    {
        text: 'pending_invite == null or invite_expires_at != null',
        preMigration: 'pending_invite == null || invite_expires_at != null',
        origin: 'accounts.yaml check invite_requires_expiry (pre trigger-polarity flip, spec 20260724-180120)',
    },
    { text: 'client.has_app_capacity == true', origin: 'accounts.yaml check client_app_capacity (pre trigger-polarity flip; renamed)' },
    {
        text: 'client == null and pending_invite == null',
        preMigration: 'client == null && pending_invite == null',
        origin: 'accounts.yaml event rule provision_self_registration',
    },
    { text: 'pending_invite != null', origin: 'accounts.yaml event rule provision_invited_member' },
    // Both rules since the plaintext invite field was retired (ADR-0147 phase 2b); its frozen tree is the rules corpus's.
    { text: 'client == null', origin: 'accounts.yaml event rules provision_self_registration and provision_invited_member' },
    { text: 'desk_demo_live == true and desk_demo_origin == null', origin: 'accounts.yaml check website_settings.a_live_demo_names_its_origin' },
    {
        text: 'work_status_revision != persisted.work_status_revision and persisted.work_status_revision != null and (work_status_revision == null or work_status_revision <= persisted.work_status_revision)',
        origin: 'accounts.yaml check contacts.work_status_revision_increases',
    },
    { text: 'work_status != persisted.work_status and work_status_revision == persisted.work_status_revision', origin: 'accounts.yaml check contacts.work_status_moves_with_its_revision' },
    { text: 'app != null and (actor.name == null or actor.name == actor.user_name)', origin: 'accounts.yaml check contacts.an_app_is_named_by_a_person (renamed)' },
    { text: 'sender == null and (actor.name == null or actor.name == actor.user_name)', origin: 'accounts.yaml check contacts.a_visitor_says_where_to_answer' },
    // accounts.yaml — a customer's agent groups its environments. The entries above that
    // name `apps` are RETAINED: they are the frozen proof of what the differential validated.
    { text: 'agents@client.count()', origin: 'accounts.yaml clients.agent_count (reverse aggregation)' },
    { text: 'plan.max_agents', origin: 'accounts.yaml clients.max_agents' },
    { text: 'max_agents == null or agent_count < max_agents', origin: 'accounts.yaml clients.has_agent_capacity (the plan cap)' },
    { text: 'client.allowed_environments', origin: 'accounts.yaml agents.allowed_environments' },
    { text: 'client.default_environment', origin: 'accounts.yaml agents.default_environment' },
    { text: 'environments@agent.count()', origin: 'accounts.yaml agents.environment_count' },
    { text: 'environments@agent.count(1, status == "active")', origin: 'accounts.yaml agents.active_environment_count' },
    { text: 'environments@agent.count(1, environment == "dev")', origin: 'accounts.yaml agents.dev_environment_count' },
    { text: 'environments@agent.count(1, environment == "prod")', origin: 'accounts.yaml agents.prod_environment_count' },
    { text: 'active_environment_count > 0', origin: 'accounts.yaml agents.is_active (an agent\'s status is derived)' },
    { text: 'client.has_agent_capacity != true', origin: 'accounts.yaml check agents.client_agent_capacity' },
    { text: 'environment_count > 0', origin: 'accounts.yaml check agents.agent_has_environments' },
    { text: 'source_template != null and source_environment != null', origin: 'accounts.yaml check agents.agent_has_one_source' },
    { text: 'agent.plan_code', origin: 'accounts.yaml environments.plan_code' },
    { text: 'agent.owner_email', origin: 'accounts.yaml environments.owner_email' },
    { text: 'agent.display_name', origin: 'accounts.yaml environments.agent_name' },
    { text: 'agent.is_active', origin: 'accounts.yaml environments.agent_is_active' },
    { text: 'agent.template', origin: 'accounts.yaml environments.template' },
    {
        text: '(first_api_key_prefix != persisted.first_api_key_prefix or first_api_key_digest != persisted.first_api_key_digest) and (actor.name == null or actor.name != agent.owner_email)',
        origin: 'accounts.yaml check environments.first_api_key_owner_only',
    },
    {
        text: 'environment != persisted.environment and contains(agent.allowed_environments, environment) != true',
        origin: 'accounts.yaml check environments.environment_in_plan',
    },
    {
        text: 'environment != persisted.environment and ((environment == "dev" and agent.dev_environment_count > 0) or (environment == "prod" and agent.prod_environment_count > 0))',
        origin: 'accounts.yaml check environments.environment_once_per_agent',
    },
    { text: 'plan.max_dev_environments', origin: 'accounts.yaml clients.max_dev_environments' },
    { text: 'client.max_dev_environments', origin: 'accounts.yaml agents.max_dev_environments' },
    {
        text: 'max_dev_environments == null or dev_environment_count < max_dev_environments',
        origin: 'accounts.yaml agents.has_dev_environment_capacity',
    },
    {
        text: 'environment != persisted.environment and environment == "prod" and (agent.prod_environment_count == null or agent.prod_environment_count > 0)',
        origin: 'accounts.yaml check environments.prod_once_per_agent',
    },
    {
        text: 'environment != persisted.environment and environment == "dev" and agent.has_dev_environment_capacity != true',
        origin: 'accounts.yaml check environments.agent_dev_environment_capacity',
    },
    { text: 'agent.max_dev_environments', origin: 'accounts.yaml check environments.agent_dev_environment_capacity details' },
    { text: 'agent.dev_environment_count', origin: 'accounts.yaml check environments.agent_dev_environment_capacity details' },
    { text: 'agent != null and (actor.name == null or actor.name == actor.user_name)', origin: 'accounts.yaml check contacts.an_agent_is_named_by_a_person' },
    {
        text: 'first_api_keys != persisted.first_api_keys and ((actor.name != actor.user_name and (actor.name == null or actor.name != agent.owner_email)) or (actor.name == actor.user_name and first_api_keys.count(1, name == "owner") > 0))',
        origin: 'accounts.yaml check environments.first_api_key_owner_only (the first keys are a list)',
    },
    { text: 'name == \'owner\' and (actor.name == null or actor.name == actor.user_name)', origin: 'accounts.yaml check environment_first_keys.owner_key_by_a_person' },
    // channel-defaults.yaml — checks
    { text: 'binding_key == channel + \':\' + party_ref', origin: 'channel-defaults.yaml check binding_key_consistent (pre trigger-polarity flip)' },
    {
        text: 'verification_status != \'verified\' and verified_at == null and verification_method == null',
        preMigration: 'verification_status != \'verified\' && verified_at == null && verification_method == null',
        origin: 'channel-defaults.yaml check verification_unset_on_create (pre trigger-polarity flip)',
    },
    // fleet_vehicle.yaml — already authored with keyword operators. That contract was deleted;
    // its expressions stay, as the frozen record of what the differential validated.
    {
        text: 'next_inspection == null or last_inspection == null or next_inspection > last_inspection',
        origin: 'fleet_vehicle.yaml (deleted) check next_inspection_after_last (pre trigger-polarity flip)',
    },
    // Trigger-polarity forms (spec 20260724-180120 T017). Each is the exact negation of
    // the pre-flip entry above it in this file; the entries above are RETAINED because the
    // corpus is the frozen proof of what the differential validated, not a mirror of HEAD.
    // Behavior equivalence between each pair is proved row-by-row in
    // record-service/tests/check-polarity-migration.test.ts.
    {
        text: 'pending_invite != null and invite_expires_at == null',
        origin: 'accounts.yaml check invite_requires_expiry',
    },
    { text: 'client.has_app_capacity != true', origin: 'accounts.yaml check client_app_capacity (renamed)' },
    {
        text: '(first_api_key_prefix != persisted.first_api_key_prefix or first_api_key_digest != persisted.first_api_key_digest) and (actor.name == null or actor.name != client.primary_email)',
        origin: 'accounts.yaml check first_api_key_owner_only (a check reads `actor.<member>`; reads the agent since the rename)',
    },
    {
        text: '(environment != persisted.environment or client != persisted.client) and contains(client.allowed_environments, environment) != true',
        origin: 'accounts.yaml check app_environment_in_plan (a check tests membership with `contains`; renamed)',
    },
    {
        text: 'contains(allowed_environments, default_environment) != true',
        origin: 'accounts.yaml check default_environment_is_allowed',
    },
    {
        text: '(secret_prefix != null and secret_hash == null) or (secret_prefix == null and secret_hash != null)',
        origin: 'accounts.yaml check secret_prefix_and_hash_set_together',
    },
    {
        text: 'secret_prefix != null and secret_prefix != persisted.secret_prefix and secret_hash == persisted.secret_hash',
        origin: 'accounts.yaml check secret_prefix_changes_with_its_hash',
    },
    {
        text: 'status != "suspended" and status != "failed"',
        origin: 'accounts.yaml check environment_deleted_only_when_suspended_or_failed (judged on the row being deleted)',
    },
    { text: 'binding_key != channel + \':\' + party_ref', origin: 'channel-defaults.yaml check binding_key_consistent' },
    {
        text: 'verification_status == \'verified\' or verified_at != null or verification_method != null',
        origin: 'channel-defaults.yaml check verification_unset_on_create',
    },
    {
        text: 'next_inspection != null and last_inspection != null and next_inspection <= last_inspection',
        origin: 'fleet_vehicle.yaml (deleted) check next_inspection_after_last',
    },
    // food_delivery.yaml — computed fields
    { text: 'order_items@order.count()', origin: 'food_delivery.yaml orders.item_count (reverse aggregation over the order\'s lines)' },
    { text: 'order_items@order.sum(subtotal)', origin: 'food_delivery.yaml orders.total_amount (reverse aggregation summing a stored currency)' },
    { text: 'item_count == null or item_count < 1', origin: 'food_delivery.yaml orders.an_order_has_at_least_one_item' },
    { text: 'value == menu_item.price', origin: 'food_delivery.yaml order_items.unit_price binding.assert' },
    { text: 'unit_price * quantity', origin: 'food_delivery.yaml order_items.subtotal (the stored price, not the live one)' },
    { text: 'order.status == "placed" and order.user == actor', origin: 'food_delivery.yaml order_items.is_my_open_cart' },
    {
        text: 'order.status == "placed" or order.status == "awaiting_payment" or order.status == "payment_failed" or order.status == "paid" or order.status == "preparing" or order.status == "picked_up"',
        origin: 'food_delivery.yaml order_items.is_in_the_kitchens_window',
    },
    { text: 'driver == actor', origin: 'food_delivery.yaml orders.is_my_delivery (a grant\'s `when`, a computed boolean reading the acting person)' },
    // confirm guards (spec 20260724-180120 US3) — `persisted` in a CHECK, which is
    // new: the root was previously reachable only from binding.assert.
    {
        text: 'persisted.status == \'worn\' or persisted.status == \'replace\'',
        origin: 'fleet_vehicle.yaml (deleted) check confirm_component_replacement',
    },
    {
        text: 'persisted.status == \'frozen\' and (status == \'frozen\' or balance != persisted.balance or account_number != persisted.account_number or withdrawal_limit != persisted.withdrawal_limit or approval_cap != persisted.approval_cap or holder_tax_id != persisted.holder_tax_id)',
        origin: 'wealth_advisory.yaml (deleted) check account_frozen',
    },
    { text: 'amount > account.withdrawal_limit', origin: 'wealth_advisory.yaml (deleted) check withdrawal_over_limit' },
    {
        text: 'persisted.status == \'requested\' and status == \'approved\' and (account.approval_cap == null or amount > account.approval_cap)',
        origin: 'wealth_advisory.yaml (deleted) check approval_over_cap',
    },
    { text: 'persisted.status == \'resolving\'', origin: 'incident_response.yaml check confirm_resolution_execution' },
    {
        text: 'approved_amount != null and approved_amount != persisted.approved_amount'
            + ' and approved_amount >= persisted.billed_amount',
        origin: 'health_claims.yaml check confirm_full_approval'
            + ' (null-guarded — R3-CONSEQUENCE; change-predicated so it fires on the transition)',
    },
    // stop_loss.yaml — a read field reads one reference, and every order check but the first fires
    // only on a write that sets the units or the trigger price
    { text: 'asset.name', origin: 'stop_loss.yaml computed holdings.asset_name' },
    { text: 'asset.symbol', origin: 'stop_loss.yaml computed holdings.symbol' },
    { text: 'asset.current_price', origin: 'stop_loss.yaml computed holdings.current_price' },
    { text: 'asset.max_distance', origin: 'stop_loss.yaml computed holdings.max_distance' },
    { text: 'holding.current_price != null and holding.current_price <= trigger_price', origin: 'stop_loss.yaml computed stop_orders.trigger_reached' },
    { text: 'persisted.status != \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price)', origin: 'stop_loss.yaml check order_not_active' },
    {
        text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price == null',
        origin: 'stop_loss.yaml check price_unknown',
    },
    { text: '(units != persisted.units or trigger_price != persisted.trigger_price) and units > holding.units', origin: 'stop_loss.yaml check units_over_holding' },
    {
        text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null'
            + ' and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)',
        origin: 'stop_loss.yaml check trigger_too_far',
    },
    {
        text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null'
            + ' and trigger_price >= holding.current_price',
        origin: 'stop_loss.yaml check trigger_at_or_above_price_on_change',
    },
    { text: 'holding.current_price != null and trigger_price >= holding.current_price', origin: 'stop_loss.yaml check trigger_at_or_above_price' },
    { text: 'units != persisted.units or trigger_price != persisted.trigger_price', origin: 'stop_loss.yaml check confirm_order_change' },
    { text: 'asset.review_threshold', origin: 'stop_loss.yaml computed holdings.review_threshold' },
    {
        text: 'holding.review_threshold == null or units * trigger_price > holding.review_threshold',
        origin: 'stop_loss.yaml computed stop_orders.needs_review',
    },
    {
        text: 'persisted.status == \'requested\' and status == \'active\''
            + ' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)',
        origin: 'stop_loss.yaml check review_required',
    },
    {
        text: 'persisted.status == \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price)'
            + ' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)',
        origin: 'stop_loss.yaml check change_over_threshold',
    },
    // binding.assert sites
    { text: 'value <= account.balance', origin: 'wealth_advisory.yaml (deleted) binding withdrawal_requests.amount' },
    { text: 'value <= persisted.billed_amount', origin: 'health_claims.yaml binding.assert (persisted root)' },
    { text: 'value <= quote.cap', origin: 'param_binding.yaml binding.assert (related root)' },
    // operations.yaml — the deny checks and the projection rule; its transition rules are spelled as
    // entries above already
    { text: 'issue_number != persisted.issue_number and (persisted.status != \'filing\' or status != \'filed\')', origin: 'operations.yaml work_items.issue_number_moves_only_when_recorded (checks)' },
    { text: 'filing_since != persisted.filing_since and (persisted.status != \'open\' or status != \'filing\')', origin: 'operations.yaml work_items.filing_since_moves_only_when_filing (checks)' },
    { text: 'status_reason != persisted.status_reason and (persisted.status != \'filing\' or status != \'open\')', origin: 'operations.yaml work_items.status_reason_moves_only_when_filing_failed (checks)' },
    { text: 'persisted.status == \'open\' and status == \'filing\' and persisted.filing_since != null and filing_since <= persisted.filing_since', origin: 'operations.yaml work_items.a_filing_starts_a_new_lease (checks)' },
    { text: 'merged_by != persisted.merged_by and (persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merged_by_moves_only_when_merged (checks)' },
    { text: 'merge_commit_sha != persisted.merge_commit_sha and (persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merge_commit_sha_moves_only_when_merged (checks)' },
    { text: 'merged_at != persisted.merged_at and (persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merged_at_moves_only_when_merged (checks)' },
    { text: 'status != persisted.status and revision != persisted.revision + 1', origin: 'operations.yaml work_items.an_edge_advances_revision_by_one (checks)' },
    { text: 'status == persisted.status and revision != persisted.revision', origin: 'operations.yaml work_items.revision_moves_only_with_an_edge (checks)' },
    { text: '(source == \'contact\' and contact_id == null) or (source != \'contact\' and contact_id != null)', origin: 'operations.yaml work_items.a_contact_item_names_its_contact (checks)' },
    { text: '(source == \'adopted\' and issue_number == null) or (source != \'adopted\' and issue_number != null)', origin: 'operations.yaml work_items.only_an_adopted_item_is_born_with_an_issue (checks)' },
    { text: '(source == \'adopted\' and issue_author == null) or (source != \'adopted\' and issue_author != null)', origin: 'operations.yaml work_items.only_an_adopted_item_names_who_opened_its_issue (checks)' },
    { text: 'rederivation_detail != persisted.rederivation_detail and (persisted.status != \'merged\' or status != \'discrepant\')', origin: 'operations.yaml merges.rederivation_detail_moves_only_when_discrepant (checks)' },
    { text: 'pull_request != persisted.pull_request or head_sha != persisted.head_sha or merge_key != persisted.merge_key or head_ref != persisted.head_ref or base_ref != persisted.base_ref or draft != persisted.draft or parked != persisted.parked or edits_workflows != persisted.edits_workflows or changes_release != persisted.changes_release', origin: 'operations.yaml merges.the_facts_never_change (checks)' },
    { text: 'source == \'contact\'', origin: 'operations.yaml work_item_created (events.rule)' },
    // fintech_credit.yaml — computed fields
    { text: 'account.current_limit != null and account.credit_score != null and requested_amount <= account.current_limit * 1.25 and account.credit_score >= 600', origin: 'fintech_credit.yaml limit_requests.within_policy (the approval band a grant\'s transition `when` names)' },
    { text: 'account.current_limit != null and account.credit_score != null and credit_policy.approval_ratio != null and credit_policy.minimum_score != null and requested_amount <= account.current_limit * credit_policy.approval_ratio and account.credit_score >= credit_policy.minimum_score', origin: 'fintech_credit.yaml limit_requests.within_policy (the band read from the single `credit_policy` record by its name)' },
    // fintech_credit.yaml — entity checks
    {
        text: 'persisted.status == \'policy_validated\' and status == \'approved\' and (account.current_limit == null or account.credit_score == null or requested_amount > account.current_limit * 1.25 or account.credit_score < 600)',
        origin: 'fintech_credit.yaml limit_requests.approval_outside_policy',
    },
    { text: 'name == \'owner\' and (actor.name == null or actor.name == actor.user_name)', origin: 'accounts.yaml environment_first_keys.owner_key_by_a_person (the check a transition rule or a transition rebuild became)' },
    { text: 'issue_type == null', origin: 'accounts.yaml contacts.a_filed_contact_is_classified (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'policy_validated\' and status == \'approved\' and (account.current_limit == null or account.credit_score == null or requested_amount > account.current_limit * 1.25 or account.credit_score < 600)', origin: 'fintech_credit.yaml limit_requests.approval_outside_policy (the check a transition rule or a transition rebuild became)' },
    { text: 'approved_amount == null or approved_amount > 1000', origin: 'health_claims.yaml claims.adjuster_approval_limit_exceeded (the check a transition rule or a transition rebuild became)' },
    { text: 'claims_policy.adjuster_approval_limit == null or approved_amount == null or approved_amount > claims_policy.adjuster_approval_limit', origin: 'health_claims.yaml claims.adjuster_approval_limit_exceeded (the limit read from the single `claims_policy` record by its name)' },
    { text: 'approved_amount != null and approved_amount != persisted.approved_amount and approved_amount >= persisted.billed_amount', origin: 'health_claims.yaml claims.confirm_full_approval (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'resolving\'', origin: 'incident_response.yaml incidents.confirm_resolution_execution (the check a transition rule or a transition rebuild became)' },
    { text: 'actor.present and holding.current_price != null and trigger_price >= holding.current_price', origin: 'stop_loss.yaml holdings a present person\'s go-ahead' },
    { text: 'not actor.present and holding.current_price != null and trigger_price >= holding.current_price', origin: 'stop_loss.yaml holdings an unattended write\'s go-ahead' },
    { text: 'actor.present', origin: 'stop_loss.yaml orders confirm_order_change' },
    { text: 'not actor.present', origin: 'stop_loss.yaml orders sign_unattended_order_change' },
    { text: 'not actor.has_role(\'admin\')', origin: 'fintech_credit.yaml limit_requests confirm_hitl_required_to_approved and _to_rejected' },
    { text: 'approved_amount != null and approved_amount != persisted.approved_amount and approved_amount >= persisted.billed_amount and not actor.has_role(\'system\')', origin: 'health_claims.yaml' },
    { text: 'persisted.status == \'resolving\' and actor.present and not actor.has_role(\'system\')', origin: 'incident_response.yaml' },
    { text: 'persisted.status == \'resolving\' and not actor.present', origin: 'incident_response.yaml' },
    { text: 'filing_since == null', origin: 'operations.yaml work_items.filing_writes_filing_since (the check a transition rule or a transition rebuild became)' },
    { text: 'source != \'adopted\'', origin: 'operations.yaml work_items.adopt_is_for_an_adopted_item (the check a transition rule or a transition rebuild became)' },
    { text: 'issue_number != persisted.issue_number and (persisted.status != \'filing\' or status != \'filed\')', origin: 'operations.yaml work_items.issue_number_moves_only_when_recorded (the check a transition rule or a transition rebuild became)' },
    { text: 'filing_since != persisted.filing_since and (persisted.status != \'open\' or status != \'filing\')', origin: 'operations.yaml work_items.filing_since_moves_only_when_filing (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'open\' and status == \'filing\' and persisted.filing_since != null and filing_since <= persisted.filing_since', origin: 'operations.yaml work_items.a_filing_starts_a_new_lease (the check a transition rule or a transition rebuild became)' },
    { text: 'status_reason != persisted.status_reason and (persisted.status != \'filing\' or status != \'open\')', origin: 'operations.yaml work_items.status_reason_moves_only_when_filing_failed (the check a transition rule or a transition rebuild became)' },
    { text: '(source == \'contact\' and contact_id == null) or (source != \'contact\' and contact_id != null)', origin: 'operations.yaml work_items.a_contact_item_names_its_contact (the check a transition rule or a transition rebuild became)' },
    { text: '(source == \'adopted\' and issue_number == null) or (source != \'adopted\' and issue_number != null)', origin: 'operations.yaml work_items.only_an_adopted_item_is_born_with_an_issue (the check a transition rule or a transition rebuild became)' },
    { text: '(source == \'adopted\' and issue_author == null) or (source != \'adopted\' and issue_author != null)', origin: 'operations.yaml work_items.only_an_adopted_item_names_who_opened_its_issue (the check a transition rule or a transition rebuild became)' },
    { text: 'draft != false', origin: 'operations.yaml merges.a_draft_is_not_authorized (the check a transition rule or a transition rebuild became)' },
    { text: 'parked != false', origin: 'operations.yaml merges.a_parked_pull_request_is_not_authorized (the check a transition rule or a transition rebuild became)' },
    { text: 'edits_workflows != false', origin: 'operations.yaml merges.a_workflow_edit_is_not_delegated (the check a transition rule or a transition rebuild became)' },
    { text: 'changes_release != false', origin: 'operations.yaml merges.a_release_is_not_delegated (the same seam)' },
    { text: 'base_ref != \'main\'', origin: 'operations.yaml merges.only_main_is_authorized (the check a transition rule or a transition rebuild became)' },
    { text: 'merge_commit_sha == null', origin: 'operations.yaml merges.unreceipted_names_the_merge_commit (the check a transition rule or a transition rebuild became)' },
    { text: 'merged_by != persisted.merged_by and (persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merged_by_moves_only_when_merged (the check a transition rule or a transition rebuild became)' },
    { text: 'merge_commit_sha != persisted.merge_commit_sha and (persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merge_commit_sha_moves_only_when_merged (the check a transition rule or a transition rebuild became)' },
    { text: 'merged_at != persisted.merged_at and (persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merged_at_moves_only_when_merged (the check a transition rule or a transition rebuild became)' },
    { text: 'rederivation_detail != persisted.rederivation_detail and (persisted.status != \'merged\' or status != \'discrepant\')', origin: 'operations.yaml merges.rederivation_detail_moves_only_when_discrepant (the check a transition rule or a transition rebuild became)' },
    { text: 'source == \'contact\'', origin: 'operations.yaml work_item_created (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status != \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price)', origin: 'stop_loss.yaml stop_orders.order_not_active (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'requested\' and status == \'active\' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'stop_loss.yaml stop_orders.review_required (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price) and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'stop_loss.yaml stop_orders.change_over_threshold (the check a transition rule or a transition rebuild became)' },
    { text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)', origin: 'stop_loss.yaml stop_orders.trigger_too_far (the check a transition rule or a transition rebuild became)' },
    { text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null and trigger_price >= holding.current_price', origin: 'stop_loss.yaml stop_orders.trigger_at_or_above_price_on_change (the check a transition rule or a transition rebuild became)' },
    { text: 'issue_number != null', origin: 'operations.yaml work_items.filing_has_no_issue_yet (the check a transition rule or a transition rebuild became)' },
    { text: 'issue_number == null', origin: 'operations.yaml work_items.record_issue_names_the_issue (the check a transition rule or a transition rebuild became)' },
    { text: 'account.current_limit == null or account.credit_score == null or requested_amount > account.current_limit * 1.25 or account.credit_score < 600', origin: 'fintech_credit.yaml limit_requests.approval_outside_policy (the check a transition rule became)' },
    { text: '(persisted.status != \'filing\' or status != \'filed\')', origin: 'operations.yaml work_items.issue_number_moves_only_when_recorded (the check a transition rule became)' },
    { text: '(persisted.status != \'open\' or status != \'filing\')', origin: 'operations.yaml work_items.filing_since_moves_only_when_filing (the check a transition rule became)' },
    { text: 'persisted.filing_since != null and filing_since <= persisted.filing_since', origin: 'operations.yaml work_items.a_filing_starts_a_new_lease (the check a transition rule became)' },
    { text: '(persisted.status != \'filing\' or status != \'open\')', origin: 'operations.yaml work_items.status_reason_moves_only_when_filing_failed (the check a transition rule became)' },
    { text: 'revision != persisted.revision + 1', origin: 'operations.yaml merges.an_edge_advances_revision_by_one (the check a transition rule became)' },
    { text: 'status == persisted.status', origin: 'operations.yaml merges.revision_moves_only_with_an_edge (the check a transition rule became)' },
    { text: '(persisted.status != \'authorized\' or status != \'merged\') and (persisted.status != \'requested\' or status != \'unreceipted\')', origin: 'operations.yaml merges.merged_at_moves_only_when_merged (the check a transition rule became)' },
    { text: '(persisted.status != \'merged\' or status != \'discrepant\')', origin: 'operations.yaml merges.rederivation_detail_moves_only_when_discrepant (the check a transition rule became)' },
    { text: 'persisted.status != \'active\'', origin: 'stop_loss.yaml stop_orders.order_not_active (the check a transition rule became)' },
    { text: 'persisted.status == \'active\' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'stop_loss.yaml stop_orders.change_over_threshold (the check a transition rule became)' },
    { text: 'holding.current_price == null', origin: 'stop_loss.yaml stop_orders.price_unknown (the check a transition rule became)' },
    { text: 'units > holding.units', origin: 'stop_loss.yaml stop_orders.units_over_holding (the check a transition rule became)' },
    { text: 'holding.current_price != null and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)', origin: 'stop_loss.yaml stop_orders.trigger_too_far (the check a transition rule became)' },
];

/** The shipped engine test corpus (`expression-engine/tests/expression-parser.test.ts`). */
export const ENGINE_CORPUS: readonly CorpusEntry[] = [
    { text: '42', origin: 'engine: number literal' },
    { text: '3.14', origin: 'engine: decimal literal' },
    { text: 'true', origin: 'engine: boolean literal' },
    { text: 'false', origin: 'engine: boolean literal' },
    { text: '-5', origin: 'engine: negative literal (R2 — Unary, not folded)' },
    { text: 'quantity', origin: 'engine: bare identifier' },
    { text: 'quantity * unit_price', origin: 'engine: multiplication' },
    { text: 'subtotal + tax', origin: 'engine: addition' },
    { text: 'total - discount', origin: 'engine: subtraction' },
    { text: 'total / count', origin: 'engine: division' },
    { text: 'a + b * c', origin: 'engine: precedence' },
    { text: '(a + b) * c', origin: 'engine: grouping' },
    { text: '(a + b) * (c - d)', origin: 'engine: nested grouping' },
    { text: 'quantity + quantity', origin: 'engine: repeated identifier' },
    { text: 'status == "active"', origin: 'engine: double-quoted string' },
    { text: 'amount > 100', origin: 'engine: comparison' },
    { text: 'a and b', origin: 'engine: keyword and' },
    { text: 'a or b', origin: 'engine: keyword or' },
    { text: 'not active', origin: 'engine: keyword not over a bare identifier' },
    {
        text: 'a > 1 and b < 2',
        preMigration: 'a > 1 && b < 2',
        origin: 'engine: symbolic and',
    },
    {
        text: 'sep == "a||b"',
        origin: 'engine: `||` INSIDE a string literal — must survive both the old textual '
            + 'operator pre-pass and the new tokenizer untouched',
    },
    { text: 'menu_item.price', origin: 'engine: member access' },
    { text: 'menu_item.price * quantity', origin: 'engine: member in arithmetic' },
    { text: 'line_items.sum(amount)', origin: 'engine: aggregation' },
    { text: 'line_items.count()', origin: 'engine: zero-arg aggregation' },
    { text: 'reviews.avg(rating)', origin: 'engine: avg' },
    { text: 'bids.min(amount)', origin: 'engine: min' },
    { text: 'bids.max(amount)', origin: 'engine: max' },
    { text: 'line_items.sum(amount, status == "active")', origin: 'engine: FILTERED aggregation' },
    { text: 'apps@client.count()', origin: 'engine: REVERSE aggregation' },
    { text: 'apps@client.sum(seats, status == "active")', origin: 'engine: reverse + filtered aggregation' },
    { text: 'line_items.sum(amount) * 1.1', origin: 'engine: aggregation in arithmetic' },
    { text: 'line_items.sum(amount) + shipping', origin: 'engine: aggregation plus field' },
    { text: 'line_items.sum(amount) / line_items.count()', origin: 'engine: two aggregations' },
    { text: 'line_items.sum(qty * price) * tax_rate', origin: 'engine: expression inside an aggregation' },
    { text: 'line_items.count() > 0 ? line_items.avg(price) : 0', origin: 'engine: ternary over aggregations' },
    { text: 'quantity > 10 ? quantity * 0.9 : quantity', origin: 'engine: ternary' },
];

/**
 * The shipped rules-DSL test corpus (`contract-runtime/tests/rules-evaluator.test.ts` and
 * `dsl-null-guard.test.ts`). Parsed here against the ENGINE oracle — see the header note.
 */
export const RULES_CORPUS: readonly CorpusEntry[] = [
    { text: 'requested_amount <= credit_accounts.current_limit * 1.5', origin: 'rules: member in arithmetic' },
    { text: 'credit_accounts.credit_score >= 600', origin: 'rules: member comparison' },
    { text: 'requested_amount > credit_accounts.current_limit * 1.25', origin: 'rules: member comparison' },
    { text: 'a + b >= 8', origin: 'rules: arithmetic then comparison' },
    { text: 'a - b == 7', origin: 'rules: subtraction' },
    { text: 'a / 2 == 5', origin: 'rules: division' },
    { text: 'a / 0 == 5', origin: 'rules: division by zero (a value question, not a parse one)' },
    { text: '(a + b) * c == 20', origin: 'rules: grouping' },
    { text: 'verified == true', origin: 'rules: boolean comparison' },
    { text: 'balance < 0', origin: 'rules: comparison against zero' },
    { text: 'amount > 100', origin: 'rules: comparison' },
    { text: 'status == \'active\'', origin: 'rules: SINGLE-quoted string' },
    { text: 'status != \'closed\'', origin: 'rules: single-quoted inequality' },
    {
        text: 'a > 5 and b > 10',
        preMigration: 'a > 5 && b > 10',
        origin: 'rules: symbolic and',
    },
    {
        text: 'a > 5 or b > 10',
        preMigration: 'a > 5 || b > 10',
        origin: 'rules: symbolic or',
    },
    // ADR-0106 null-guard corpus — the presence-guard shapes the fail-closed mode depends on.
    { text: 'persisted.limit != null', origin: 'rules: presence guard (ADR-0106)' },
    { text: 'persisted.limit == null', origin: 'rules: absence guard (ADR-0106)' },
    { text: 'client == null', origin: 'rules: null comparison' },
    { text: 'client != null', origin: 'rules: null comparison' },
    { text: 'client == 5', origin: 'rules: non-null comparison' },
    { text: 'value == quote.n', origin: 'rules: binding value against a related field' },
];

/**
 * Shapes the shipped corpus does not contain (T011). Each closes a gap the equivalence gate would
 * otherwise not cover — not a wish-list.
 */
export const EXTENDED_CORPUS: readonly CorpusEntry[] = [
    // A date literal in binary-sibling position. The temporal rewrite promotes the string opposite
    // a `date` operand, and it matches on SIBLINGS — so the sibling's shape is load-bearing.
    { text: 'expiry_date > \'2026-01-01\'', origin: 'T011: date literal in binary-sibling position' },
    { text: 'due_date - \'2026-01-01\'', origin: 'T011: date literal opposite a subtraction' },
    { text: 'started_at >= \'2026-01-01T09:00:00[America/New_York]\'', origin: 'T011: zoned datetime literal sibling' },
    { text: 'shift_start < \'09:00:00\'', origin: 'T011: time literal sibling' },
    { text: 'term + \'P1M\'', origin: 'T011: period literal sibling' },
    // wallClockOperand forms — the extractor/cast family over a datetime.
    { text: 'hour(started_at)', origin: 'T011: wallClockOperand — unary extractor' },
    { text: 'year(created_at)', origin: 'T011: wallClockOperand — and `year` is a SHIPPED FIELD NAME (R1)' },
    { text: 'date(created_at)', origin: 'T011: wallClockOperand — cast' },
    { text: 'weekday(created_at)', origin: 'T011: wallClockOperand — weekday' },
    { text: 'now()', origin: 'T011: zero-arg clock function' },
    // The R1 lookahead pair — both readings ship, and only two-token lookahead admits both.
    { text: 'client.count', origin: 'T011/R1: `.count` with NO `(` — a Member' },
    { text: 'line_items.count()', origin: 'T011/R1: `.count()` WITH `(` — an Aggregation' },
    { text: 'year', origin: 'T011/R1: bare `year` — an Identifier (a field name: the deleted fleet_vehicle.yaml declared one)' },
    { text: 'a.b.c', origin: 'T011: member chain nests structurally, never an opaque dotted token' },
    // Both quote styles over the same value must produce the identical literal.
    { text: 'status == \'active\'', origin: 'T011: single-quoted' },
    { text: 'status == "active"', origin: 'T011: double-quoted' },
    // The negative forms (R2/R7). `-1` and `-(1)` are indistinguishable once the fold is reversed,
    // and the fold is exactly the kind of thing a later "cleanup" would reintroduce.
    { text: '-1', origin: 'T011/R2: negative constant is Unary, NOT folded' },
    { text: '-(1)', origin: 'T011/R7: parenthesised negative — identical tree to `-1`' },
    { text: 'x > -1', origin: 'T011/R2: negative constant in binary-sibling position' },
    { text: '2 * -3', origin: 'T011/R2: negative constant after an operator' },
    { text: '-x', origin: 'T011: unary minus over an identifier (narrow profiles admit this)' },
    // Ternary composition — the three interactions R1 stressed.
    { text: 'a ? b : c ? d : e', origin: 'T011/R1: nested conditional in the alternate (right-associative)' },
    { text: '(a ? b : c).d', origin: 'T011/R1: postfix over a parenthesised conditional' },
    { text: 'flag ? line_items.sum(amount) : 0', origin: 'T011/R1: aggregation inside a ternary branch' },
];

/** The full corpus the QI-002 gate runs over. */
export const CORPUS: readonly CorpusEntry[] = [
    ...CONTRACT_CORPUS,
    ...ENGINE_CORPUS,
    ...RULES_CORPUS,
    ...EXTENDED_CORPUS,
];

/**
 * Shapes the specified grammar admits but the **shipped parser cannot parse at all**, so no
 * equivalence oracle exists for them. They are not a widening: `args := conditional (',' conditional)*`
 * and the aggregation postfix are both in the grammar contract §1, and R1's prototype parsed them.
 * The shipped parser fails only because its aggregation placeholder pre-scan cannot nest an
 * aggregation inside a call argument list — a limitation the cut removes.
 *
 * The gate asserts the NEW parser accepts these, and asserts the OLD one still rejects them, so the
 * capability gain is recorded rather than assumed. If the old parser ever starts accepting one, the
 * entry belongs in {@link CORPUS} instead and the gate says so.
 */
export const NEW_ONLY_CORPUS: readonly CorpusEntry[] = [
    {
        text: 'round(line_items.sum(amount), 2)',
        origin: 'T011/R1: aggregation nested inside a call argument list — the shipped placeholder '
            + 'pre-scan cannot represent this; the descent parser can',
    },
];

/**
 * Inputs both parsers must reject. Equality of *rejection* is a weaker claim than equality of
 * tree, so these are asserted separately rather than folded into {@link CORPUS}.
 */
export const MUST_REJECT: readonly { readonly text: string; readonly why: string }[] = [
    { text: '', why: 'empty expression' },
    { text: '   ', why: 'whitespace-only expression' },
    { text: '+ +', why: 'operators with no operands' },
    { text: 'status == \'active', why: 'unterminated string literal' },
    { text: '(a + b', why: 'unclosed parenthesis' },
];
