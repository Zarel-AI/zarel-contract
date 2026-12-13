// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    TransientSchemaDefinitionSchema,
    FlowCapabilityDefinitionSchema,
    FlowStepSchema,
    FlowPolicyActionSchema,
    FlowDefinitionSchema,
    FlowConstraintSchema,
    SystemContractSchema,
    validateSchemaDerivations,
    validateFlowStepActionRefs,
    validateCapabilitySchemaRefs,
    validateCapabilityNames,
    validateFlowStepCapabilities,
    validateFlowDAGs,
} from '../src/parser/index';
import { CONSTRAINT_KINDS } from '../src/domain/constraint-vocabulary';

// ============================================================================
// Helpers
// ============================================================================

function minimalContract(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        metadata: { name: 'test-tenant' },
        roles: [{ name: 'admin' }],
        entities: [{
            name: 'tickets',
            fields: [
                { name: 'title', type: 'string', required: true },
                { name: 'status', type: 'enum', options: ['open', 'closed'] },
            ],
        }],
        ...overrides,
    };
}

// ============================================================================
// TransientSchemaDefinition
// ============================================================================

describe('TransientSchemaDefinitionSchema', () => {
    it('declares a field in the field vocabulary, constraints included', () => {
        const result = TransientSchemaDefinitionSchema.safeParse({
            fields: [
                { name: 'amount', type: 'currency', required: true, config: { default_currency: 'USD' }, constraints: { maximum: 500000 } },
                { name: 'kind', type: 'enum', options: ['a', 'b'] },
                { name: 'when', type: 'datetime' },
            ],
        });
        expect(result.success).toBe(true);
    });

    it('derives a field from an entity by naming it', () => {
        expect(TransientSchemaDefinitionSchema.safeParse({ from: 'tickets', take: ['title'], fields: [{ name: 'note', type: 'string' }] }).success).toBe(true);
    });

    it('refuses a named field with no `from`', () => {
        expect(TransientSchemaDefinitionSchema.safeParse({ take: ['title'] }).success).toBe(false);
    });

    it.each(['integer', 'object', 'array', 'uuid'])('refuses the old type %s', (type) => {
        expect(TransientSchemaDefinitionSchema.safeParse({ fields: [{ name: 'x', type }] }).success).toBe(false);
    });

    it.each(['format', 'minimum', 'properties', 'items', 'nullable', 'min_length'])('refuses the old key %s', (key) => {
        expect(TransientSchemaDefinitionSchema.safeParse({ fields: [{ name: 'x', type: 'string', [key]: 1 }] }).success).toBe(false);
    });

    it('refuses the old JSON-Schema-shaped body', () => {
        expect(TransientSchemaDefinitionSchema.safeParse({ type: 'object', properties: { x: { type: 'string' } } }).success).toBe(false);
    });

    it('refuses a constraint the type does not take, and a stored-field-only key', () => {
        expect(TransientSchemaDefinitionSchema.safeParse({ fields: [{ name: 'x', type: 'boolean', constraints: { maximum: 3 } }] }).success).toBe(false);
        expect(TransientSchemaDefinitionSchema.safeParse({ fields: [{ name: 'x', type: 'string', binding: { source: 'a' } }] }).success).toBe(false);
    });

    it('refuses a field declared twice', () => {
        expect(TransientSchemaDefinitionSchema.safeParse({ fields: [{ name: 'x', type: 'string' }, { name: 'x', type: 'number' }] }).success).toBe(false);
    });

    it('refuses an empty field list', () => {
        expect(TransientSchemaDefinitionSchema.safeParse({ fields: [] }).success).toBe(false);
    });
});

// ============================================================================
// FlowCapabilityDefinitionSchema
// ============================================================================

describe('FlowCapabilityDefinitionSchema', () => {
    it('refuses the retired `entity_action` kind', () => {
        const cap = {
            type: 'entity_action',
            name: 'create_ticket',
            action_ref: 'create_ticket',
            entity: 'tickets',
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(false);
    });

    it('accepts valid llm capability with config', () => {
        const cap = {
            type: 'llm',
            name: 'classify_issue',
            config: {
                prompt_template: 'Classify: {{user_message}}',
                output_schema: 'classification_result',
            },
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(true);
    });

    it('accepts llm capability with on_low_confidence', () => {
        const cap = {
            type: 'llm',
            name: 'classify_issue',
            config: {
                prompt_template: 'Classify: {{user_message}}',
                on_low_confidence: { threshold: 0.5, fallback: 'flag_for_review' },
            },
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(true);
    });

    it('accepts valid validation capability', () => {
        const cap = {
            type: 'validation',
            name: 'validate_input',
            config: { schema_ref: 'support_input', on_failure: 'abort_flow' },
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(true);
    });

    it('accepts valid rule_engine capability', () => {
        const cap = {
            type: 'rule_engine',
            name: 'triage_rules',
            config: {
                rules: [
                    { condition: 'category == \'billing\'', output: { priority: 'high' } },
                ],
                default: { priority: 'medium' },
            },
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(true);
    });

    it('accepts valid observability capability', () => {
        const cap = {
            type: 'observability',
            name: 'flow_logger',
            config: { captures: ['step_id', 'duration_ms', 'status'] },
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(true);
    });

    it('rejects unknown capability type', () => {
        const cap = {
            type: 'unknown_type',
            name: 'bad_cap',
            config: {},
        };
        const result = FlowCapabilityDefinitionSchema.safeParse(cap);
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// FlowDefinitionSchema
// ============================================================================

describe('FlowDefinitionSchema', () => {
    it('accepts a valid flow with trigger, steps, and on_completion', () => {
        const flow = {
            name: 'support_triage',
            trigger: { type: 'conversational', intent: 'user wants help or support with an issue' },
            steps: [
                { name: 'classify', capability: 'classify_issue', input: { msg: '{{trigger.user_message}}' }, output_key: 'classification' },
                { name: 'route', capability: 'triage_rules', depends_on: ['classify'], input: { cat: '{{state.classification.category}}' }, output_key: 'triage' },
            ],
            on_completion: [
                { name: 'high_priority', condition: 'state.triage.priority == \'high\'' },
                { name: 'default' },
            ],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(true);
    });

    it('accepts step with on_error fallback', () => {
        const flow = {
            name: 'test_flow',
            trigger: { type: 'headless' },
            steps: [{
                name: 'step_a',
                capability: 'some_cap',
                input: { x: '{{trigger.payload}}' },
                on_error: { action: 'fallback', fallback: { default: true } },
            }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(true);
    });

    it('accepts step with condition', () => {
        const flow = {
            name: 'cond_flow',
            trigger: { type: 'headless' },
            steps: [{
                name: 'conditional_step',
                capability: 'some_cap',
                condition: 'state.classification.category == \'fraud\'',
                input: { data: '{{state.input}}' },
            }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(true);
    });

    it('rejects conversational trigger without intent (ADR-0064)', () => {
        const flow = {
            name: 'no_intent_flow',
            trigger: { type: 'conversational' },
            steps: [{ name: 's1', capability: 'cap1', input: { x: '{{trigger.payload}}' } }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
    });

    it('accepts conversational trigger with intent and confidence_threshold', () => {
        const flow = {
            name: 'intent_flow',
            trigger: { type: 'conversational', intent: 'user wants to place an order', confidence_threshold: 0.85 },
            steps: [{ name: 's1', capability: 'cap1', input: { x: '{{trigger.payload}}' } }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(true);
    });

    it('accepts on_completion with context_data', () => {
        const flow = {
            name: 'ctx_flow',
            trigger: { type: 'headless' },
            steps: [{ name: 's1', capability: 'cap1', input: { x: '{{trigger.payload}}' }, output_key: 'res' }],
            on_completion: [{
                name: 'success',
                condition: 'state.res.ok == true',
                context_data: { record_id: '{{state.res.id}}' },
            }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(true);
    });

    it('rejects flow with no steps', () => {
        const flow = {
            name: 'empty_flow',
            trigger: { type: 'headless' },
            steps: [],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// FlowPolicyActionSchema (ADR-0065)
// ============================================================================

describe('FlowPolicyActionSchema', () => {
    it('accepts trigger, resume, inspect', () => {
        expect(FlowPolicyActionSchema.safeParse('trigger').success).toBe(true);
        expect(FlowPolicyActionSchema.safeParse('resume').success).toBe(true);
        expect(FlowPolicyActionSchema.safeParse('inspect').success).toBe(true);
    });

    it('rejects unknown actions', () => {
        expect(FlowPolicyActionSchema.safeParse('read').success).toBe(false);
        expect(FlowPolicyActionSchema.safeParse('delete').success).toBe(false);
    });
});

// spec-035 T007: FlowCompletionSchema requires `name` (ADR-0077 D13, FR-001).
describe('FlowCompletionSchema name requirement (ADR-0077 D13)', () => {
    it('rejects on_completion entry missing name', () => {
        const flow = {
            name: 'no_name_completion',
            trigger: { type: 'headless' },
            steps: [{ name: 's1', capability: 'cap1', input: { x: 'y' } }],
            on_completion: [
                // missing `name` field — must be rejected per ADR-0077 D13
                { condition: 'state.done == true' },
            ],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
    });

    // The reply moved to the i18n sidecar. This object is not strict, so without the named
    // refusal an old contract's `instruction` would be STRIPPED and publish clean with no reply.
    it('refuses an authored `instruction`, naming where the reply lives now', () => {
        const flow = {
            name: 'old_shape',
            trigger: { type: 'headless' },
            steps: [{ name: 's1', capability: 'cap1', input: { x: 'y' } }],
            on_completion: [{ name: 'done', instruction: 'Tell the user it is done.' }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
        const issue = result.error?.issues.find((i) => i.path.join('.') === 'on_completion.0.instruction');
        expect(issue?.message).toMatch(/flows\.<flow>\.on_completion\.<name>\.control_message/);
    });

    // The same move for a step's `on_error` reply, refused by name for the same reason.
    it('refuses an authored on_error `instruction`, naming where the reply lives now', () => {
        const flow = {
            name: 'old_shape',
            trigger: { type: 'headless' },
            steps: [{
                name: 's1', capability: 'cap1', input: { x: 'y' },
                on_error: { action: 'respond_to_user', instruction: 'Tell the user it failed.' },
            }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
        const issue = result.error?.issues.find((i) => i.path.join('.') === 'steps.0.on_error.instruction');
        expect(issue?.message).toMatch(/flows\.<flow>\.on_error\.<step>\.control_message/);
    });
});

// spec-035 T042: compile-time guard — authoring `FlowDefinition` MUST NOT
// carry `policies`. Reading `.policies` from a value typed as `FlowDefinition`
// must fail compilation. This guard prevents future regressions where a
// consumer accidentally reads policies from the authoring shape (FR-007).
describe('FlowDefinition type guard (spec-035 SC-004)', () => {
    it('authoring FlowDefinition rejects .policies access at the type level', () => {
        type _AssertNoInlinePolicies = import('../src/domain/types/flow.js').FlowDefinition extends { policies: unknown } ? never : true;
        const _ok: _AssertNoInlinePolicies = true;
        expect(_ok).toBe(true);
    });
});

describe('FlowDefinitionSchema without inline policies', () => {
    it('rejects flow with legacy policies array', () => {
        const flow = {
            name: 'policy_flow',
            policies: [
                { role: 'customer', action: 'trigger' },
                { role: 'risk_officer', action: 'resume' },
                { role: 'admin', action: 'inspect' },
            ],
            trigger: { type: 'conversational', intent: 'user wants to do something' },
            steps: [{ name: 's1', capability: 'cap1', input: { x: 'y' } }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
    });

    it('accepts flow without policies (open-by-default)', () => {
        const flow = {
            name: 'open_flow',
            trigger: { type: 'headless' },
            steps: [{ name: 's1', capability: 'cap1', input: { x: 'y' } }],
        };
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(true);
    });

    it('rejects flow with initiated_by on trigger (removed in ADR-0065)', () => {
        const flow = {
            name: 'old_flow',
            trigger: { type: 'conversational', intent: 'test', initiated_by: ['customer'] },
            steps: [{ name: 's1', capability: 'cap1', input: { x: 'y' } }],
        };
        // FlowTriggerSchema is now .strict() (spec 20260717-accounts-trigger-model): an unknown
        // key like initiated_by is REJECTED at parse, not silently stripped.
        const result = FlowDefinitionSchema.safeParse(flow);
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// FlowConstraintSchema
// ============================================================================

describe('FlowConstraintSchema', () => {
    it('accepts a valid constraint', () => {
        const constraint = {
            name: 'compliance_audit_trail',
            type: 'compliance',
            rule: 'audit_trail',
            enforcement: 'strict',
            applies_to: ['classify_issue', 'create_ticket'],
            details: { description: 'Only authorized roles' },
        };
        const result = FlowConstraintSchema.safeParse(constraint);
        expect(result.success).toBe(true);
    });

    it('defaults enforcement to strict', () => {
        // `type`/`rule` are a CLOSED pair. This fixture used to read
        // `{ type: 'audit', rule: 'full_trail' }` — a kind that has never existed — and passed,
        // because the vocabulary was an open string. It was asserting the defect.
        const constraint = { name: 'audit_full_trail', type: 'compliance', rule: 'audit_trail' };
        const result = FlowConstraintSchema.safeParse(constraint);
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.enforcement).toBe('strict');
        }
    });

    it('rejects missing name', () => {
        const constraint = { type: 'compliance', rule: 'audit_trail' };
        const result = FlowConstraintSchema.safeParse(constraint);
        expect(result.success).toBe(false);
    });

    it('rejects invalid name pattern', () => {
        const constraint = { name: 'Bad-Name', type: 'compliance', rule: 'audit_trail' };
        const result = FlowConstraintSchema.safeParse(constraint);
        expect(result.success).toBe(false);
    });

    // ── The vocabulary is CLOSED, and validated as a PAIR ────────────────────────────────
    //
    // Each case asserts the MESSAGE, not merely that parsing failed: a constraint refused for an
    // unrelated schema reason would satisfy a bare `success === false`, and these three refusals
    // are the whole point of closing the vocabulary. Before this, every one of them parsed
    // cleanly, was stored, was exported — and did nothing.

    const messagesOf = (r: ReturnType<typeof FlowConstraintSchema.safeParse>): string =>
        r.success ? '' : r.error.issues.map((i) => i.message).join(' | ');

    it('refuses an unknown type, naming the value and the accepted set', () => {
        const result = FlowConstraintSchema.safeParse({ name: 'x', type: 'made_up', rule: 'audit_trail' });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toMatch(/made_up/);
        expect(messagesOf(result)).toMatch(/compliance/);
    });

    it('refuses an unknown rule, naming the value and the accepted set', () => {
        const result = FlowConstraintSchema.safeParse({ name: 'x', type: 'compliance', rule: 'made_up' });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toMatch(/made_up/);
        expect(messagesOf(result)).toMatch(/audit_trail/);
    });

    // A RETIRED kind is refused by name, pointing at what replaced it, not as a typo.
    it.each([
        ['its type', { type: 'sla', rule: 'audit_trail' }],
        ['its rule', { type: 'compliance', rule: 'priority_enforcement' }],
        ['both halves', { type: 'sla', rule: 'priority_enforcement' }],
    ])('refuses the retired `sla` kind named by %s, naming its successor', (_label, pair) => {
        const result = FlowConstraintSchema.safeParse({ name: 'x', ...pair });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toMatch(/constraint type "sla" was retired/);
        expect(messagesOf(result)).toMatch(/`schedules:`/);
        expect(messagesOf(result)).toMatch(/schedule\.fired/);
        expect(messagesOf(result)).not.toMatch(/is not declared/);
    });

    it.each([
        ['its type', { type: 'data_privacy', rule: 'audit_trail' }],
        ['its rule', { type: 'compliance', rule: 'pii_masking' }],
        ['both halves', { type: 'data_privacy', rule: 'pii_masking' }],
    ])('refuses the retired `data_privacy` kind named by %s, pointing at `personal`', (_label, pair) => {
        const result = FlowConstraintSchema.safeParse({ name: 'x', ...pair });
        expect(result.success).toBe(false);
        expect(messagesOf(result)).toMatch(/constraint type "data_privacy" was retired/);
        expect(messagesOf(result)).toMatch(/`personal: true`/);
    });

    it('accepts every declared kind, so the closure is not a blanket refusal', () => {
        for (const kind of CONSTRAINT_KINDS) {
            const result = FlowConstraintSchema.safeParse({ name: 'x', type: kind.type, rule: kind.rule });
            expect(result.success).toBe(true);
        }
        expect(CONSTRAINT_KINDS.length).toBeGreaterThan(0);
    });
});

// ============================================================================
// SystemContractSchema — hybrid parsing
// ============================================================================

describe('SystemContractSchema with flow sections', () => {
    it('parses hybrid contract with all new sections', () => {
        const contract = minimalContract({
            actions: [{ name: 'create_ticket', entity: 'tickets', type: 'create' }],
            schemas: [{ name: 'classification_result', fields: [
                { name: 'category', type: 'enum', options: ['billing', 'technical'], required: true },
                { name: 'confidence', type: 'number', constraints: { minimum: 0, maximum: 1 } },
            ] }],
            capabilities: [
                { type: 'llm', name: 'classify', config: { prompt_template: 'Classify: {{msg}}', output_schema: 'classification_result' } },
            ],
            flows: [{
                name: 'triage_flow',
                trigger: { type: 'conversational', intent: 'user needs help' },
                steps: [
                    { name: 'classify', capability: 'classify', input: { msg: '{{trigger.user_message}}' }, output_key: 'result' },
                    { name: 'create', action: 'create_ticket', depends_on: ['classify'], input: { title: '{{state.result.category}}' } },
                ],
            }],
            constraints: [
                { name: 'compliance_audit_trail', type: 'compliance', rule: 'audit_trail' },
            ],
        });
        const result = SystemContractSchema.safeParse(contract);
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.schemas).toBeDefined();
            expect(result.data.capabilities).toHaveLength(1);
            expect(result.data.flows).toHaveLength(1);
            expect(result.data.constraints).toHaveLength(1);
        }
    });
});

// ============================================================================
// Cross-reference validators
// ============================================================================

describe('validateFlowStepActionRefs', () => {
    const withStep = (step: Record<string, unknown>, actions: unknown[] = [{ name: 'create_ticket', entity: 'tickets', type: 'create' }]): ReturnType<typeof SystemContractSchema.parse> =>
        SystemContractSchema.parse(minimalContract({
            actions,
            flows: [{ name: 'f', trigger: { type: 'headless' }, steps: [{ name: 's', input: {}, ...step }] }],
        }));

    it('passes when the step\'s action exists in actions', () => {
        expect(() => validateFlowStepActionRefs(withStep({ action: 'create_ticket' }))).not.toThrow();
    });

    it('throws, naming the referencing path, when the step\'s action does not exist', () => {
        expect(() => validateFlowStepActionRefs(withStep({ action: 'nonexistent' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/flows\[0\]\.steps\[0\]\.action.*nonexistent/)]) }));
    });

    it('skips a step that runs a capability', () => {
        expect(() => validateFlowStepActionRefs(withStep({ capability: 'classify' }))).not.toThrow();
    });
});

describe('a step names exactly one of `capability:` and `action:`', () => {
    const parse = (step: Record<string, unknown>): ReturnType<typeof FlowStepSchema.safeParse> => FlowStepSchema.safeParse({ name: 's', input: {}, ...step });

    it('accepts either alone', () => {
        expect(parse({ capability: 'classify' }).success).toBe(true);
        expect(parse({ action: 'create_ticket' }).success).toBe(true);
    });

    it('refuses both, and neither', () => {
        expect(parse({ capability: 'classify', action: 'create_ticket' }).success).toBe(false);
        expect(parse({}).success).toBe(false);
    });

    it('judges an `action:` as an action name: a slug, at most 64 characters', () => {
        expect(parse({ action: 'a'.repeat(64) }).success).toBe(true);
        expect(parse({ action: 'a'.repeat(65) }).success).toBe(false);
        expect(parse({ action: 'Classify Ticket' }).success).toBe(false);
    });
});

describe('validateCapabilitySchemaRefs', () => {
    it('passes when schema_ref exists in schemas', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            schemas: [{ name: 'my_schema', fields: [{ name: 'x', type: 'string' }] }],
            capabilities: [
                { type: 'validation', name: 'val', config: { schema_ref: 'my_schema' } },
            ],
        }));
        expect(() => validateCapabilitySchemaRefs(contract)).not.toThrow();
    });

    it('throws when schema_ref does not exist', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            schemas: [{ name: 'other', fields: [{ name: 'x', type: 'string' }] }],
            capabilities: [
                { type: 'validation', name: 'val', config: { schema_ref: 'Missing' } },
            ],
        }));
        expect(() => validateCapabilitySchemaRefs(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Missing/)]) }));
    });

    it('validates llm output_schema ref', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            schemas: [{ name: 'result', fields: [{ name: 'x', type: 'string' }] }],
            capabilities: [
                { type: 'llm', name: 'llm_cap', config: { prompt_template: 'test', output_schema: 'BadRef' } },
            ],
        }));
        expect(() => validateCapabilitySchemaRefs(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/BadRef/)]) }));
    });
});

describe('validateFlowStepCapabilities', () => {
    it('passes when all step capabilities exist', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'classify', config: { prompt_template: 'test' } },
            ],
            flows: [{
                name: 'f',
                trigger: { type: 'headless' },
                steps: [{ name: 'step_a', capability: 'classify', input: { x: 'y' } }],
            }],
        }));
        expect(() => validateFlowStepCapabilities(contract)).not.toThrow();
    });

    it('throws when step references unknown capability', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'classify', config: { prompt_template: 'test' } },
            ],
            flows: [{
                name: 'f',
                trigger: { type: 'headless' },
                steps: [{ name: 'step_a', capability: 'nonexistent', input: { x: 'y' } }],
            }],
        }));
        expect(() => validateFlowStepCapabilities(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/nonexistent/)]) }));
    });
});

// ============================================================================
// DAG validation
// ============================================================================

describe('validateFlowDAGs', () => {
    it('passes for a valid DAG', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'cap_a', config: { prompt_template: 'a' } },
                { type: 'llm', name: 'cap_b', config: { prompt_template: 'b' } },
                { type: 'llm', name: 'cap_c', config: { prompt_template: 'c' } },
            ],
            flows: [{
                name: 'dag_flow',
                trigger: { type: 'headless' },
                steps: [
                    { name: 'step_a', capability: 'cap_a', input: { x: 'y' } },
                    { name: 'step_b', capability: 'cap_b', depends_on: ['step_a'], input: { x: 'y' } },
                    { name: 'step_c', capability: 'cap_c', depends_on: ['step_a'], input: { x: 'y' } },
                ],
            }],
        }));
        expect(() => validateFlowDAGs(contract)).not.toThrow();
    });

    it('detects cyclic dependencies', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'cap_a', config: { prompt_template: 'a' } },
                { type: 'llm', name: 'cap_b', config: { prompt_template: 'b' } },
            ],
            flows: [{
                name: 'cyclic_flow',
                trigger: { type: 'headless' },
                steps: [
                    { name: 'step_a', capability: 'cap_a', depends_on: ['step_b'], input: { x: 'y' } },
                    { name: 'step_b', capability: 'cap_b', depends_on: ['step_a'], input: { x: 'y' } },
                ],
            }],
        }));
        expect(() => validateFlowDAGs(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/cyclic/i)]) }));
    });

    it('detects depends_on referencing non-existent step', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'cap_a', config: { prompt_template: 'a' } },
            ],
            flows: [{
                name: 'bad_ref_flow',
                trigger: { type: 'headless' },
                steps: [
                    { name: 'step_a', capability: 'cap_a', depends_on: ['ghost_step'], input: { x: 'y' } },
                ],
            }],
        }));
        expect(() => validateFlowDAGs(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/ghost_step/)]) }));
    });

    it('passes flow with no depends_on (all roots)', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'cap_a', config: { prompt_template: 'a' } },
                { type: 'llm', name: 'cap_b', config: { prompt_template: 'b' } },
            ],
            flows: [{
                name: 'parallel_flow',
                trigger: { type: 'headless' },
                steps: [
                    { name: 'step_a', capability: 'cap_a', input: { x: 'y' } },
                    { name: 'step_b', capability: 'cap_b', input: { x: 'y' } },
                ],
            }],
        }));
        expect(() => validateFlowDAGs(contract)).not.toThrow();
    });

    it('detects duplicate step IDs', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'cap_a', config: { prompt_template: 'a' } },
            ],
            flows: [{
                name: 'dup_flow',
                trigger: { type: 'headless' },
                steps: [
                    { name: 'step_a', capability: 'cap_a', input: { x: '1' } },
                    { name: 'step_a', capability: 'cap_a', input: { x: '2' } },
                ],
            }],
        }));
        expect(() => validateFlowDAGs(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/duplicate step names.*step_a/i)]) }));
    });
});

// ============================================================================
// validateSchemaDerivations — `from` and the fields it names
// ============================================================================

describe('validateSchemaDerivations', () => {
    it('passes when `from` names an entity and every named field exists on it', () => {
        const contract = SystemContractSchema.parse(minimalContract({ schemas: [{ name: 's', from: 'tickets', take: ['title'] }] }));
        expect(() => validateSchemaDerivations(contract)).not.toThrow();
    });

    it('throws when a named field does not exist on the entity', () => {
        const contract = SystemContractSchema.parse(minimalContract({ schemas: [{ name: 's', from: 'tickets', take: ['missing_field'] }] }));
        expect(() => validateSchemaDerivations(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/missing_field/)]) }));
    });

    it('throws when `from` names no entity', () => {
        const contract = SystemContractSchema.parse(minimalContract({ schemas: [{ name: 's', from: 'ghosts', take: ['title'] }] }));
        expect(() => validateSchemaDerivations(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/ghosts/)]) }));
    });

    it('skips when no schemas section', () => {
        expect(() => validateSchemaDerivations(SystemContractSchema.parse(minimalContract()))).not.toThrow();
    });
});

// ============================================================================
// validateCapabilitySchemaRefs — no schemas section
// ============================================================================

describe('validateCapabilitySchemaRefs — additional cases', () => {
    it('throws when schema ref exists but no schemas section defined', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'validation', name: 'val', config: { schema_ref: 'Dangling' } },
            ],
        }));
        expect(() => validateCapabilitySchemaRefs(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Dangling/)]) }));
    });

});

// ============================================================================
// validateCapabilityNames — duplicate detection
// ============================================================================

describe('validateCapabilityNames', () => {
    it('passes when all capability names are unique', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'cap_a', config: { prompt_template: 'a' } },
                { type: 'llm', name: 'cap_b', config: { prompt_template: 'b' } },
            ],
        }));
        expect(() => validateCapabilityNames(contract)).not.toThrow();
    });

    it('throws on duplicate capability names', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            capabilities: [
                { type: 'llm', name: 'classify', config: { prompt_template: 'a' } },
                { type: 'rule_engine', name: 'classify', config: { rules: [{ condition: 'true', output: {} }] } },
            ],
        }));
        expect(() => validateCapabilityNames(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Duplicate.*classify/i)]) }));
    });

    it('throws when a capability shares its name with an action', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            actions: [{ name: 'create_ticket', entity: 'tickets', type: 'create' }],
            capabilities: [{ type: 'llm', name: 'create_ticket', config: { prompt_template: 'a' } }],
        }));
        expect(() => validateCapabilityNames(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'create_ticket' shares its name with an action/)]) }));
    });

    it('skips when no capabilities', () => {
        const contract = SystemContractSchema.parse(minimalContract());
        expect(() => validateCapabilityNames(contract)).not.toThrow();
    });
});


describe('a capability kind takes only the keys it declares', () => {
    it('refuses `entity` on a kind that does not declare it, rather than stripping it', () => {
        const parsed = FlowCapabilityDefinitionSchema.safeParse({ name: 'cap_a', type: 'llm', config: { prompt_template: 'x' }, entity: 'tickets' });
        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues.map((i) => i.message).join('; ')).toMatch(/Unrecognized key: "entity"/);
    });
});
