// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The list of cross-root reference CLASSES the carrier actually serves, derived
 * from the source that serves them.
 *
 * ## Why this exists
 *
 * `cross-root-reference-errors.test.ts` has to answer "is every class the carrier
 * routes either covered by a case or deliberately deferred". Answering it from a
 * hand-written list beside the check is not an answer: an enumeration restated
 * next to the thing it is checked against is satisfied by construction, and the
 * first version of that assertion was — every element came from the deferral set
 * the same expression then subtracted, so `gap` was `[]` whatever the source did.
 * A class could be routed through the carrier and never be covered, reported, or
 * deferred, which is the exact defect ADR-0138's Enforcement section names in the
 * eight-mirror locator.
 *
 * So the inventory is READ OUT OF `src/`. Adding a `require(...)` call adds a row
 * here whether or not anyone remembers this gate exists.
 *
 * ## Why the TypeScript AST and not a regexp
 *
 * The referencing path is rarely a plain string. It is a template with index
 * holes (`flows[${index}].name`), sometimes a concatenation of two
 * templates, and in `validateEventDefinitions` a template built on a local alias
 * (`` const at = `events.rules[${index}]` `` … `` `${at}.entity` ``). A textual
 * scan resolves none of that, and the failure mode of a textual scan is a
 * plausible-looking WRONG class — the repo has already been bitten by a
 * split-on-delimiter parser letting a row escape its assertion.
 *
 * The AST resolves the alias lexically and every unresolved hole becomes an
 * explicit {@link HOLE} marker, which either normalises to `[]` (an index) or to
 * `*` (a computed key, e.g. `capabilities[].*` for the per-type config key). A
 * class that still carries a marker in a position the shape rule forbids THROWS
 * rather than being reported as a class nobody wrote.
 *
 * ## Scope
 *
 * `<package>/src` only — the tree `ContractParser.parse` executes. Carrier sites
 * outside this package (`contract-service`'s channel import, `contract-api`'s
 * field-transition seam) resolve against full tenant state, are unreachable from
 * a parse, and are gated where they live.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';

/**
 * Stands in for a `${…}` the scan could not resolve to a literal. Printable and
 * impossible inside a path segment, so it survives to the shape check instead of
 * disappearing into a plausible class name.
 */
const HOLE = '<?>';

const CARRIER = 'CrossRootReferenceCollector';

/** A well-formed reference class: a literal root, then dotted segments and `[]`. */
const CLASS_SHAPE = /^[a-z_][a-z0-9_]*(?:\[\])?(?:\.(?:\*|[a-z_][a-z0-9_]*)(?:\[\])?)*$/;

/** One place in `src/` that hands a referencing path to the carrier. */
export interface CarrierSite {
    /** The normalised class, e.g. `events.rules[].entity`. */
    readonly referenceClass: string;
    /** `parser/contract-validator.ts:230`, for an actionable failure message. */
    readonly at: string;
}

function tsFilesUnder(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return tsFilesUnder(full);
        return entry.isFile() && full.endsWith('.ts') && !full.endsWith('.d.ts') ? [full] : [];
    });
}

/** The initializer of the nearest enclosing `const <id> = …`, if there is one. */
function lookupConst(id: ts.Identifier): ts.Expression | undefined {
    for (let scope: ts.Node | undefined = id.parent; scope; scope = scope.parent) {
        if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
        for (const statement of scope.statements) {
            if (!ts.isVariableStatement(statement)) continue;
            for (const declaration of statement.declarationList.declarations) {
                if (ts.isIdentifier(declaration.name) && declaration.name.text === id.text
                    && declaration.initializer) {
                    return declaration.initializer;
                }
            }
        }
    }
    return undefined;
}

/** Fold an expression to its literal text, leaving a {@link HOLE} where it cannot. */
function literalize(node: ts.Expression): string {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isParenthesizedExpression(node)) return literalize(node.expression);
    if (ts.isTemplateExpression(node)) {
        return node.head.text + node.templateSpans
            .map((span) => literalizeSubstitution(span.expression) + span.literal.text)
            .join('');
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        return literalize(node.left) + literalize(node.right);
    }
    return HOLE;
}

/** A `${…}` inside a template: follow a local alias, otherwise leave a hole. */
function literalizeSubstitution(expression: ts.Expression): string {
    if (ts.isIdentifier(expression)) {
        const initializer = lookupConst(expression);
        return initializer ? literalize(initializer) : HOLE;
    }
    return literalize(expression);
}

/** `capabilities[<?>].<?>` → `capabilities[].*` — an index is erased, a key is a wildcard. */
const normalize = (raw: string): string => raw.split(`[${HOLE}]`).join('[]').split(HOLE).join('*');

/** Does `identifier` name a local `new CrossRootReferenceCollector()`? */
function isCollector(identifier: ts.Expression): boolean {
    if (!ts.isIdentifier(identifier)) return false;
    const initializer = lookupConst(identifier);
    return !!initializer && ts.isNewExpression(initializer)
        && ts.isIdentifier(initializer.expression) && initializer.expression.text === CARRIER;
}

/**
 * Every carrier site under `srcRoot`, in file order.
 *
 * THROWS rather than skipping anything it cannot account for: a site quietly
 * dropped from this inventory is a class quietly excused from coverage, which is
 * the failure this whole mechanism exists to prevent.
 */
export function carrierSites(srcRoot: string): CarrierSite[] {
    const sites: CarrierSite[] = [];
    for (const file of tsFilesUnder(srcRoot)) {
        const source = ts.createSourceFile(
            file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, /* setParentNodes */ true,
        );
        // The module that DEFINES the carrier forwards a `referencingPath` parameter
        // into `add({ referencingPath, … })`; it declares no class of its own.
        if (source.statements.some((s) => ts.isClassDeclaration(s) && s.name?.text === CARRIER)) continue;

        const where = (node: ts.Node): string =>
            `${path.relative(srcRoot, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

        const record = (node: ts.Node, expression: ts.Expression): void => {
            const referenceClass = normalize(literalize(expression));
            if (!CLASS_SHAPE.test(referenceClass)) {
                throw new Error(
                    `carrier site at ${where(node)} did not resolve to a reference class: `
                    + `"${referenceClass}". Teach the scan to fold this expression rather than `
                    + 'letting the class go unreported.',
                );
            }
            sites.push({ referenceClass, at: where(node) });
        };

        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
                && node.expression.name.text === 'require') {
                if (!isCollector(node.expression.expression)) {
                    throw new Error(
                        `unclassifiable '.require(' at ${where(node)} — its receiver is not a local `
                        + `'new ${CARRIER}()'. If it is a carrier held some other way, teach this scan; `
                        + 'silently skipping it would excuse its reference class from coverage.',
                    );
                }
                const referencingPath = node.arguments[0];
                if (referencingPath === undefined) {
                    throw new Error(`'.require(' at ${where(node)} carries no referencing path`);
                }
                record(node, referencingPath);
            }
            // Also catches `renderCrossRootReference({ … })` and `collector.add({ … })`.
            if (ts.isObjectLiteralExpression(node)) {
                for (const property of node.properties) {
                    if (property.name === undefined) continue;
                    if (!ts.isIdentifier(property.name) || property.name.text !== 'referencingPath') continue;
                    if (!ts.isPropertyAssignment(property)) {
                        throw new Error(
                            `'referencingPath' at ${where(property)} is not a plain property assignment, `
                            + 'so its reference class cannot be read. Teach this scan.',
                        );
                    }
                    record(property, property.initializer);
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    return sites;
}

/**
 * Does a concrete covered path satisfy a (possibly wildcarded) class? A derived
 * class carries `*` where the source computes the key — `capabilities[].*` is
 * satisfied by `capabilities[].config.output_schema`.
 */
export function classIsCovered(referenceClass: string, covered: ReadonlySet<string>): boolean {
    if (covered.has(referenceClass)) return true;
    if (!referenceClass.includes('*')) return false;
    const pattern = new RegExp(`^${referenceClass
        .split('*')
        .map((literal) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('[A-Za-z0-9_.]+')}$`);
    return [...covered].some((candidate) => pattern.test(candidate));
}
