// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Order two strings by UTF-16 code unit — the order a bare `Array.prototype.sort()` uses, and the
 * same on every host.
 *
 * NOT `localeCompare`. With no locale it collates by the runtime's DEFAULT locale and whatever ICU
 * data the binary was built with, and with one it still moves with that ICU's CLDR version — so
 * two `runtime-api` instances could publish one catalogue in two orders under an ETag (which
 * hashes no body) claiming they are the same. A published array's order is a property of its data
 * here, never of the host that built it.
 *
 * The one comparator for that, in layer 0 so the contract package's catalogue sorts and the
 * runtime's projections share it.
 */
export function compareCodeUnits(a: string, b: string): number {
    if (a < b) return -1;
    return a > b ? 1 : 0;
}
