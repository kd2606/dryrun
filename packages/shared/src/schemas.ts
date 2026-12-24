import { z } from "zod";

export const CONTRACT_VERSION = "1.0.0" as const;

export const MAX_CODE_SUBMITTED_LENGTH = 20_000;
export const MAX_EXPLANATION_LENGTH = 2_000;
export const MAX_OPTION_ID_LENGTH = 80;
export const MAX_LINE_NUMBER = 10_000;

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

export const SpotAttemptSubmitSchema = z
  .object({
    selected_line: z.number().int().min(1).max(MAX_LINE_NUMBER),
    selected_option_id: z.string().min(1).max(MAX_OPTION_ID_LENGTH),
    explanation_text: z.string().max(MAX_EXPLANATION_LENGTH).optional(),
  })
  .strict();
export type SpotAttemptSubmit = z.infer<typeof SpotAttemptSubmitSchema>;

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
    explanation_text: z.string().max(MAX_EXPLANATION_LENGTH).nullable(),
    explanation_feedback_json: z.record(z.string(), z.unknown()).nullable(),
    started_at: z.string().datetime({ offset: true }),
    completed_at: z.string().datetime({ offset: true }).nullable(),
    created_at: z.string().datetime({ offset: true }),
    updated_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type AttemptResponse = z.infer<typeof AttemptResponseSchema>;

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
  })
  .strict();
export type HintRequest = z.infer<typeof HintRequestSchema>;

export const HintResponseSchema = z
  .object({
    attempt_id: z.string().uuid(),
    hint_level: HintLevelSchema,
    hint_text: z.string().min(1),
    hints_used_count: z.number().int().min(1).max(3),
    requested_at: z.string().datetime({ offset: true }),
  })
  .strict();
export type HintResponse = z.infer<typeof HintResponseSchema>;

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
