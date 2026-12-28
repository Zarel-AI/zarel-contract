// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Build `@zarel-ai/contract-templates`: `dist/templates/<name>/` (each template's files, as they are in `templates/`) and
 * `dist/index.json`, the declared index (`templates.json`) with the files of each template added, as paths relative to the
 * index, so a consumer finds a file through the index and never knows the layout.
 *
 * The declaration and the directories are held to each other here: a declared template with no directory, a directory with
 * no declaration, and a template missing a file the layout requires (`layout.cjs`) each fail the build.
 *
 * Usage: node build.mjs [--out <dir>]   (default `dist`)
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { templateFiles } = require('./layout.cjs');

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = resolve(here, 'templates');
const KINDS = ['solution', 'template'];
const args = process.argv.slice(2);
const out = resolve(here, args.includes('--out') ? args[args.indexOf('--out') + 1] : 'dist');

const declared = JSON.parse(readFileSync(resolve(here, 'templates.json'), 'utf8')).templates;
const directories = readdirSync(SOURCE, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const names = declared.map((t) => t.name);

const problems = [
    ...names.filter((n, i) => names.indexOf(n) !== i).map((n) => `'${n}' is declared twice`),
    ...names.filter((n) => !directories.includes(n)).map((n) => `'${n}' is declared and has no directory`),
    ...directories.filter((d) => !names.includes(d)).map((d) => `directory '${d}' is not declared in templates.json`),
    ...declared.filter((t) => !KINDS.includes(t.kind)).map((t) => `'${t.name}' has kind '${t.kind}', not one of ${KINDS.join(', ')}`),
    ...declared.filter((t) => typeof t.display_name !== 'string' || !Array.isArray(t.owner_roles) || typeof t.engine !== 'string')
        .map((t) => `'${t.name}' lacks a display_name, owner_roles or engine`),
];
if (problems.length > 0) {
    console.error(`templates.json and templates/ disagree:\n- ${problems.join('\n- ')}`);
    process.exit(1);
}

const prefixed = (value) => (typeof value === 'string' ? `templates/${value}` : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, prefixed(v)])));
const index = { templates: declared.map((t) => ({ ...t, files: prefixed(templateFiles(SOURCE, t.name)) })) };

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(SOURCE, resolve(out, 'templates'), { recursive: true });
writeFileSync(resolve(out, 'index.json'), `${JSON.stringify(index, null, 4)}\n`);
console.log(`Built ${index.templates.length} templates into ${out}`);
