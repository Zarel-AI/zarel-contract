// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Shared harness for the lint-script exit-code tests.
 *
 * Both sibling suites need the same thing: a synthetic package that TRIPS a lint rule, placed
 * where the script under test will read it but NOT inside the repo tree — writing probes into
 * `runtime/packages/` raced every suite that walks that tree and made
 * `ng003-tenant-timezone-single-source` intermittently red.
 *
 * It lives here because the two copies had already started to diverge in the same commit that
 * created them, and the next probe-writing test would have copied whichever it found first.
 * That is the duplication `scripts/library/lint-extra-scan-roots.mjs` was created to avoid one layer
 * down; this is the same argument one layer up.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Escapes a string for literal use inside a RegExp — probe paths are absolute and full of dots. */
export function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Creates `<tmp>/probe-pkg/src/<fileName>` containing `source`, hands the caller the temp ROOT
 * (to pass as `LINT_EXTRA_SCAN_PATHS`) and the probe's absolute path (to assert on), and removes
 * the whole tree afterwards whether the assertion passed or not.
 *
 * `realpathSync` because `tmpdir()` is a symlink on some platforms and the scripts report the
 * resolved path they walked.
 */
export function withProbe(
    fileName: string,
    source: string,
    body: (probeRoot: string, probeFile: string) => void,
): void {
    const probeRoot = realpathSync(mkdtempSync(join(tmpdir(), 'zarel-lint-probe-')));
    const srcDir = join(probeRoot, 'probe-pkg', 'src');
    mkdirSync(srcDir, { recursive: true });
    const probeFile = join(srcDir, fileName);
    try {
        writeFileSync(probeFile, source, 'utf8');
        body(probeRoot, probeFile);
    } finally {
        rmSync(probeRoot, { recursive: true, force: true });
    }
}
