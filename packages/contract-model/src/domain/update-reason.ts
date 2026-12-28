// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The key of an update's payload that says WHY it takes its transition (`requires_reason`): an argument of the write and
 * never a field of the record, so an update cannot write a field of this name. A publish refuses a contract that says one
 * does (`updateReasonViolations`), and the engine reads the argument by this same name.
 */
export const UPDATE_REASON_KEY = 'reason';
