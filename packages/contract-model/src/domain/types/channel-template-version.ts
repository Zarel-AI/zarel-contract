// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

/**
 * Which version of a channel's template a `message` effect means: the highest live one, whatever order the
 * versions are stored in. A channel holds every live version of a template, and an effect names only the id, so
 * the publish that judges the effect's variables and the sender that renders the template read this ONE
 * definition and cannot judge one version and send another.
 */
export function latestTemplateVersion<T extends { readonly version: number }>(
    versions: ReadonlyArray<T>,
    isNamed: (version: T) => boolean,
): T | undefined {
    let latest: T | undefined;
    for (const candidate of versions) {
        if (isNamed(candidate) && (latest === undefined || candidate.version > latest.version)) latest = candidate;
    }
    return latest;
}
