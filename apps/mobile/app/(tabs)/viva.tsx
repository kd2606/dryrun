import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  ExplanationFeedbackSchema,
  MAX_EXPLANATION_LENGTH,
  type AttemptResponse,
  type ExplanationFeedback,
  type TaskPublic,
} from "@dryrun/shared";
import { useAuth } from "@/components/AuthProvider";
import { StatusBadge } from "@/components/Badge";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useDraft } from "@/lib/useDraft";
import { useRefresh } from "@/lib/useRefresh";
import { createMobileApiClient, requestError } from "@/lib/api";
import { getOptionalApiUrl } from "@/lib/env";
import { COLORS, MONO_FONT } from "@/theme";

function extractFeedback(attempt: AttemptResponse): ExplanationFeedback | null {
  const raw = attempt.explanation_feedback_json;
  if (!raw || typeof raw !== "object") return null;
  const parsed = ExplanationFeedbackSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export default function VivaScreen() {
  const { initializing, user } = useAuth();
  if (initializing) return <ActivityIndicator style={{ flex: 1 }} color={COLORS.emerald} />;
  return <VivaContent key={user?.id ?? "guest"} />;
}

function VivaContent() {
  const router = useRouter();
  const { user } = useAuth();

  const [tasks, setTasks] = useState<TaskPublic[]>([]);
  const [attempts, setAttempts] = useState<AttemptResponse[]>([]);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [timerRunning, setTimerRunning] = useState(false);

  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const submitLockRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(
    async (signal: AbortSignal, isRefresh = false) => {
      if (submitLockRef.current) return;
      if (!user) {
        setAttempts([]);
        setTasks([]);
        setSelectedAttemptId(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!getOptionalApiUrl()) {
        setError({
          message: "EXPO_PUBLIC_API_URL is not configured.",
        });
        return;
      }

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const api = createMobileApiClient();
        const [taskRes, attemptRes] = await Promise.all([
          api.listTasks({ mode: "workbench" }, signal),
          api.listAttempts(signal),
        ]);
        if (signal.aborted) return;
        setTasks(taskRes.tasks);
        setAttempts(attemptRes.attempts);

        const workbenchIds = new Set(taskRes.tasks.map((t) => t.id));
        const passedWorkbench = attemptRes.attempts.filter(
          (a) => a.tests_passed && workbenchIds.has(a.task_id)
        );
        const preferred =
          passedWorkbench.find((a) => !a.explanation_text) ??
          passedWorkbench.find((a) => extractFeedback(a)?.verdict === "needs_clarity") ??
          passedWorkbench[0] ??
          null;
        setSelectedAttemptId((prev) =>
          passedWorkbench.some((a) => a.id === prev) ? prev : preferred?.id ?? null
        );
      } catch (err) {
        if (signal.aborted) return;
        setError(requestError(err));
      } finally {
        if (!signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user]
  );

  const { refresh, cancel } = useRefresh(loadData);
  useEffect(() => {
    refresh();
    return cancel;
  }, [refresh, cancel]);
  useEffect(() => () => activeAbortRef.current?.abort(), []);

  useEffect(() => {
    if (!timerRunning || secondsLeft <= 0) {
      if (secondsLeft <= 0 && timerRunning) {
        setTimerRunning(false);
      }
      return;
    }
    const id = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [secondsLeft, timerRunning]);

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const passedWorkbenchAttempts = useMemo(
    () => attempts.filter((a) => a.tests_passed && taskById.has(a.task_id)),
    [attempts, taskById]
  );

  const selectedAttempt =
    passedWorkbenchAttempts.find((a) => a.id === selectedAttemptId) ?? null;

  const draft = useDraft(
    user && selectedAttempt
      ? `viva.${user.id}.${selectedAttempt.task_id}.${selectedAttempt.id}`
      : null,
    selectedAttempt?.explanation_text ?? ""
  );
  const explanation = draft.value;
  const feedback = draft.ready && selectedAttempt && explanation === selectedAttempt.explanation_text
    ? extractFeedback(selectedAttempt)
    : null;

  const handleSubmit = async () => {
    if (!selectedAttempt || submitLockRef.current) return;
    if (!explanation.trim()) {
      setError({ message: "Write 2–4 sentences explaining the root cause and fix." });
      return;
    }

    submitLockRef.current = true;
    cancel();
    setRefreshing(false);
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setSubmitting(true);
    setError(null);
    setTimerRunning(false);

    try {
      const api = createMobileApiClient();
      const response = await api.explainAttempt(
        selectedAttempt.id,
        { explanation_text: explanation.trim() },
        controller.signal
      );
      if (controller.signal.aborted) return;

      setAttempts((prev) =>
        prev.map((a) => (a.id === response.attempt.id ? response.attempt : a))
      );
      draft.save(null);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(requestError(err));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={["left", "right"]}>
        <View style={styles.centerState}>
          <Text style={styles.emptyTitle}>Sign in for Viva Defense</Text>
          <Text style={styles.emptyBody}>
            Rehearse 60-second explanations of your passed laptop workbench fixes and get concrete
            critique.
          </Text>
          <Pressable
            onPress={() => router.push({ pathname: "/login", params: { returnTo: "/viva" } })}
            style={styles.primaryButton}
            accessibilityRole="button"
          >
            <Text style={styles.primaryButtonText}>Sign In</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/(tabs)")}
            style={styles.secondaryButton}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryButtonText}>Try a 3-Min Drill</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["left", "right"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => refresh(true)}
              tintColor={COLORS.emerald}
              colors={[COLORS.emerald]}
            />
          }
        >
          <View style={styles.header}>
            <Text style={styles.heading}>60-Second Defense</Text>
            <Text style={styles.subheading}>
              Explain the root cause and why your diff prevents regressions — as you would in a
              live interview.
            </Text>
          </View>

          {error ? (
            <ErrorBanner
              message={error.message}
              code={error.code}
              retryLabel={error.code === "SESSION_EXPIRED" ? "Sign In" : "Retry"}
              onRetry={() => error.code === "SESSION_EXPIRED"
                ? router.push({ pathname: "/login", params: { returnTo: "/viva" } })
                : refresh()}
            />
          ) : null}

          {loading ? (
            <ActivityIndicator color={COLORS.emerald} style={styles.loader} />
          ) : passedWorkbenchAttempts.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.emptyTitle}>No passed workbench attempts yet</Text>
              <Text style={styles.emptyBody}>
                Pass a Node.js + SQLite workbench task on laptop web to unlock Viva Defense here.
                Meanwhile, keep sharp with a 3-minute Spot-the-Bug drill.
              </Text>
              <Pressable
                onPress={() => router.push("/(tabs)")}
                style={styles.secondaryButton}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Browse Spot-the-Bug Drills</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Passed Workbench Fixes</Text>
                {passedWorkbenchAttempts.map((att) => {
                  const task = taskById.get(att.task_id);
                  const existingFb = extractFeedback(att);
                  const needsWork = !att.explanation_text || existingFb?.verdict === "needs_clarity";
                  const selected = att.id === selectedAttemptId;
                  return (
                    <Pressable
                      key={att.id}
                      disabled={submitting}
                      onPress={() => setSelectedAttemptId(att.id)}
                      style={[
                        styles.attemptItem,
                        selected && styles.attemptItemSelected,
                      ]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                    >
                      <Text style={styles.attemptTitle}>
                        {task?.title ?? att.task_id}
                      </Text>
                      <View style={styles.badgeRow}>
                        <StatusBadge
                          label={
                            !att.explanation_text
                              ? "NEEDS EXPLANATION"
                              : existingFb?.verdict === "solid"
                                ? "SOLID"
                                : "NEEDS CLARITY"
                          }
                          tone={needsWork ? "amber" : "emerald"}
                        />
                        <Text style={styles.metaText}>
                          Hints {att.hints_used_count}/3
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              {/* Optional pacing timer */}
              <View style={styles.timerCard}>
                <View>
                  <Text style={styles.timerLabel}>Optional pacing timer</Text>
                  <Text style={styles.timerValue}>
                    {secondsLeft === 60 ? "1:00" : `0:${String(secondsLeft).padStart(2, "0")}`}
                  </Text>
                </View>
                <View style={styles.timerActions}>
                  <Pressable
                    onPress={() => setTimerRunning((prev) => !prev)}
                    style={styles.smallBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.smallBtnText}>
                      {timerRunning ? "Pause" : secondsLeft === 0 ? "Done" : "Start"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setTimerRunning(false);
                      setSecondsLeft(60);
                    }}
                    style={styles.smallBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.smallBtnText}>Reset</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.card}>
                <Text style={styles.sectionLabel}>Your Explanation</Text>
                <TextInput
                  multiline
                  numberOfLines={5}
                  maxLength={MAX_EXPLANATION_LENGTH}
                  value={explanation}
                  editable={draft.ready && !submitting}
                  onChangeText={draft.save}
                  placeholder="Describe the exact failure mode, why the starter code broke, and what mechanism in your diff fixes it..."
                  placeholderTextColor={COLORS.textMuted}
                  textAlignVertical="top"
                  style={styles.textArea}
                />
                {draft.failed ? (
                  <Text style={styles.metaText}>Draft storage unavailable. Keep this screen open.</Text>
                ) : null}
                <View style={styles.submitRow}>
                  <Text style={styles.counter}>
                    {explanation.length} / {MAX_EXPLANATION_LENGTH}
                  </Text>
                  <Pressable
                    onPress={handleSubmit}
                    disabled={submitting || !explanation.trim()}
                    style={[
                      styles.submitBtn,
                      (submitting || !explanation.trim()) && styles.disabled,
                    ]}
                    accessibilityRole="button"
                  >
                    {submitting ? (
                      <ActivityIndicator color={COLORS.canvas} size="small" />
                    ) : (
                      <Text style={styles.submitBtnText}>Evaluate Explanation</Text>
                    )}
                  </Pressable>
                </View>
              </View>

              {feedback ? (
                <View style={styles.card}>
                  <View style={styles.feedbackHeader}>
                    <StatusBadge
                      label={feedback.verdict === "solid" ? "SOLID" : "NEEDS CLARITY"}
                      tone={feedback.verdict === "solid" ? "emerald" : "amber"}
                    />
                    <Text style={styles.metaText}>
                      {feedback.evaluation_method === "automated_ai"
                        ? "Automated AI"
                        : "Deterministic Fallback"}
                    </Text>
                  </View>
                  <Text style={styles.checkLine}>
                    Root cause identified: {feedback.root_cause_identified ? "Yes" : "No"}
                  </Text>
                  <Text style={styles.checkLine}>
                    Fix mechanism clear: {feedback.fix_mechanism_clear ? "Yes" : "No"}
                  </Text>
                  <Text style={styles.feedbackBody}>{feedback.feedback}</Text>
                  {feedback.follow_up_question ? (
                    <View style={styles.followUpBox}>
                      <Text style={styles.followUpText}>
                        Follow-up: {feedback.follow_up_question}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.canvas,
  },
  flex: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 14,
    paddingBottom: 36,
  },
  header: {
    gap: 4,
  },
  heading: {
    color: COLORS.textPrimary,
    fontSize: 22,
    fontWeight: "600",
    letterSpacing: -0.3,
  },
  subheading: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  loader: {
    marginTop: 24,
  },
  centerState: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    gap: 12,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: "600",
  },
  emptyBody: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 20,
  },
  primaryButton: {
    minHeight: 46,
    borderRadius: 8,
    backgroundColor: COLORS.emerald,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  primaryButtonText: {
    color: COLORS.canvas,
    fontSize: 14,
    fontWeight: "700",
  },
  secondaryButton: {
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.lineStrong,
    backgroundColor: COLORS.elevated,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  secondaryButtonText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: "600",
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  attemptItem: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 12,
    gap: 8,
    minHeight: 60,
  },
  attemptItemSelected: {
    borderColor: COLORS.emeraldBorder,
    backgroundColor: COLORS.elevated,
  },
  attemptTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: "600",
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  metaText: {
    color: COLORS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  timerCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  timerLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  timerValue: {
    color: COLORS.textPrimary,
    fontFamily: MONO_FONT,
    fontSize: 20,
    fontWeight: "700",
  },
  timerActions: {
    flexDirection: "row",
    gap: 8,
  },
  smallBtn: {
    minHeight: 40,
    minWidth: 64,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.lineStrong,
    backgroundColor: COLORS.elevated,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  smallBtnText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: "600",
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 14,
    gap: 10,
  },
  textArea: {
    minHeight: 120,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.canvas,
    color: COLORS.textPrimary,
    padding: 12,
    fontSize: 14,
    lineHeight: 20,
  },
  submitRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  counter: {
    color: COLORS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  submitBtn: {
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: COLORS.emerald,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  submitBtnText: {
    color: COLORS.canvas,
    fontSize: 13,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.5,
  },
  feedbackHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  checkLine: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  feedbackBody: {
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 20,
  },
  followUpBox: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.amberBorder,
    backgroundColor: COLORS.amberSoft,
    padding: 10,
  },
  followUpText: {
    color: COLORS.amberText,
    fontSize: 12,
    lineHeight: 18,
  },
});
