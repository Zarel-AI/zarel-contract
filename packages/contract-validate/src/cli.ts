// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * CLI entry for local contract validation.
 *
 * esbuild bundles this into a single self-contained file that ships with the
 * `zarel-contract-design` skill (`scripts/validate.mjs`). It needs only
 * Node — no npm install, no network, no API key.
 *
 *   node validate.mjs <path-to-contract.yaml> [--owner-role <name>]...
 *
 * The `<name>.i18n.<locale>.yaml` files beside the contract are judged with it, as publish judges them. The tenant's owner role
 * is the platform's, not the contract's, and so are its labels: a sidecar that states one is refused. `--owner-role` names it, so the
 * refusal says why; without it the sidecar is refused for naming a role the contract does not hold.
 *
 * Exit codes: 0 = valid, 1 = invalid, 2 = usage / IO error.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { validateContractYaml } from './index.js';

/**
 * The locale sidecars beside a contract: `<name>.i18n.<locale>.yaml` for `<name>.yaml`, as publish takes them. Any locale
 * is read, so an unsupported one is refused by the judge, never skipped here.
 */
function sidecarsOf(file: string): Map<string, string> {
    const prefix = `${basename(file).replace(/\.ya?ml$/, '')}.i18n.`;
    const found = new Map<string, string>();
    for (const dirent of readdirSync(dirname(file), { withFileTypes: true })) {
        const entry = dirent.name;
        const extension = /\.ya?ml$/.exec(entry)?.[0];
        if (!dirent.isFile() || extension === undefined || !entry.startsWith(prefix)) continue;
        const locale = entry.slice(prefix.length, entry.length - extension.length);
        if (locale !== '') found.set(locale, readFileSync(join(dirname(file), entry), 'utf8'));
    }
    return found;
}

const USAGE = 'Usage: validate <path-to-contract.yaml> [--owner-role <name>]...\n';

/** The contract path and the owner roles the arguments name, or `null` when they are not that. */
function argumentsOf(args: readonly string[]): { readonly file: string; readonly ownerRoleNames: string[] } | null {
    const [file, ...rest] = args;
    if (file === undefined || file.startsWith('--')) return null;
    const ownerRoleNames: string[] = [];
    for (let i = 0; i < rest.length; i += 2) {
        const name = rest[i + 1];
        if (rest[i] !== '--owner-role' || name === undefined) return null;
        ownerRoleNames.push(name);
    }
    return { file, ownerRoleNames };
}

function main(): number {
    const parsed = argumentsOf(process.argv.slice(2));
    if (parsed === null) {
        process.stderr.write(USAGE);
        return 2;
    }
    const { file, ownerRoleNames } = parsed;

    let yamlContent: string;
    try {
        yamlContent = readFileSync(file, 'utf8');
    } catch (e) {
        process.stderr.write(`Cannot read file '${file}': ${(e as Error).message}\n`);
        return 2;
    }

    let sidecars: Map<string, string>;
    try {
        sidecars = sidecarsOf(file);
    } catch (e) {
        process.stderr.write(`Cannot read the sidecars beside '${file}': ${(e as Error).message}\n`);
        return 2;
    }

    const result = validateContractYaml(yamlContent, undefined, undefined, sidecars, ownerRoleNames);

    // Said every run, so a contract whose sidecars are not beside it is never read as judged with them.
    process.stdout.write(sidecars.size === 0
        ? `No sidecars found beside ${file} (<name>.i18n.<locale>.yaml): none judged.\n`
        : `Sidecars judged: ${[...sidecars.keys()].sort().join(', ')}.\n`);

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
