// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Every template of the index validates offline with its labels, with the checks a publish runs
 * (`validateContractYaml`, handed the labels as a publish is), and so does its example change when it has one.
 * The roles the index says an owner is given are roles the contract declares, and the setup and the sample data are JSON: the setup names no person (no role assignment, no `users` record) and the sample is where they are.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { validateContractYaml } from '@zarel-ai/contract-validate';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- layout.cjs is the package's one statement of where each file is (the build reads it too)
const { templateFiles } = require('../layout.cjs') as { templateFiles: (dir: string, name: string) => TemplateFiles };

interface Labels { readonly [locale: string]: string }
interface TemplateFiles { readonly contract: string; readonly labels: Labels; readonly data?: string; readonly sample_data: string; readonly example_change?: { readonly contract: string; readonly labels: Labels } }
interface Declared { readonly name: string; readonly owner_roles: readonly string[] }

const ROOT = resolve(__dirname, '..');
const TEMPLATES = join(ROOT, 'templates');
const declared = (JSON.parse(readFileSync(join(ROOT, 'templates.json'), 'utf8')) as { templates: Declared[] }).templates;
const text = (relative: string): string => readFileSync(join(TEMPLATES, relative), 'utf8');

/** The tenant's owner role is provisioned by the platform and no contract declares it: the judge is told its name. */
const OWNER_ROLE = 'admin';

const judged = (contract: string, labels: Labels): ReturnType<typeof validateContractYaml> =>
    validateContractYaml(text(contract), undefined, undefined, new Map(Object.entries(labels).map(([locale, file]) => [locale, text(file)] as const)), [OWNER_ROLE]);

describe('every template of the index', () => {
    it('is not empty', () => {
        expect(declared.length).toBeGreaterThanOrEqual(8);
    });

    it.each(declared.map((t) => [t.name, t] as const))('%s validates with its labels, and its owner roles are its own', (name, template) => {
        const files = templateFiles(TEMPLATES, name);
        const result = judged(files.contract, files.labels);
        expect(result.errors).toEqual([]);
        expect(result.sidecars).toBe('judged');
        const roles = ((parse(text(files.contract)) as { roles?: { name: string }[] }).roles ?? []).map((r) => r.name);
        expect(template.owner_roles.filter((r) => !roles.includes(r))).toEqual([]);
        const sample = JSON.parse(text(files.sample_data)) as { users: unknown[] };
        expect(sample.users.length).toBeGreaterThan(0);
        if (files.data !== undefined) {
            const setup = JSON.parse(text(files.data)) as { users: unknown[]; records: Record<string, unknown[]> };
            expect(setup.users).toEqual([]);
            expect(setup.records['users']).toBeUndefined();
            // A setup row names no owner: whoever imports it owns it, so no person of anyone's tenant is named in a public package.
            const owners = Object.values(setup.records).flatMap((rows) => (rows as { owner_name?: string }[]).map((r) => r.owner_name));
            expect(owners.filter((owner) => owner !== undefined)).toEqual([]);
        }
    });

    const withExampleChange = declared.filter((t) => templateFiles(TEMPLATES, t.name).example_change !== undefined);

    it('has an example change to judge', () => {
        // A census that found none would pass every case below.
        expect(withExampleChange.map((t) => t.name)).toContain('food_delivery');
    });

    it.each(withExampleChange.map((t) => [t.name] as const))('%s: its example change validates with its labels', (name) => {
        const change = templateFiles(TEMPLATES, name).example_change;
        if (change === undefined) throw new Error(`${name} has no example change`);
        const result = judged(change.contract, change.labels);
        expect(result.errors).toEqual([]);
        expect(result.sidecars).toBe('judged');
    });
});
