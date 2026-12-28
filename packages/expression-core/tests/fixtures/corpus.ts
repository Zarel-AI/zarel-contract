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
    // the contract templates (`@zarel-ai/contract-templates`), added with the templates that carry them
    { text: 'status != \'requested\' and status != \'not_quoted\' and status != \'dropped\'', origin: 'quotes.was_sent' },
    { text: 'was_sent ? subtotal : null', origin: 'quotes.quoted_subtotal' },
    { text: 'was_sent ? discount : null', origin: 'quotes.quoted_discount' },
    { text: 'was_sent ? total : null', origin: 'quotes.quoted_total' },
    { text: 'quote.is_mine and quote.was_sent', origin: 'quote_lines.is_of_my_sent_quote' },
    { text: 'registrations@event.count(1, status == \'awaiting_payment\' or status == \'refunding_charge\' or status == \'confirmed\' or status == \'paid\' or status == \'refunding\' or status == \'attended\' or status == \'no_show\')', origin: 'events.places_taken' },
    { text: 'capacity - places_taken', origin: 'events.places_left' },
    { text: 'registrations@event.count(1, status == \'requested\')', origin: 'events.waiting' },
    { text: 'registrations@event.count(1, status == \'requested\' or status == \'awaiting_payment\' or status == \'refunding_charge\' or status == \'confirmed\' or status == \'paid\' or status == \'refunding\')', origin: 'events.unsettled' },
    { text: 'status != \'draft\'', origin: 'events.is_announced' },
    { text: 'starts_at <= now()', origin: 'events.opens_before_it_starts' },
    { text: 'persisted.status != \'draft\'', origin: 'events.what_was_offered_stands' },
    { text: 'places_taken == null or capacity < places_taken', origin: 'events.never_fewer_places_than_taken' },
    { text: 'cancellation_reason == null', origin: 'events.a_reason_is_stated' },
    { text: 'persisted.status != \'open\' and persisted.status != \'closed\'', origin: 'events.the_reason_stands_once_cancelled' },
    { text: 'unsettled == null or unsettled > 0', origin: 'events.settled_when_nobody_is_owed' },
    { text: 'starts_at > now() or unsettled == null or unsettled > 0', origin: 'events.finished_when_all_is_told' },
    { text: 'event.title', origin: 'registrations.event_title' },
    { text: 'attendee == actor', origin: 'registrations.is_mine' },
    { text: 'value == event.price', origin: 'registrations.price' },
    { text: 'value == event.starts_at', origin: 'registrations.starts_at' },
    { text: 'event + \' \' + attendee', origin: 'registrations.event_attendee' },
    { text: 'is_mine != true', origin: 'registrations.registers_oneself' },
    { text: 'event.status != \'open\' or event.starts_at <= now()', origin: 'registrations.event_is_open' },
    { text: 'event.places_taken >= event.capacity', origin: 'registrations.there_is_a_place' },
    { text: 'price > price * 0', origin: 'registrations.a_paid_place_is_paid' },
    { text: 'price <= price * 0', origin: 'registrations.a_free_place_is_not_charged' },
    { text: 'event.status != \'cancelled\' and starts_at - now() < duration(event.refund_days, 0, 0, 0)', origin: 'registrations.a_late_refund_waits_for_the_organizer' },
    { text: 'event.status != \'cancelled\' and starts_at <= now()', origin: 'registrations.no_refund_once_it_started' },
    { text: 'event.status == \'cancelled\' or starts_at - now() > duration(0, 12, 0, 0)', origin: 'registrations.check_in_on_the_day' },
    { text: 'event.status == \'cancelled\' or starts_at > now()', origin: 'registrations.absent_only_afterwards' },
    { text: 'status == \'requested\' and date(starts_at) < as_of', origin: 'is_left_without_a_place' },
    { text: '(status == \'confirmed\' or status == \'paid\') and date(starts_at) < as_of', origin: 'is_absent' },
    { text: 'manager != null and manager.name == name', origin: 'users.not_ones_own_manager' },
    { text: 'employee == actor', origin: 'claims.is_mine' },
    { text: 'employee.manager == actor', origin: 'claims.is_my_team' },
    { text: 'expenses@claim.count()', origin: 'claims.expense_count' },
    { text: 'expenses@claim.sum(amount)', origin: 'claims.total' },
    { text: 'expense_count == 0', origin: 'claims.submit_needs_expenses' },
    { text: 'employee.manager == null', origin: 'claims.submit_needs_a_manager' },
    { text: 'is_mine != false', origin: 'claims.never_ones_own_claim' },
    { text: 'expense_policy.approval_limit == null or total == null or total > expense_policy.approval_limit', origin: 'claims.manager_alone_only_within_limit' },
    { text: 'expense_policy.approval_limit != null and total != null and total <= expense_policy.approval_limit', origin: 'claims.finance_only_above_limit' },
    { text: 'decision_reason == null or decision_reason == persisted.decision_reason', origin: 'claims.a_reason_is_stated' },
    { text: 'payment_reference == null or paid_on == null or paid_on > today()', origin: 'claims.a_payment_is_recorded' },
    { text: 'persisted.status != \'draft\' and persisted.status != \'returned\'', origin: 'claims.purpose_stands_once_submitted' },
    { text: 'persisted.status != \'submitted\' and persisted.status != \'pending_finance\'', origin: 'claims.a_decision_stands' },
    { text: 'persisted.status != \'approved\'', origin: 'claims.a_payment_stands' },
    { text: 'expense_count == null or expense_count > 0', origin: 'claims.discard_only_when_empty' },
    { text: 'claim.employee == actor and (claim.status == \'draft\' or claim.status == \'returned\')', origin: 'expenses.is_in_my_open_claim' },
    { text: 'claim.employee == actor', origin: 'expenses.is_mine' },
    { text: 'claim.is_my_team', origin: 'expenses.is_my_team' },
    { text: 'receipt_number == null ? null : receipt_number + \' \' + spent_on', origin: 'expenses.receipt_key' },
    { text: 'claim.status != \'draft\' and claim.status != \'returned\'', origin: 'expenses.claim_is_open' },
    { text: 'category.active != true', origin: 'expenses.category_is_active' },
    { text: 'category.limit_per_expense != null and amount > category.limit_per_expense', origin: 'expenses.within_the_category_limit' },
    { text: 'receipt_number == null and (expense_policy.receipt_required_from == null or amount >= expense_policy.receipt_required_from)', origin: 'expenses.receipt_is_stated' },
    { text: 'spent_on > today()', origin: 'expenses.already_spent' },
    { text: 'expense_policy.max_age_days != null and spent_on < today() - period(0, 0, 0, expense_policy.max_age_days)', origin: 'expenses.old_expense_waits_for_finance' },
    { text: 'status == \'approved\'', origin: 'claim.approved' },
    { text: 'calendar + \' \' + day', origin: 'holidays.calendar_day' },
    { text: 'weekday(day) > 5', origin: 'holidays.falls_on_a_working_day' },
    { text: 'leave_requests@balance.sum(days, uses_balance == true and (status == \'pending\' or status == \'approved\' or status == \'taken\'))', origin: 'leave_balances.days_committed' },
    { text: 'days_committed == null ? days_granted : days_granted - days_committed', origin: 'leave_balances.days_left' },
    { text: 'employee * 10000 + year', origin: 'leave_balances.employee_year' },
    { text: 'days_committed != null and days_granted < days_committed', origin: 'leave_balances.never_below_what_is_committed' },
    { text: 'value == leave_type.uses_balance', origin: 'leave_requests.uses_balance' },
    { text: 'value == employee.calendar', origin: 'leave_requests.calendar' },
    { text: '(last_day - first_day) / duration(1, 0, 0, 0) + 1', origin: 'leave_requests.range_days' },
    { text: 'floor(range_days / 7) * 5 + range_days % 7 - max(0, min(weekday(first_day) + range_days % 7 - 1, 7) - max(weekday(first_day), 6) + 1)', origin: 'leave_requests.weekdays_in_range' },
    { text: 'datetime(first_day, time(0, 0, 0))', origin: 'leave_requests.away_from' },
    { text: 'datetime(last_day + period(0, 0, 0, 1), time(0, 0, 0))', origin: 'leave_requests.away_until' },
    { text: 'leave_type.active != true', origin: 'leave_requests.leave_type_is_active' },
    { text: 'last_day < first_day', origin: 'leave_requests.last_day_not_before_first' },
    { text: 'balance.employee != employee or balance.year != year(first_day) or balance.year != year(last_day)', origin: 'leave_requests.the_balance_is_ones_own_of_that_year' },
    { text: 'days != weekdays_in_range - calendar.holidays@calendar.count(null, day >= written.first_day and day <= written.last_day)', origin: 'leave_requests.days_are_the_working_days' },
    { text: 'uses_balance == true and days > balance.days_left', origin: 'leave_requests.within_the_balance' },
    { text: 'first_day < today() + period(0, 0, 0, leave_type.notice_days)', origin: 'leave_requests.short_notice_waits_for_hr' },
    { text: 'leave_type.needs_document == true and document_reference == null', origin: 'leave_requests.the_document_is_stated' },
    { text: 'persisted.status != \'pending\'', origin: 'leave_requests.what_was_decided_stands' },
    { text: 'first_day <= today()', origin: 'leave_requests.cancel_only_before_it_starts' },
    { text: 'last_day >= today()', origin: 'leave_requests.taken_only_after_the_last_day' },
    { text: 'status == \'approved\' and last_day < as_of', origin: 'is_over' },
    { text: 'status == \'pending\' and last_day < as_of', origin: 'is_over_undecided' },
    { text: 'customer == actor', origin: 'quotes.is_mine' },
    { text: 'quote_lines@quote.count()', origin: 'quotes.line_count' },
    { text: 'quote_lines@quote.sum(amount)', origin: 'quotes.subtotal' },
    { text: 'subtotal - discount', origin: 'quotes.total' },
    { text: 'line_count == 0', origin: 'quotes.needs_a_line' },
    { text: 'subtotal != null and discount >= subtotal', origin: 'quotes.discount_below_the_subtotal' },
    { text: 'sales_policy.discount_limit_percent == null or subtotal == null or discount * 100 > subtotal * sales_policy.discount_limit_percent', origin: 'quotes.a_large_discount_is_signed' },
    { text: 'persisted.status != \'requested\'', origin: 'quotes.the_price_stands_once_sent' },
    { text: 'accepted_total == null or accepted_total != total', origin: 'quotes.accepts_the_exact_total' },
    { text: 'persisted.status != \'sent\'', origin: 'quotes.the_accepted_total_stands' },
    { text: 'persisted.status != \'requested\' and persisted.status != \'sent\' and persisted.status != \'expired\' and persisted.status != \'paid\'', origin: 'quotes.a_reason_stands' },
    { text: 'item.name', origin: 'quote_lines.item_name' },
    { text: 'value == item.unit_price', origin: 'quote_lines.unit_price' },
    { text: 'quote.is_mine and quote.status != \'requested\' and quote.status != \'not_quoted\' and quote.status != \'dropped\'', origin: 'quote_lines.is_of_my_sent_quote' },
    { text: 'quote.status != \'requested\'', origin: 'quote_lines.lines_stand_once_sent' },
    { text: 'item.active != true', origin: 'quote_lines.item_is_active' },
    { text: 'service * 1000000 + professional', origin: 'service_professionals.pair' },
    { text: 'professional.user == actor', origin: 'appointments.is_my_agenda' },
    { text: 'service.service_professionals@service.count(null, pair == written.service_pair) == 0', origin: 'appointments.service_is_given_by_the_professional' },
    { text: 'landlord == actor', origin: 'properties.is_mine_as_landlord' },
    { text: 'value == property.landlord', origin: 'leases.landlord' },
    { text: 'renter == actor', origin: 'leases.is_mine_as_renter' },
    { text: 'lease.renter == actor', origin: 'rent_charges.is_mine_as_renter' },
    { text: 'lease.landlord == actor', origin: 'rent_charges.is_mine_as_landlord' },
    { text: 'actor.has_role(\'renter\') and not actor.has_role(\'staff\') and not lease.is_mine_as_renter', origin: 'maintenance_requests.lease_is_the_renters_own' },
    { text: 'value == request.lease', origin: 'estimates.lease' },
    { text: 'value == lease.landlord', origin: 'estimates.landlord' },
    { text: 'opens_at != null and closes_at != null and closes_at <= opens_at', origin: 'opening_hours.closes_after_opens' },
    { text: 'appointments@customer.count(1, status == \'no_show\')', origin: 'users.no_show_count' },
    { text: 'value == service.duration_minutes', origin: 'appointments.duration_minutes' },
    { text: 'starts_at + duration(0, 0, duration_minutes, 0)', origin: 'appointments.ends_at' },
    { text: 'professional.name', origin: 'appointments.professional_name' },
    { text: 'service.name', origin: 'appointments.service_name' },
    { text: 'starts_at != null and starts_at < now()', origin: 'appointments.not_in_past' },
    { text: 'persisted.starts_at - now() < duration(0, studio_policy.change_notice_hours, 0, 0) and not actor.has_role(\'reception\')', origin: 'appointments.late_change_needs_reception' },
    { text: 'starts_at > now()', origin: 'appointments.attendance_after_start' },
    { text: 'status == \'booked\'', origin: 'appointment_reminder' },
    { text: 'claims_policy.adjuster_approval_limit == null or approved_amount == null or (approved_amount > claims_policy.adjuster_approval_limit and not actor.has_role(\'claims_manager\'))', origin: 'claims.adjuster_approval_limit_exceeded' },
    { text: 'service.active != true', origin: 'claims.service_not_covered' },
    { text: 'provider.claims@provider.count(1, claimant == written.claimant and visit_key == written.visit_key and service_date == written.service_date and status != "denied") > 0', origin: 'claims.one_claim_per_visit' },
    { text: 'denial_reason == null', origin: 'claims.a_denial_states_its_reason' },
    { text: '(approved_amount != persisted.approved_amount and not (status == "approved" and persisted.status != "approved")) or (denial_reason != persisted.denial_reason and not (status == "denied" and persisted.status != "denied"))', origin: 'claims.a_decision_is_written_once' },
    { text: 'service * 1000000 + provider', origin: 'claims.visit_key' },
    { text: 'deliveries@request.sum(quantity)', origin: 'purchase_requests.received_quantity' },
    { text: 'requester_name == actor.user_name', origin: 'purchase_requests.no_self_approval_manager' },
    { text: 'purchase_policy.approval_limit == null or estimated_amount > purchase_policy.approval_limit', origin: 'purchase_requests.manager_alone_only_under_limit' },
    { text: 'purchase_policy.approval_limit != null and estimated_amount <= purchase_policy.approval_limit', origin: 'purchase_requests.finance_only_over_limit' },
    { text: 'supplier == null or supplier.status != \'active\'', origin: 'purchase_requests.order_needs_registered_supplier' },
    { text: 'persisted.status != \'approved\' and persisted.status != \'pending_manager\' and persisted.status != \'pending_finance\' and supplier != persisted.supplier', origin: 'purchase_requests.supplier_fixed_once_ordered' },
    { text: 'received_quantity == null or received_quantity < quantity', origin: 'purchase_requests.close_only_when_complete' },
    { text: 'received_quantity == null or received_quantity <= 0 or received_quantity >= quantity', origin: 'purchase_requests.close_short_needs_some_delivery' },
    { text: 'received_quantity != null and received_quantity > 0', origin: 'purchase_requests.cancel_ordered_only_if_nothing_arrived' },
    { text: 'decision_reason == null', origin: 'purchase_requests.a_reason_is_stated' },
    { text: 'request.status != \'ordered\'', origin: 'deliveries.only_for_open_orders' },
    { text: '(request.received_quantity == null and quantity > request.quantity) or (request.received_quantity != null and request.received_quantity + quantity > request.quantity)', origin: 'deliveries.not_more_than_ordered' },
    { text: 'leases@property.count(1, status == \'active\')', origin: 'properties.running_leases' },
    { text: 'leases@property.sum(monthly_rent, status == \'active\')', origin: 'properties.current_rent' },
    { text: 'leases@property.max(end_date, status == \'active\')', origin: 'properties.current_lease_end' },
    { text: 'rent_charges@lease.property.sum(amount_received, status == \'paid\')', origin: 'properties.rent_received' },
    { text: 'rent_charges@lease.property.sum(amount, status != \'paid\')', origin: 'properties.rent_outstanding' },
    { text: 'rent_charges@lease.property.count(1, status == \'late\')', origin: 'properties.late_months' },
    { text: 'maintenance_requests@lease.property.count(1, status == \'open\' or status == \'in_progress\')', origin: 'properties.open_requests' },
    { text: 'estimates@request.lease.property.count(1, status == \'submitted\')', origin: 'properties.estimates_pending' },
    { text: 'property.address', origin: 'leases.property_address' },
    { text: 'deposit_deductions@lease.sum(amount)', origin: 'leases.deposit_deducted' },
    { text: 'deposit_paid - deposit_deducted', origin: 'leases.deposit_to_return' },
    { text: 'rent_charges@lease.count(1, amount >= 0)', origin: 'leases.months_charged' },
    { text: 'rent_charges@lease.count(1, status == \'paid\')', origin: 'leases.months_paid' },
    { text: 'rent_charges@lease.count(1, status == \'late\')', origin: 'leases.months_late' },
    { text: 'rent_charges@lease.sum(amount, status != \'paid\')', origin: 'leases.rent_owed' },
    { text: 'rent_charges@lease.max(paid_on, status == \'paid\')', origin: 'leases.last_paid_on' },
    { text: 'status != \'active\'', origin: 'leases.born_running' },
    { text: 'start_date != null and end_date != null and end_date <= start_date', origin: 'leases.end_after_start' },
    { text: 'end_date > today()', origin: 'leases.not_ended_before_term' },
    { text: 'deposit_refunded != null and deposit_refunded > deposit_paid', origin: 'leases.refund_within_deposit' },
    { text: 'status == \'active\' and (deposit_settled_on != null or deposit_refunded != null or inspected_on != null)', origin: 'leases.settlement_after_end' },
    { text: 'inspected_on == null or deposit_settled_on == null or deposit_refunded == null or (deposit_deducted == null and deposit_refunded != deposit_paid) or (deposit_deducted != null and deposit_refunded != deposit_to_return)', origin: 'leases.close_only_when_settled' },
    { text: 'date(year(due_date), month(due_date), 1)', origin: 'rent_charges.rent_month' },
    { text: 'status == \'active\' and due_day == day(as_of) and start_date <= as_of and end_date >= as_of', origin: 'is_rent_due' },
    { text: 'lease + rent_month', origin: 'rent_charges.charge_key' },
    { text: 'status != \'due\'', origin: 'rent_charges.born_due' },
    { text: 'lease.status != \'active\'', origin: 'rent_charges.lease_must_be_active' },
    { text: 'amount != lease.monthly_rent', origin: 'rent_charges.amount_is_the_lease_rent' },
    { text: 'day(due_date) != lease.due_day', origin: 'rent_charges.due_on_lease_day' },
    { text: 'due_date > lease.end_date', origin: 'rent_charges.due_within_the_lease' },
    { text: 'rental_policy.late_rent_days == null or late_after_days != rental_policy.late_rent_days', origin: 'rent_charges.late_days_follow_policy' },
    { text: 'paid_on == null or amount_received == null', origin: 'rent_charges.payment_needs_details' },
    { text: 'lease.property_address', origin: 'maintenance_requests.property_address' },
    { text: 'estimates@request.count(1, status == \'approved\' or status == \'cleared\')', origin: 'maintenance_requests.go_aheads' },
    { text: 'estimates@request.count(1, status == \'refused\')', origin: 'maintenance_requests.refusals' },
    { text: 'status != \'open\'', origin: 'maintenance_requests.born_open' },
    { text: 'go_aheads == 0', origin: 'maintenance_requests.work_needs_go_ahead' },
    { text: 'refusals == 0', origin: 'maintenance_requests.decline_needs_refusal' },
    { text: 'final_cost == null', origin: 'maintenance_requests.close_needs_final_cost' },
    { text: 'rental_policy.estimate_limit == null or amount > rental_policy.estimate_limit', origin: 'estimates.above_limit' },
    { text: 'request.description', origin: 'estimates.request_description' },
    { text: 'request.urgency', origin: 'estimates.request_urgency' },
    { text: 'request.property_address', origin: 'estimates.property_address' },
    { text: 'status != \'submitted\'', origin: 'estimates.born_submitted' },
    { text: 'request.status != \'open\'', origin: 'estimates.request_must_be_open' },
    { text: 'rental_policy.estimate_limit != null and amount <= rental_policy.estimate_limit', origin: 'estimates.owner_decides_only_above_limit' },
    { text: 'refusal_reason == null', origin: 'estimates.refusal_needs_reason' },
    { text: 'persisted.status != \'submitted\' and amount != persisted.amount', origin: 'estimates.amount_frozen_once_decided' },
    { text: '(lease.status != \'ended\' and lease.status != \'ended_early\') or lease.deposit_settled_on != null', origin: 'deposit_deductions.lease_open_for_deductions' },
    { text: 'amount > lease.deposit_paid or (lease.deposit_deducted != null and lease.deposit_deducted + amount > lease.deposit_paid)', origin: 'deposit_deductions.deductions_within_deposit_on_create' },
    { text: 'amount > lease.deposit_paid or (lease.deposit_deducted != null and lease.deposit_deducted - persisted.amount + amount > lease.deposit_paid)', origin: 'deposit_deductions.deductions_within_deposit_on_update' },
    { text: 'approval_policy.approval_threshold == null or amount > approval_policy.approval_threshold', origin: 'purchase_requests.budget_owner_approves' },
    // investment_account
    { text: 'sales@holding.cash_account.sum(proceeds)', origin: 'cash_accounts.sale_proceeds' },
    { text: 'stop_orders@holding.cash_account.sum(proceeds, status == \'triggered\')', origin: 'cash_accounts.stop_proceeds' },
    { text: 'sale_proceeds == null ? stop_proceeds : (stop_proceeds == null ? sale_proceeds : sale_proceeds + stop_proceeds)', origin: 'cash_accounts.proceeds' },
    { text: 'withdrawal_requests@account.cash_account.sum(amount, status != \'rejected\')', origin: 'cash_accounts.withdrawn' },
    { text: 'proceeds == null ? opening_balance : opening_balance + proceeds', origin: 'cash_accounts.credited' },
    { text: 'withdrawn == null ? credited : credited - withdrawn', origin: 'cash_accounts.available' },
    { text: 'withdrawn != null and (proceeds == null ? opening_balance < withdrawn : opening_balance + proceeds < withdrawn)', origin: 'cash_accounts.opening_below_withdrawn' },
    { text: 'sales@holding.sum(units)', origin: 'holdings.units_sold' },
    { text: 'stop_orders@holding.sum(units, status == \'triggered\')', origin: 'holdings.units_stopped' },
    { text: 'units - (units_sold == null ? 0 : units_sold) - (units_stopped == null ? 0 : units_stopped)', origin: 'holdings.units_held' },
    { text: 'asset.name', origin: 'holdings.asset_name' },
    { text: 'asset.symbol', origin: 'holdings.symbol' },
    { text: 'asset.current_price', origin: 'holdings.current_price' },
    { text: 'asset.max_distance', origin: 'holdings.max_distance' },
    { text: 'asset.review_threshold', origin: 'holdings.review_threshold' },
    { text: 'units < (units_sold == null ? 0 : units_sold) + (units_stopped == null ? 0 : units_stopped)', origin: 'holdings.units_below_what_left' },
    { text: 'holding.current_price != null and holding.current_price <= trigger_price', origin: 'stop_orders.trigger_reached' },
    { text: 'holding.review_threshold == null or units * trigger_price > holding.review_threshold', origin: 'stop_orders.needs_review' },
    { text: 'persisted.status != \'active\'', origin: 'stop_orders.order_not_active' },
    { text: 'persisted.status == \'active\' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'stop_orders.change_over_threshold' },
    { text: 'holding.current_price == null', origin: 'stop_orders.price_unknown' },
    { text: 'units > holding.units_held', origin: 'stop_orders.units_over_holding' },
    { text: 'holding.current_price != null and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)', origin: 'stop_orders.trigger_too_far' },
    { text: 'holding.current_price != null and trigger_price >= holding.current_price', origin: 'stop_orders.trigger_at_or_above_price' },
    { text: 'executed_price == null or holding.current_price == null or executed_price != holding.current_price', origin: 'stop_orders.executed_at_the_current_price' },
    { text: 'holding.current_price == null or holding.current_price > trigger_price', origin: 'stop_orders.trigger_not_reached' },
    { text: 'proceeds == null or executed_price == null or proceeds != units * executed_price', origin: 'stop_orders.executed_proceeds' },
    { text: 'persisted.status == \'triggered\' and (executed_price != persisted.executed_price or proceeds != persisted.proceeds)', origin: 'stop_orders.execution_is_final' },
    { text: 'units * price', origin: 'sales.proceeds' },
    { text: 'holding.current_price != null and price != holding.current_price', origin: 'sales.sale_price_moved' },
    { text: 'cash_account.available', origin: 'payout_accounts.cash_available' },
    { text: 'amount > account.cash_available', origin: 'withdrawal_requests.withdrawal_over_cash' },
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
    // the former stop_loss template — a read field reads one reference, and every order check but the first fires
    // only on a write that sets the units or the trigger price
    { text: 'asset.name', origin: 'the former stop_loss template: computed holdings.asset_name' },
    { text: 'asset.symbol', origin: 'the former stop_loss template: computed holdings.symbol' },
    { text: 'asset.current_price', origin: 'the former stop_loss template: computed holdings.current_price' },
    { text: 'asset.max_distance', origin: 'the former stop_loss template: computed holdings.max_distance' },
    { text: 'holding.current_price != null and holding.current_price <= trigger_price', origin: 'the former stop_loss template: computed stop_orders.trigger_reached' },
    { text: 'persisted.status != \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price)', origin: 'the former stop_loss template: check order_not_active' },
    {
        text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price == null',
        origin: 'the former stop_loss template: check price_unknown',
    },
    { text: '(units != persisted.units or trigger_price != persisted.trigger_price) and units > holding.units', origin: 'the former stop_loss template: check units_over_holding' },
    {
        text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null'
            + ' and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)',
        origin: 'the former stop_loss template: check trigger_too_far',
    },
    {
        text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null'
            + ' and trigger_price >= holding.current_price',
        origin: 'the former stop_loss template: check trigger_at_or_above_price_on_change',
    },
    { text: 'holding.current_price != null and trigger_price >= holding.current_price', origin: 'the former stop_loss template: check trigger_at_or_above_price' },
    { text: 'units != persisted.units or trigger_price != persisted.trigger_price', origin: 'the former stop_loss template: check confirm_order_change' },
    { text: 'asset.review_threshold', origin: 'the former stop_loss template: computed holdings.review_threshold' },
    {
        text: 'holding.review_threshold == null or units * trigger_price > holding.review_threshold',
        origin: 'the former stop_loss template: computed stop_orders.needs_review',
    },
    {
        text: 'persisted.status == \'requested\' and status == \'active\''
            + ' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)',
        origin: 'the former stop_loss template: check review_required',
    },
    {
        text: 'persisted.status == \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price)'
            + ' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)',
        origin: 'the former stop_loss template: check change_over_threshold',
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
    { text: 'actor.present and holding.current_price != null and trigger_price >= holding.current_price', origin: 'the former stop_loss template: holdings a present person\'s go-ahead' },
    { text: 'not actor.present and holding.current_price != null and trigger_price >= holding.current_price', origin: 'the former stop_loss template: holdings an unattended write\'s go-ahead' },
    { text: 'actor.present', origin: 'the former stop_loss template: orders confirm_order_change' },
    { text: 'not actor.present', origin: 'the former stop_loss template: orders sign_unattended_order_change' },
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
    { text: 'persisted.status != \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price)', origin: 'the former stop_loss template: stop_orders.order_not_active (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'requested\' and status == \'active\' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'the former stop_loss template: stop_orders.review_required (the check a transition rule or a transition rebuild became)' },
    { text: 'persisted.status == \'active\' and (units != persisted.units or trigger_price != persisted.trigger_price) and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'the former stop_loss template: stop_orders.change_over_threshold (the check a transition rule or a transition rebuild became)' },
    { text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)', origin: 'the former stop_loss template: stop_orders.trigger_too_far (the check a transition rule or a transition rebuild became)' },
    { text: '(units != persisted.units or trigger_price != persisted.trigger_price) and holding.current_price != null and trigger_price >= holding.current_price', origin: 'the former stop_loss template: stop_orders.trigger_at_or_above_price_on_change (the check a transition rule or a transition rebuild became)' },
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
    { text: 'persisted.status != \'active\'', origin: 'the former stop_loss template: stop_orders.order_not_active (the check a transition rule became)' },
    { text: 'persisted.status == \'active\' and (holding.review_threshold == null or units * trigger_price > holding.review_threshold)', origin: 'the former stop_loss template: stop_orders.change_over_threshold (the check a transition rule became)' },
    { text: 'holding.current_price == null', origin: 'the former stop_loss template: stop_orders.price_unknown (the check a transition rule became)' },
    { text: 'units > holding.units', origin: 'the former stop_loss template: stop_orders.units_over_holding (the check a transition rule became)' },
    { text: 'holding.current_price != null and holding.max_distance != null and trigger_price < holding.current_price * (1 - holding.max_distance)', origin: 'the former stop_loss template: stop_orders.trigger_too_far (the check a transition rule became)' },
    { text: 'amount > 10000', origin: 'shared_budget.yaml purchase_requests.budget_owner_approves (the amount above which only the budget owner approves)' },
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
