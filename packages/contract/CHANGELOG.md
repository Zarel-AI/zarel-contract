# Changelog — `@zarel-ai/contract`

## 0.4.0 — unreleased

A fix to what an expression computes, with three publish-time refusals of a text join that cannot say what it joins; no API changes.

### Fixed — a date, time or datetime joined to a text reads as its stored text

`receipt_number + ' ' + spent_on` read the `date` as the engine's number (`NR-55120 1796860800000`) and so stored it; it is now
`NR-55120 2026-12-10`, the text the field stores (a `time` is `09:00:00`, a `datetime` its stored `…[Zone]` text). The operand's
type decides it. A `duration` and a `period` join as before, comparison and arithmetic are unchanged, and a `datetime` that
is not a field or a literal, a datetime field of an aggregated row, and a `? :` (or `or`) whose branches differ in type with a
temporal one among them (a `null` branch included), cannot be joined to a text and are refused at publish. The package bundles the expression evaluator, so a contract validated here is judged by this rule.
