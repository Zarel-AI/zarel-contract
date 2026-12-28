// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
'use strict';
/**
 * Where each file of a template is, said ONCE. The build writes it into `dist/index.json` for a consumer, and the engine's
 * own tests read the same source tree through it, so no reader restates the layout.
 *
 * A template is a directory `templates/<name>/` holding:
 *   README.md, request.md                       what it is, and the request it answers
 *   <name>.yaml                                 the contract
 *   <name>.i18n.<locale>.yaml                   its labels, one per locale (the sidecars a publish judges beside it)
 *   <name>.data.json                            its SETUP, imported as a restore: what the agent needs to work (policy, limits,
 *                                               hours, categories, catalogue), owned by the tenant's owner. A template with nothing
 *                                               to set up has none, and its index entry has no `data`.
 *   <name>.sample.json                          its SAMPLE, imported as a restore after the setup: invented people and their
 *                                               activity, standing on the setup by the ids it names
 *   second-version/<name>.yaml and its labels   the example change, when the template has one
 * CommonJS, so a build script (ESM) and a jest suite (CommonJS) load the same file.
 */
const { existsSync } = require('node:fs');
const { join } = require('node:path');

/** The locales every template is labelled in. */
const LOCALES = ['en', 'es'];

const labelsOf = (dir, name) => Object.fromEntries(LOCALES.map((locale) => [locale, `${dir}/${name}.i18n.${locale}.yaml`]));

/**
 * The files of the template `name`, as paths relative to the directory that holds every template's directory.
 * Throws when a file the layout requires is absent (the setup is not required: see above), so a declaration with no directory, or a directory missing a file, fails where it is read.
 *
 * @param {string} templatesDir the directory holding `<name>/`
 * @param {string} name
 */
function templateFiles(templatesDir, name) {
    const dir = name;
    const files = {
        readme: `${dir}/README.md`,
        request: `${dir}/request.md`,
        contract: `${dir}/${name}.yaml`,
        labels: labelsOf(dir, name),
        sample_data: `${dir}/${name}.sample.json`,
    };
    // The setup is optional by its absence: a template with nothing to set up ships no empty file, and the index has no `data` key.
    if (existsSync(join(templatesDir, `${dir}/${name}.data.json`))) files.data = `${dir}/${name}.data.json`;
    const exampleDir = `${dir}/second-version`;
    if (existsSync(join(templatesDir, exampleDir))) {
        files.example_change = { contract: `${exampleDir}/${name}.yaml`, labels: labelsOf(exampleDir, name) };
    }
    const paths = [files.readme, files.request, files.contract, files.sample_data, ...Object.values(files.labels),
        ...(files.example_change ? [files.example_change.contract, ...Object.values(files.example_change.labels)] : [])];
    const missing = paths.filter((p) => !existsSync(join(templatesDir, p)));
    if (missing.length > 0) throw new Error(`template '${name}' lacks ${missing.join(', ')}`);
    return files;
}

module.exports = { LOCALES, templateFiles };
