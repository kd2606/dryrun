import { z, type ZodType } from "zod";
import {
  ApiErrorSchema,
  AttemptCreateSchema,
  AttemptListResponseSchema,
  AttemptResponseSchema,
  AttemptSubmitResponseSchema,
  AttemptSubmitSchema,
  ExplainRequestSchema,
  ExplainResponseSchema,
  HealthResponseSchema,
  HintRequestSchema,
  HintResponseSchema,
  ProofCardResponseSchema,
  ProofCreateRequestSchema,
  ProofListResponseSchema,
  ProofRecordSchema,
  ProofVisibilityUpdateSchema,
  PublicProofCardSchema,
  SlugSchema,
  SpotAttemptSubmitSchema,
  SpotEvaluationResponseSchema,
  TaskListResponseSchema,
  TaskPublicSchema,
  type AttemptCreate,
  type AttemptListResponse,
  type AttemptResponse,
  type AttemptSubmit,
  type AttemptSubmitResponse,
  type ExplainRequest,
  type ExplainResponse,
  type HealthResponse,
  type HintRequest,
  type HintResponse,
  type ProofCardResponse,
  type ProofCreateRequest,
  type ProofListResponse,
  type ProofRecord,
  type ProofVisibilityUpdate,
  type PublicProofCard,
  type SpotAttemptSubmit,
  type SpotEvaluationResponse,
  type Stack,
  type TaskListResponse,
  type TaskMode,
  type TaskPublic,
} from "./schemas.js";

const UuidSchema = z.string().uuid();

export type ApiErrorCategory = "timeout" | "cancelled" | "network" | "http" | "contract";

export class DryRunApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
    readonly category: ApiErrorCategory = "http",
    readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "DryRunApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface DryRunApiClientOptions {
  baseUrl: string;
  getAccessToken?: () => Promise<string | null> | string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ListTasksParams {
  mode?: TaskMode;
  stack?: Stack;
}

function normalizeBaseUrl(raw: string): string {
  if (!raw || raw.trim().length === 0) {
    throw new Error("DryRunApiClient requires a non-empty baseUrl.");
  }
  const parsed = new URL(raw);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("DryRunApiClient baseUrl must use http: or https: protocol.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function retryAfter(response: Response): number | undefined {
  const raw = response.headers.get("Retry-After")?.trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  if (!raw.endsWith("GMT")) return undefined;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : undefined;
}

function decodeResponse<T>(response: Response, body: string, schema: ZodType<T>): T {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    if (response.ok) {
      throw new DryRunApiError(
        response.status, "INVALID_JSON", "The server returned an unreadable response.",
        undefined, "contract"
      );
    }
  }

  if (!response.ok) {
    const error = ApiErrorSchema.safeParse(json).data?.error;
    const wait = response.status === 429 ? retryAfter(response) : undefined;
    const message = wait !== undefined
      ? `Too many requests. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`
      : error?.message ?? `Request failed with HTTP ${response.status}.`;
    throw new DryRunApiError(
      response.status, error?.code ?? "HTTP_ERROR", message, error?.details, "http", wait
    );
  }

  const validated = schema.safeParse(json);
  if (!validated.success) {
    throw new DryRunApiError(
      response.status, "INVALID_RESPONSE", "Server response failed contract validation.",
      validated.error.issues, "contract"
    );
  }
  return validated.data;
}

export class DryRunApiClient {
  private readonly baseUrl: string;
  private readonly getAccessToken?: () => Promise<string | null> | string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: DryRunApiClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.getAccessToken = options.getAccessToken;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 15_000;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new Error("DryRunApiClient timeoutMs must be a positive number.");
    }
  }

  private async request<T>(
    path: string,
    init: RequestInit,
    responseSchema: ZodType<T>,
    options: { requireAuth?: boolean; signal?: AbortSignal } = {}
  ): Promise<T> {
    const controller = new AbortController();
    const caller = options.signal;
    const cancelled = new DryRunApiError(0, "CANCELLED", "Request cancelled.", undefined, "cancelled");
    const timeout = new DryRunApiError(
      0, "TIMEOUT", "The request timed out. Please try again.", undefined, "timeout"
    );
    if (caller?.aborted) throw cancelled;

    // Race the entire operation as some fetch implementations ignore abort during body reads.
    let interrupt!: (error: DryRunApiError) => void;
    const interrupted = new Promise<never>((_, reject) => {
      interrupt = (error) => {
        reject(error);
        controller.abort();
      };
    });
    const cancel = () => interrupt(cancelled);
    const deadline = Date.now() + this.timeoutMs;
    const timer = setTimeout(() => interrupt(timeout), this.timeoutMs);
    caller?.addEventListener("abort", cancel, { once: true });

    const execute = async (): Promise<T> => {
      const headers = new Headers(init.headers);
      headers.set("Accept", "application/json");
      if (init.body !== undefined) headers.set("Content-Type", "application/json");

      const token = (await this.getAccessToken?.())?.trim();
      if (controller.signal.aborted) throw cancelled;
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      } else if (options.requireAuth) {
        throw new DryRunApiError(401, "MISSING_TOKEN", "Authentication token is required.");
      }

      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init, headers, signal: controller.signal,
      });
      const body = await response.text();
      if (controller.signal.aborted) throw cancelled;
      const result = decodeResponse(response, body, responseSchema);
      // Synchronous JSON parsing and schema checks can delay the timer callback.
      if (Date.now() >= deadline) throw timeout;
      return result;
    };

    try {
      return await Promise.race([execute(), interrupted]);
    } catch (error) {
      if (error instanceof DryRunApiError) throw error;
      if (error instanceof Error && error.name === "AbortError") throw cancelled;
      if (error instanceof Error && error.name === "TimeoutError") throw timeout;
      throw new DryRunApiError(
        0, "NETWORK_ERROR", "Unable to connect. Check your connection and try again.",
        undefined, "network"
      );
    } finally {
      clearTimeout(timer);
      caller?.removeEventListener("abort", cancel);
    }
  }

  async getHealth(signal?: AbortSignal): Promise<HealthResponse> {
    return this.request("/health", { method: "GET" }, HealthResponseSchema, { signal });
  }

  async listTasks(params: ListTasksParams = {}, signal?: AbortSignal): Promise<TaskListResponse> {
    const query = new URLSearchParams();
    if (params.mode !== undefined) {
      query.set("mode", params.mode);
    }
    if (params.stack !== undefined) {
      query.set("stack", params.stack);
    }
    const qs = query.toString();
    const path = qs.length > 0 ? `/v1/tasks?${qs}` : "/v1/tasks";
    return this.request(path, { method: "GET" }, TaskListResponseSchema, { signal });
  }

  async getTask(slug: string, signal?: AbortSignal): Promise<TaskPublic> {
    const validSlug = SlugSchema.parse(slug);
    return this.request(
      `/v1/tasks/${encodeURIComponent(validSlug)}`,
      { method: "GET" },
      TaskPublicSchema,
      { signal }
    );
  }

  async listAttempts(signal?: AbortSignal, includeHints = false): Promise<AttemptListResponse> {
    const path = includeHints ? "/v1/attempts?include_hints=true" : "/v1/attempts";
    return this.request(path, { method: "GET" }, AttemptListResponseSchema, {
      requireAuth: true,
      signal,
    });
  }

  async getAttempt(attemptId: string, signal?: AbortSignal): Promise<AttemptResponse> {
    const validId = UuidSchema.parse(attemptId);
    return this.request(
      `/v1/attempts/${encodeURIComponent(validId)}`,
      { method: "GET" },
      AttemptResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async createAttempt(input: AttemptCreate, signal?: AbortSignal): Promise<AttemptResponse> {
    const payload = AttemptCreateSchema.parse(input);
    return this.request(
      "/v1/attempts",
      { method: "POST", body: JSON.stringify(payload) },
      AttemptResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async submitAttempt(
    attemptId: string,
    input: AttemptSubmit,
    signal?: AbortSignal
  ): Promise<AttemptSubmitResponse> {
    const validId = UuidSchema.parse(attemptId);
    const payload = AttemptSubmitSchema.parse(input);
    return this.request(
      `/v1/attempts/${encodeURIComponent(validId)}/submit`,
      { method: "POST", body: JSON.stringify(payload) },
      AttemptSubmitResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async explainAttempt(
    attemptId: string,
    input: ExplainRequest,
    signal?: AbortSignal
  ): Promise<ExplainResponse> {
    const validId = UuidSchema.parse(attemptId);
    const payload = ExplainRequestSchema.parse(input);
    return this.request(
      `/v1/attempts/${encodeURIComponent(validId)}/explain`,
      { method: "POST", body: JSON.stringify(payload) },
      ExplainResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async submitSpotAttempt(
    attemptId: string,
    input: SpotAttemptSubmit,
    signal?: AbortSignal
  ): Promise<SpotEvaluationResponse> {
    const validId = UuidSchema.parse(attemptId);
    const payload = SpotAttemptSubmitSchema.parse(input);
    return this.request(
      `/v1/attempts/${encodeURIComponent(validId)}/spot`,
      { method: "POST", body: JSON.stringify(payload) },
      SpotEvaluationResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async requestHint(
    attemptId: string,
    input: HintRequest,
    signal?: AbortSignal
  ): Promise<HintResponse> {
    const validId = UuidSchema.parse(attemptId);
    const payload = HintRequestSchema.parse(input);
    return this.request(
      `/v1/attempts/${encodeURIComponent(validId)}/hints`,
      { method: "POST", body: JSON.stringify(payload) },
      HintResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async createProof(input: ProofCreateRequest, signal?: AbortSignal): Promise<ProofCardResponse> {
    const payload = ProofCreateRequestSchema.parse(input);
    return this.request(
      "/v1/proofs",
      { method: "POST", body: JSON.stringify(payload) },
      ProofCardResponseSchema,
      { requireAuth: true, signal }
    );
  }

  async listProofs(signal?: AbortSignal): Promise<ProofListResponse> {
    return this.request("/v1/proofs", { method: "GET" }, ProofListResponseSchema, {
      requireAuth: true,
      signal,
    });
  }

  async setProofVisibility(
    proofId: string,
    input: ProofVisibilityUpdate,
    signal?: AbortSignal
  ): Promise<ProofRecord> {
    const validId = UuidSchema.parse(proofId);
    const payload = ProofVisibilityUpdateSchema.parse(input);
    return this.request(
      `/v1/proofs/${encodeURIComponent(validId)}/visibility`,
      { method: "PATCH", body: JSON.stringify(payload) },
      ProofRecordSchema,
      { requireAuth: true, signal }
    );
  }

  async getPublicProof(shareSlug: string, signal?: AbortSignal): Promise<PublicProofCard> {
    const validSlug = SlugSchema.parse(shareSlug);
    return this.request(
      `/v1/proofs/public/${encodeURIComponent(validSlug)}`,
      { method: "GET" },
      PublicProofCardSchema,
      { signal }
    );
  }
}
