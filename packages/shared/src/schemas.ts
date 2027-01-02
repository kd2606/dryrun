import { z } from "zod";

export const CONTRACT_VERSION = "1.1.0" as const;

export const MAX_CODE_SUBMITTED_LENGTH = 20_000;
export const MAX_EXPLANATION_LENGTH = 2_000;
export const MAX_OPTION_ID_LENGTH = 80;
export const MAX_LINE_NUMBER = 10_000;
export const PROOF_VERIFICATION_NOTE =
  "Automated tests ran. The variant explanation received a deterministic fallback review. External assistance was not monitored." as const;

export const StackSchema = z.enum(["node-sql", "java-sql"]);
export type Stack = z.infer<typeof StackSchema>;

export const TaskModeSchema = z.enum(["workbench", "spot-the-bug"]);
export type TaskMode = z.infer<typeof TaskModeSchema>;

export const DifficultySchema = z.enum(["easy", "medium", "hard"]);
export type Difficulty = z.infer<typeof DifficultySchema>;

export const AttemptStatusSchema = z.enum(["in_progress", "passed", "failed"]);
export type AttemptStatus = z.infer<typeof AttemptStatusSchema>;

export const HintLevelSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type HintLevel = z.infer<typeof HintLevelSchema>;

export const HintSourceSchema = z.enum(["ai_adapted", "curated_static"]);
export type HintSource = z.infer<typeof HintSourceSchema>;

export const ExplanationVerdictSchema = z.enum(["solid", "needs_clarity"]);
export type ExplanationVerdict = z.infer<typeof ExplanationVerdictSchema>;

export const EvaluationMethodSchema = z.enum(["automated_ai", "deterministic_fallback"]);
export type EvaluationMethod = z.infer<typeof EvaluationMethodSchema>;

export const SlugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Must be a lowercase kebab-case slug");

export const SpotOptionSchema = z
  .object({
    id: z.string().min(1).max(MAX_OPTION_ID_LENGTH),
    label: z.string().min(1).max(500),
  })
  .strict();
export type SpotOption = z.infer<typeof SpotOptionSchema>;

/**
 * Public task DTO returned by FastAPI.
 * Uses .strict() so hidden fields (test_code, spot_bug_line,
 * spot_correct_option_id, hints_json) are rejected if ever leaked.
 */
export const TaskPublicSchema = z
  .object({
    id: z.string().uuid(),
    slug: SlugSchema,
    title: z.string().min(1).max(200),
    stack: StackSchema,
    mode: TaskModeSchema,
    concept_tag: z.string().min(1).max(80),
    difficulty: DifficultySchema,
    scenario_md: z.string().min(1),
    starter_code: z.string().min(1),
    spot_options_json: z.array(SpotOptionSchema).min(2).nullable(),
    variant_of_task_id: z.string().uuid().nullable(),
    is_active: z.boolean(),
    created_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type TaskPublic = z.infer<typeof TaskPublicSchema>;

export const TaskListResponseSchema = z
  .object({
    tasks: z.array(TaskPublicSchema),
  })
  .strict();
export type TaskListResponse = z.infer<typeof TaskListResponseSchema>;

export const TestCaseResultSchema = z
  .object({
    name: z.string().min(1).max(300),
    passed: z.boolean(),
    message: z.string().max(2_000).nullable(),
  })
  .strict();
export type TestCaseResult = z.infer<typeof TestCaseResultSchema>;

export const TestRunResultSchema = z
  .object({
    tests_passed: z.boolean(),
    passed_count: z.number().int().min(0),
    failed_count: z.number().int().min(0),
    timed_out: z.boolean(),
    duration_ms: z.number().int().min(0),
    test_cases: z.array(TestCaseResultSchema),
    stderr_excerpt: z.string().max(16_384).nullable(),
  })
  .strict();
export type TestRunResult = z.infer<typeof TestRunResultSchema>;

export const ExplanationFeedbackSchema = z
  .object({
    verdict: ExplanationVerdictSchema,
    root_cause_identified: z.boolean(),
    fix_mechanism_clear: z.boolean(),
    feedback: z.string().min(1).max(1_500),
    follow_up_question: z.string().max(400).nullable(),
    evaluation_method: EvaluationMethodSchema,
  })
  .strict();
export type ExplanationFeedback = z.infer<typeof ExplanationFeedbackSchema>;

export const AttemptCreateSchema = z
  .object({
    task_id: z.string().uuid(),
  })
  .strict();
export type AttemptCreate = z.infer<typeof AttemptCreateSchema>;

export const AttemptSubmitSchema = z
  .object({
    code_submitted: z.string().min(1).max(MAX_CODE_SUBMITTED_LENGTH),
    explanation_text: z.string().max(MAX_EXPLANATION_LENGTH).optional(),
  })
  .strict();
export type AttemptSubmit = z.infer<typeof AttemptSubmitSchema>;

export const ExplainRequestSchema = z
  .object({
    explanation_text: z.string().min(1).max(MAX_EXPLANATION_LENGTH),
  })
  .strict();
export type ExplainRequest = z.infer<typeof ExplainRequestSchema>;

export const SpotAttemptSubmitSchema = z
  .object({
    selected_line: z.number().int().min(1).max(MAX_LINE_NUMBER),
    selected_option_id: z.string().min(1).max(MAX_OPTION_ID_LENGTH),
    explanation_text: z.string().max(MAX_EXPLANATION_LENGTH).optional(),
  })
  .strict();
export type SpotAttemptSubmit = z.infer<typeof SpotAttemptSubmitSchema>;

export const HintResponseSchema = z
  .object({
    attempt_id: z.string().uuid(),
    hint_level: HintLevelSchema,
    hint_text: z.string().min(1),
    hint_source: HintSourceSchema,
    hints_used_count: z.number().int().min(1).max(3),
    requested_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type HintResponse = z.infer<typeof HintResponseSchema>;

export const AttemptResponseSchema = z
  .object({
    id: z.string().uuid(),
    user_id: z.string().uuid(),
    task_id: z.string().uuid(),
    status: AttemptStatusSchema,
    code_submitted: z.string().max(MAX_CODE_SUBMITTED_LENGTH).nullable(),
    selected_line: z.number().int().min(1).max(MAX_LINE_NUMBER).nullable(),
    selected_option_id: z.string().min(1).max(MAX_OPTION_ID_LENGTH).nullable(),
    test_output_json: z.record(z.string(), z.unknown()).nullable(),
    tests_passed: z.boolean(),
    hints_used_count: z.number().int().min(0).max(3),
    unlocked_hints: z.array(HintResponseSchema).max(3).optional(),
    explanation_text: z.string().max(MAX_EXPLANATION_LENGTH).nullable(),
    explanation_feedback_json: z.record(z.string(), z.unknown()).nullable(),
    started_at: z.string().datetime({ offset: true }),
    completed_at: z.string().datetime({ offset: true }).nullable(),
    created_at: z.string().datetime({ offset: true }),
    updated_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type AttemptResponse = z.infer<typeof AttemptResponseSchema>;

export const AttemptListResponseSchema = z
  .object({
    attempts: z.array(AttemptResponseSchema),
  })
  .strict();
export type AttemptListResponse = z.infer<typeof AttemptListResponseSchema>;

export const AttemptSubmitResponseSchema = z
  .object({
    attempt: AttemptResponseSchema,
    test_result: TestRunResultSchema,
    code_diff: z.string(),
  })
  .strict();
export type AttemptSubmitResponse = z.infer<typeof AttemptSubmitResponseSchema>;

export const ExplainResponseSchema = z
  .object({
    attempt: AttemptResponseSchema,
    explanation_feedback: ExplanationFeedbackSchema,
  })
  .strict();
export type ExplainResponse = z.infer<typeof ExplainResponseSchema>;

export const SpotEvaluationResponseSchema = z
  .object({
    attempt: AttemptResponseSchema,
    correct: z.boolean(),
    line_correct: z.boolean(),
    option_correct: z.boolean(),
    feedback: z.string().min(1),
  })
  .strict();
export type SpotEvaluationResponse = z.infer<typeof SpotEvaluationResponseSchema>;

export const HintRequestSchema = z
  .object({
    hint_level: HintLevelSchema,
    current_code: z.string().max(MAX_CODE_SUBMITTED_LENGTH).optional(),
  })
  .strict();
export type HintRequest = z.infer<typeof HintRequestSchema>;

export const ProofRecordSchema = z
  .object({
    id: z.string().uuid(),
    user_id: z.string().uuid(),
    concept_tag: z.string().min(1).max(80),
    baseline_attempt_id: z.string().uuid(),
    variant_attempt_id: z.string().uuid(),
    share_slug: SlugSchema,
    is_public: z.boolean(),
    created_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type ProofRecord = z.infer<typeof ProofRecordSchema>;

export const ProofCreateRequestSchema = z
  .object({
    baseline_attempt_id: z.string().uuid(),
    variant_attempt_id: z.string().uuid(),
  })
  .strict();
export type ProofCreateRequest = z.infer<typeof ProofCreateRequestSchema>;

export const ProofVisibilityUpdateSchema = z
  .object({
    is_public: z.boolean(),
  })
  .strict();
export type ProofVisibilityUpdate = z.infer<typeof ProofVisibilityUpdateSchema>;

export const ProofListResponseSchema = z
  .object({
    proofs: z.array(ProofRecordSchema),
  })
  .strict();
export type ProofListResponse = z.infer<typeof ProofListResponseSchema>;

export const ProofAttemptSummarySchema = z
  .object({
    task_slug: SlugSchema,
    task_title: z.string().min(1).max(200),
    tests_passed: z.boolean(),
    hints_used_count: z.number().int().min(0).max(3),
    completed_at: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type ProofAttemptSummary = z.infer<typeof ProofAttemptSummarySchema>;

export const ProofVariantSummarySchema = ProofAttemptSummarySchema.extend({
  code_diff: z.string(),
  test_summary: TestRunResultSchema.nullable(),
  explanation_text: z.string().nullable(),
  explanation_feedback: ExplanationFeedbackSchema.nullable(),
}).strict();
export type ProofVariantSummary = z.infer<typeof ProofVariantSummarySchema>;

export const ProofCardResponseSchema = z
  .object({
    proof: ProofRecordSchema,
    baseline: ProofAttemptSummarySchema,
    variant: ProofVariantSummarySchema,
    verification_note: z.string().min(1),
  })
  .strict();
export type ProofCardResponse = z.infer<typeof ProofCardResponseSchema>;

export const PublicProofCardSchema = z
  .object({
    share_slug: SlugSchema,
    concept_tag: z.string().min(1).max(80),
    created_at: z.string().datetime({ offset: true }),
    baseline: ProofAttemptSummarySchema,
    variant: ProofVariantSummarySchema,
    verification_note: z.string().min(1),
  })
  .strict();
export type PublicProofCard = z.infer<typeof PublicProofCardSchema>;

export const HealthResponseSchema = z
  .object({
    status: z.literal("ok"),
    env: z.string().min(1),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ApiErrorSchema = z
  .object({
    error: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        details: z.unknown().optional(),
      })
      .strict(),
  })
  .strict();
export type ApiErrorEnvelope = z.infer<typeof ApiErrorSchema>;
