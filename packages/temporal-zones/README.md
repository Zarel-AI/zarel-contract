# @zarel-ai/temporal-zones

IANA named-zone and DST resolution for Zarel `datetime` and `period` values.

**Layer:** 1 (Infrastructure) · **Dependencies:** `@zarel-ai/expression-engine`, `@js-temporal/polyfill`

`@zarel-ai/expression-engine` owns the `ZoneResolver` interface and stays dependency-pure. This
package implements it, and it is the only place `@js-temporal/polyfill` is imported. A write, a
publish and an offline validation all parse a datetime through it, so they cannot disagree about
what a value means.

Zone rules come from the host's `Intl` time-zone data (Node.js ships full ICU by default).

## Key Exports

- `createZoneResolver` — the `ZoneResolver` the engine is given. A wall-clock in a spring-forward
  gap resolves to nothing; one in a fall-back overlap resolves to the earlier instant.
- `resolveDatetimeLiteral`, `normalizeDatetimeForStorage`, `datetimeStringToInstant` — the one parse
  of a datetime, with an offset policy for each side of storage (`reject` for what is being
  written, `use` for what was already written).
- `datetimeLiteralNamesAnInstant` — whether a contract's datetime literal names an instant. The
  publish path and `@zarel-ai/contract-validate` inject it into expression validation.
- `normalizePeriodForStorage`, `addPeriodToDate`, `addPeriodToDatetime`, `addPeriods` — calendar
  arithmetic on `period` values.
- `instantToWallClock`, `zonedCivil` — an instant read as a wall-clock in a zone.

## Testing

```bash
npm test -w @zarel-ai/temporal-zones
```
