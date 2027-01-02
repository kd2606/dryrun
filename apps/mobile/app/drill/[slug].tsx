import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  DryRunApiError,
  type AttemptResponse,
  type HintLevel,
  type HintResponse,
  type SpotEvaluationResponse,
  type TaskPublic,
} from "@dryrun/shared";
import { useAuth } from "@/components/AuthProvider";
import { DifficultyBadge, StatusBadge } from "@/components/Badge";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ScenarioText } from "@/components/ScenarioText";
import { useDraft } from "@/lib/useDraft";
import { createMobileApiClient } from "@/lib/api";
import { getOptionalApiUrl } from "@/lib/env";
import { COLORS, MONO_FONT } from "@/theme";

function readSelection(value: string, task: TaskPublic | null) {
  if (!task || !value) return null;
  try {
    const { line, option } = JSON.parse(value);
    return {
      line: Number.isInteger(line) && line > 0 && line <= task.starter_code.split("\n").length
        ? Number(line) : null,
      option: task.spot_options_json?.find((item) => item.id === option)?.id ?? "",
    };
  } catch {
    return null;
  }
}

export default function DrillArenaScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { initializing, user } = useAuth();
  if (initializing) return <ActivityIndicator style={{ flex: 1 }} color={COLORS.emerald} />;
  return <DrillArenaContent key={`${user?.id ?? "guest"}.${slug}`} />;
}

function DrillArenaContent() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const { user } = useAuth();

  const [task, setTask] = useState<TaskPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const draft = useDraft(
    task ? `drill.${user?.id ?? "guest"}.${task.id}` : null,
    "",
    task && user ? `drill.guest.${task.id}` : undefined
  );
  const [attempt, setAttempt] = useState<AttemptResponse | null>(null);
  const [evaluationResult, setResult] = useState<SpotEvaluationResponse | null>(null);
  const saved = readSelection(draft.value, task);
  const selectedLine = saved?.line ?? evaluationResult?.attempt.selected_line ?? null;
  const selectedOptionId = saved?.option ?? evaluationResult?.attempt.selected_option_id ?? "";
  // Only display a grade for the task and answer currently visible.
  const result = evaluationResult && evaluationResult.attempt.task_id === task?.id &&
    evaluationResult.attempt.selected_line === selectedLine &&
    evaluationResult.attempt.selected_option_id === selectedOptionId ? evaluationResult : null;

  const [hintsOpen, setHintsOpen] = useState(false);
  const [hints, setHints] = useState<HintResponse[]>([]);
  const [hintsUsedCount, setHintsUsedCount] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);

  const lockRef = useRef(false);
  const actionAbortRef = useRef<AbortController | null>(null);

  const loadTask = useCallback(
    async (signal: AbortSignal) => {
      if (!slug) {
        setError({ message: "Drill slug is missing." });
        setLoading(false);
        return;
      }
      if (!getOptionalApiUrl()) {
        setError({ message: "EXPO_PUBLIC_API_URL is not configured." });
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const api = createMobileApiClient();
        const fetched = await api.getTask(slug, signal);
        if (signal.aborted) return;
        setTask(fetched);
      } catch (err) {
        if (signal.aborted) return;
        setError({
          message: err instanceof Error ? err.message : "Failed to load drill.",
          code: err instanceof DryRunApiError ? err.code : undefined,
        });
      } finally {
        if (!signal.aborted) {
          setLoading(false);
        }
      }
    },
    [slug]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadTask(controller.signal);
    return () => {
      controller.abort();
      actionAbortRef.current?.abort();
    };
  }, [loadTask]);

  const ensureAttempt = async (signal: AbortSignal): Promise<AttemptResponse> => {
    if (attempt) return attempt;
    if (!task) {
      throw new Error("Drill is not loaded yet.");
    }
    const api = createMobileApiClient();
    const created = await api.createAttempt({ task_id: task.id }, signal);
    if (signal.aborted) throw new Error("Drill closed.");
    setAttempt(created);
    setHintsUsedCount(created.hints_used_count);
    return created;
  };

  const handleRequestHint = async () => {
    if (!user) {
      router.push({ pathname: "/login", params: { returnTo: `/drill/${slug}` } });
      return;
    }
    if (!task || lockRef.current || hintsUsedCount >= 3) return;
    const nextLevel = (hintsUsedCount + 1) as HintLevel;

    lockRef.current = true;
    actionAbortRef.current?.abort();
    const controller = new AbortController();
    actionAbortRef.current = controller;

    setRequestingHint(true);
    setError(null);
    setHintsOpen(true);

    try {
      const currentAttempt = await ensureAttempt(controller.signal);
      const api = createMobileApiClient();
      const response = await api.requestHint(
        currentAttempt.id,
        { hint_level: nextLevel },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setHintsUsedCount(response.hints_used_count);
      setHints((prev) => {
        const filtered = prev.filter((item) => item.hint_level !== response.hint_level);
        return [...filtered, response].sort((a, b) => a.hint_level - b.hint_level);
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        router.push({ pathname: "/login", params: { returnTo: `/drill/${slug}` } });
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to load hint.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      lockRef.current = false;
      setRequestingHint(false);
    }
  };

  const handleSubmit = async () => {
    if (!user) {
      router.push({ pathname: "/login", params: { returnTo: `/drill/${slug}` } });
      return;
    }
    if (!task || lockRef.current) return;
    if (selectedLine === null || !selectedOptionId) {
      setError({ message: "Select both the buggy line and a root-cause option." });
      return;
    }

    lockRef.current = true;
    actionAbortRef.current?.abort();
    const controller = new AbortController();
    actionAbortRef.current = controller;

    setSubmitting(true);
    // A retry of a completed drill starts a fresh local draft.
    if (evaluationResult?.attempt.tests_passed) {
      draft.save(JSON.stringify({ line: selectedLine, option: selectedOptionId }));
    }
    setResult(null);
    setError(null);

    try {
      const currentAttempt = await ensureAttempt(controller.signal);
      const api = createMobileApiClient();
      const evaluation = await api.submitSpotAttempt(
        currentAttempt.id,
        {
          selected_line: selectedLine,
          selected_option_id: selectedOptionId,
        },
        controller.signal
      );
      if (controller.signal.aborted || actionAbortRef.current !== controller) return;
      setAttempt(evaluation.attempt);
      setResult(evaluation);
      if (evaluation.attempt.tests_passed) draft.save(null);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        router.push({ pathname: "/login", params: { returnTo: `/drill/${slug}` } });
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to submit diagnosis.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading || (task && !draft.ready)) {
    return (
      <SafeAreaView style={styles.safe} edges={["bottom", "left", "right"]}>
        <View style={styles.center}>
          <ActivityIndicator color={COLORS.emerald} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (!task) {
    return (
      <SafeAreaView style={styles.safe} edges={["bottom", "left", "right"]}>
        <View style={styles.errorContainer}>
          <ErrorBanner
            title="Unable to load drill"
            message={error?.message ?? "Drill not found."}
            code={error?.code}
            onRetry={() => {
              const controller = new AbortController();
              void loadTask(controller.signal);
            }}
          />
        </View>
      </SafeAreaView>
    );
  }

  const lines = task.starter_code.split("\n");
  const options = task.spot_options_json ?? [];

  return (
    <SafeAreaView style={styles.safe} edges={["bottom", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.content}>
        {draft.failed ? <ErrorBanner message="Unable to save your selection locally." /> : null}
        <View style={styles.card}>
          <View style={styles.badges}>
            <DifficultyBadge difficulty={task.difficulty} />
            <StatusBadge label={task.concept_tag} tone="zinc" />
          </View>
          <Text style={styles.title}>{task.title}</Text>
          <ScenarioText content={task.scenario_md} />
        </View>

        {error ? (
          <ErrorBanner message={error.message} code={error.code} />
        ) : null}

        {/* Tap-a-line code block */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>1. Tap the buggy line</Text>
            <Text style={styles.selectionMeta}>
              {selectedLine !== null ? `Line ${selectedLine}` : "None selected"}
            </Text>
          </View>
          <View style={styles.codeBox}>
            <ScrollView horizontal showsHorizontalScrollIndicator>
              <View style={styles.codeInner}>
                {lines.map((lineText, index) => {
                  const lineNum = index + 1;
                  const isSelected = selectedLine === lineNum;
                  let lineBg: string = "transparent";
                  let borderLeftColor: string = "transparent";
                  let textColor: string = COLORS.textPrimary;

                  if (result && isSelected) {
                    if (result.line_correct) {
                      lineBg = COLORS.emeraldSoft;
                      borderLeftColor = COLORS.emerald;
                      textColor = COLORS.emeraldText;
                    } else {
                      lineBg = COLORS.roseSoft;
                      borderLeftColor = COLORS.rose;
                      textColor = COLORS.roseText;
                    }
                  } else if (isSelected) {
                    lineBg = COLORS.amberSoft;
                    borderLeftColor = COLORS.amber;
                    textColor = COLORS.amberText;
                  }

                  return (
                    <Pressable
                      key={lineNum}
                      disabled={submitting}
                      onPress={() => {
                        if (lockRef.current && !requestingHint) return;
                        draft.save(JSON.stringify({ line: lineNum, option: selectedOptionId }));
                        setResult(null);
                      }}
                      style={[
                        styles.codeRow,
                        { backgroundColor: lineBg, borderLeftColor },
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected, disabled: submitting }}
                      accessibilityLabel={`Line ${lineNum}: ${lineText}`}
                    >
                      <Text style={styles.lineNum}>{lineNum}</Text>
                      <Text style={[styles.codeText, { color: textColor }]}>
                        {lineText.length > 0 ? lineText : " "}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>

        {/* Root cause options */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>2. Choose the root cause</Text>
          {options.map((opt) => {
            const isSelected = selectedOptionId === opt.id;
            let borderColor: string = COLORS.line;
            let backgroundColor: string = COLORS.surface;
            if (result && isSelected) {
              borderColor = result.option_correct
                ? COLORS.emeraldBorder
                : COLORS.roseBorder;
              backgroundColor = result.option_correct
                ? COLORS.emeraldSoft
                : COLORS.roseSoft;
            } else if (isSelected) {
              borderColor = COLORS.amberBorder;
              backgroundColor = COLORS.amberSoft;
            }

            return (
              <Pressable
                key={opt.id}
                disabled={submitting}
                onPress={() => {
                  if (lockRef.current && !requestingHint) return;
                  draft.save(JSON.stringify({ line: selectedLine, option: opt.id }));
                  setResult(null);
                }}
                style={[styles.optionCard, { borderColor, backgroundColor }]}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSelected, disabled: submitting }}
              >
                <View
                  style={[
                    styles.radioDot,
                    isSelected && {
                      borderColor: result
                        ? result.option_correct
                          ? COLORS.emerald
                          : COLORS.rose
                        : COLORS.amber,
                      backgroundColor: result
                        ? result.option_correct
                          ? COLORS.emerald
                          : COLORS.rose
                        : COLORS.amber,
                    },
                  ]}
                />
                <Text style={styles.optionLabel}>{opt.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Sequential Hints Accordion */}
        <View style={styles.card}>
          <Pressable
            onPress={() => setHintsOpen((prev) => !prev)}
            style={styles.accordionHeader}
            accessibilityRole="button"
            accessibilityState={{ expanded: hintsOpen }}
          >
            <Text style={styles.sectionTitle}>
              Hints ({hintsUsedCount} / 3 used)
            </Text>
            <Ionicons
              name={hintsOpen ? "chevron-up" : "chevron-down"}
              size={18}
              color={COLORS.textSecondary}
            />
          </Pressable>

          {hintsOpen ? (
            <View style={styles.accordionBody}>
              {hints.map((hint) => (
                <View key={hint.hint_level} style={styles.hintBox}>
                  <Text style={styles.hintMeta}>
                    Hint {hint.hint_level} / 3 ·{" "}
                    {hint.hint_source === "ai_adapted"
                      ? "Adapted to your draft"
                      : "Curated hint"}
                  </Text>
                  <Text style={styles.hintText}>{hint.hint_text}</Text>
                </View>
              ))}

              <Pressable
                onPress={handleRequestHint}
                disabled={requestingHint || submitting || hintsUsedCount >= 3}
                style={[
                  styles.hintButton,
                  (requestingHint || submitting || hintsUsedCount >= 3) && styles.disabled,
                ]}
                accessibilityRole="button"
              >
                {requestingHint ? (
                  <ActivityIndicator color={COLORS.amber} size="small" />
                ) : (
                  <Text style={styles.hintButtonText}>
                    {hintsUsedCount >= 3
                      ? "All 3 hints unlocked"
                      : user
                        ? `Request Hint ${hintsUsedCount + 1} / 3`
                        : "Sign In to Request Hint"}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Submit Diagnosis */}
        <Pressable
          onPress={handleSubmit}
          disabled={submitting || requestingHint}
          style={[
            styles.submitButton,
            (submitting || requestingHint) && styles.disabled,
          ]}
          accessibilityRole="button"
        >
          {submitting ? (
            <ActivityIndicator color={COLORS.canvas} />
          ) : (
            <Text style={styles.submitText}>
              {user ? "Submit Diagnosis" : "Sign In & Submit Diagnosis"}
            </Text>
          )}
        </Pressable>

        {result ? (
          <View
            style={[
              styles.resultCard,
              result.correct ? styles.resultPass : styles.resultFail,
            ]}
            accessibilityRole="alert"
          >
            <StatusBadge
              label={result.correct ? "PASSED" : "TRY AGAIN"}
              tone={result.correct ? "emerald" : "rose"}
            />
            <Text style={styles.resultChecks}>
              Bug line: {result.line_correct ? "Correct" : "Incorrect"} · Root cause:{" "}
              {result.option_correct ? "Correct" : "Incorrect"}
            </Text>
            <Text style={styles.resultFeedback}>{result.feedback}</Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.canvas,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  errorContainer: {
    padding: 16,
  },
  content: {
    padding: 16,
    gap: 16,
    paddingBottom: 40,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 16,
    gap: 10,
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 19,
    fontWeight: "600",
    lineHeight: 25,
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: "600",
  },
  selectionMeta: {
    color: COLORS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  codeBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.canvas,
    overflow: "hidden",
  },
  codeInner: {
    minWidth: "100%",
    paddingVertical: 4,
  },
  codeRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    borderLeftWidth: 3,
    paddingHorizontal: 12,
    gap: 12,
  },
  lineNum: {
    width: 24,
    textAlign: "right",
    color: COLORS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  codeText: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
  },
  optionCard: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    borderRadius: 10,
    borderWidth: 1,
    padding: 14,
  },
  radioDot: {
    marginTop: 3,
    height: 16,
    width: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.lineStrong,
  },
  optionLabel: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 20,
  },
  accordionHeader: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  accordionBody: {
    gap: 10,
    paddingTop: 4,
  },
  hintBox: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.amberBorder,
    backgroundColor: COLORS.amberSoft,
    padding: 12,
    gap: 4,
  },
  hintMeta: {
    color: COLORS.amberText,
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: "600",
  },
  hintText: {
    color: "#FEF3C7",
    fontSize: 13,
    lineHeight: 19,
  },
  hintButton: {
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.lineStrong,
    backgroundColor: COLORS.elevated,
    alignItems: "center",
    justifyContent: "center",
  },
  hintButtonText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: "600",
  },
  submitButton: {
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: COLORS.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  submitText: {
    color: COLORS.canvas,
    fontSize: 15,
    fontWeight: "700",
  },
  resultCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    gap: 8,
  },
  resultPass: {
    borderColor: COLORS.emeraldBorder,
    backgroundColor: COLORS.emeraldSoft,
  },
  resultFail: {
    borderColor: COLORS.roseBorder,
    backgroundColor: COLORS.roseSoft,
  },
  resultChecks: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: "600",
  },
  resultFeedback: {
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 20,
  },
  disabled: {
    opacity: 0.5,
  },
});
