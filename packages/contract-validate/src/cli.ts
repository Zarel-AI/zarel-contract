// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * CLI entry for local contract validation.
 *
 * esbuild bundles this into a single self-contained file that ships with the
 * `zarel-contract-design` skill (`scripts/validate.mjs`). It needs only
 * Node — no npm install, no network, no API key.
 *
 *   node validate.mjs <path-to-contract.yaml>
 *
 * Exit codes: 0 = valid, 1 = invalid, 2 = usage / IO error.
 */

import { readFileSync } from 'node:fs';
import { CONTRIBUTED_NAMES, validateContractYaml } from './index.js';

function main(): number {
    const file = process.argv[2];
    if (!file) {
        process.stderr.write('Usage: validate <path-to-contract.yaml>\n');
        return 2;
    }

    let yamlContent: string;
    try {
        yamlContent = readFileSync(file, 'utf8');
    } catch (e) {
        process.stderr.write(`Cannot read file '${file}': ${(e as Error).message}\n`);
        return 2;
    }

    const result = validateContractYaml(yamlContent, CONTRIBUTED_NAMES);

    if (result.ok) {
        process.stdout.write(`✓ ${file} is a valid Zarel contract\n`);
    } else {
        process.stderr.write(`✗ ${file} is invalid:\n`);
        for (const err of result.errors) {
            process.stderr.write(`  - ${err}\n`);
        }
    }

    if (result.warnings.length > 0) {
        process.stdout.write(`\n${result.warnings.length} advisory warning(s) (non-blocking):\n`);
        for (const warn of result.warnings) {
            process.stdout.write(`  ⚠ ${warn}\n`);
        }
    }

    return result.ok ? 0 : 1;
}

process.exit(main());
