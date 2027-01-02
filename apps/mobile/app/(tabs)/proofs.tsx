import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  type AttemptResponse,
  type ProofRecord,
  type TaskPublic,
} from "@dryrun/shared";
import { useAuth } from "@/components/AuthProvider";
import { StatusBadge } from "@/components/Badge";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useRefresh } from "@/lib/useRefresh";
import { createMobileApiClient, requestError } from "@/lib/api";
import { getOptionalApiUrl, getOptionalWebUrl } from "@/lib/env";
import { COLORS, MONO_FONT } from "@/theme";

export default function ProofsScreen() {
  const { initializing, user } = useAuth();
  if (initializing) return <ActivityIndicator style={{ flex: 1 }} color={COLORS.emerald} />;
  return <ProofsContent key={user?.id ?? "guest"} />;
}

function ProofsContent() {
  const router = useRouter();
  const { user, signOut } = useAuth();

  const [tasks, setTasks] = useState<TaskPublic[]>([]);
  const [attempts, setAttempts] = useState<AttemptResponse[]>([]);
  const [proofs, setProofs] = useState<ProofRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const lockRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(
    async (signal: AbortSignal, isRefresh = false) => {
      if (lockRef.current) return;
      if (!user) {
        setTasks([]);
        setAttempts([]);
        setProofs([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!getOptionalApiUrl()) {
        setError({ message: "EXPO_PUBLIC_API_URL is not configured." });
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
        const [taskRes, attemptRes, proofRes] = await Promise.all([
          api.listTasks({}, signal),
          api.listAttempts(signal),
          api.listProofs(signal),
        ]);
        if (signal.aborted) return;
        setTasks(taskRes.tasks);
        setAttempts(attemptRes.attempts);
        setProofs(proofRes.proofs);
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


  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const eligiblePairs = useMemo(() => {
    const pairs: {
      key: string;
      baselineTask: TaskPublic;
      variantTask: TaskPublic;
      baselineAttempt: AttemptResponse;
      variantAttempt: AttemptResponse;
    }[] = [];

    for (const variantTask of tasks) {
      if (!variantTask.variant_of_task_id) continue;
      const baselineTask = taskById.get(variantTask.variant_of_task_id);
      if (!baselineTask) continue;

      const baselineAttempt = attempts.find(
        (a) => a.task_id === baselineTask.id && a.tests_passed
      );
      const variantAttempt = attempts.find(
        (a) => a.task_id === variantTask.id && a.tests_passed
      );
      if (!baselineAttempt || !variantAttempt) continue;

      const exists = proofs.some(
        (p) =>
          p.baseline_attempt_id === baselineAttempt.id &&
          p.variant_attempt_id === variantAttempt.id
      );
      if (exists) continue;

      pairs.push({
        key: `${baselineAttempt.id}:${variantAttempt.id}`,
        baselineTask,
        variantTask,
        baselineAttempt,
        variantAttempt,
      });
    }
    return pairs;
  }, [attempts, proofs, taskById, tasks]);

  const handleCreateProof = async (
    key: string,
    baselineAttemptId: string,
    variantAttemptId: string
  ) => {
    if (lockRef.current) return;
    lockRef.current = true;
    cancel();
    setRefreshing(false);
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setMutatingId(key);
    setError(null);
    try {
      const api = createMobileApiClient();
      const created = await api.createProof(
        {
          baseline_attempt_id: baselineAttemptId,
          variant_attempt_id: variantAttemptId,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setProofs((prev) => [created.proof, ...prev]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(requestError(err));
    } finally {
      lockRef.current = false;
      setMutatingId(null);
    }
  };

  const handleToggleVisibility = async (proof: ProofRecord, nextPublic: boolean) => {
    if (lockRef.current) return;
    lockRef.current = true;
    cancel();
    setRefreshing(false);
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setMutatingId(proof.id);
    setError(null);
    try {
      const api = createMobileApiClient();
      const updated = await api.setProofVisibility(
        proof.id,
        { is_public: nextPublic },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setProofs((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(requestError(err));
    } finally {
      lockRef.current = false;
      setMutatingId(null);
    }
  };

  const openProof = async (proof: ProofRecord, preview: boolean) => {
    if (!proof.is_public || lockRef.current) return;
    const site = getOptionalWebUrl() ?? "https://trydryrun.vercel.app";
    const url = `${site}/p/${proof.share_slug}`;
    try {
      if (preview) await Linking.openURL(url);
      else await Share.share({ message: url, url });
    } catch {
      setError({
        message: preview ? "Could not open the preview." : "Could not open sharing.",
      });
    }
  };

  const handleSignOut = async () => {
    if (lockRef.current) return;
    lockRef.current = true;
    setError(null);
    try {
      const res = await signOut();
      if (res.error) {
        setError({ message: res.error });
      }
    } finally {
      lockRef.current = false;
    }
  };

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={["left", "right"]}>
        <View style={styles.centerState}>
          <Text style={styles.emptyTitle}>Sign in to manage Proof Cards</Text>
          <Text style={styles.emptyBody}>
            Proof cards start Private. Toggle public visibility and share inspectable diff links
            whenever you are ready.
          </Text>
          <Pressable
            onPress={() => router.push({ pathname: "/login", params: { returnTo: "/proofs" } })}
            style={styles.primaryButton}
            accessibilityRole="button"
          >
            <Text style={styles.primaryButtonText}>Sign In</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["left", "right"]}>
      <ScrollView
        contentContainerStyle={styles.content}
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
          <Text style={styles.heading}>Inspectable Proof Cards</Text>
          <Text style={styles.subheading}>
            Private by default. Only public cards can be shared via link.
          </Text>
        </View>

        {error ? (
          <ErrorBanner
            message={error.message}
            code={error.code}
            retryLabel={error.code === "SESSION_EXPIRED" ? "Sign In" : "Retry"}
            onRetry={() => error.code === "SESSION_EXPIRED"
              ? router.push({ pathname: "/login", params: { returnTo: "/proofs" } })
              : refresh()}
          />
        ) : null}

        {loading ? (
          <ActivityIndicator color={COLORS.emerald} style={styles.loader} />
        ) : (
          <>
            {attempts.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Recent attempts</Text>
                {[...attempts]
                  .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
                  .slice(0, 3)
                  .map((attempt) => (
                    <View key={attempt.id}>
                      <Text style={styles.switchLabel}>
                        {taskById.get(attempt.task_id)?.title ?? "Archived task"}
                      </Text>
                      <Text style={styles.subheading}>
                        {attempt.status === "passed" ? "Passed" : attempt.status === "failed" ? "Failed" : "In progress"}
                        {" · "}{attempt.hints_used_count}/3 hints · {new Date(attempt.updated_at).toLocaleDateString()}
                      </Text>
                    </View>
                  ))}
              </View>
            ) : null}
            {eligiblePairs.map((pair) => (
              <View key={pair.key} style={styles.eligibleCard}>
                <StatusBadge label={pair.baselineTask.concept_tag} tone="emerald" />
                <Text style={styles.cardTitle}>
                  {pair.baselineTask.title} → {pair.variantTask.title}
                </Text>
                <Pressable
                  onPress={() =>
                    handleCreateProof(
                      pair.key,
                      pair.baselineAttempt.id,
                      pair.variantAttempt.id
                    )
                  }
                  disabled={mutatingId !== null}
                  style={[styles.primaryButton, mutatingId !== null && styles.disabled]}
                  accessibilityRole="button"
                >
                  {mutatingId === pair.key ? (
                    <ActivityIndicator color={COLORS.canvas} size="small" />
                  ) : (
                    <Text style={styles.primaryButtonText}>Create Proof Card</Text>
                  )}
                </Pressable>
              </View>
            ))}

            {proofs.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.emptyTitle}>No proof cards yet</Text>
                <Text style={styles.emptyBody}>
                  Pass both a baseline workbench task and its unseen variant to create an
                  inspectable proof card.
                </Text>
              </View>
            ) : (
              proofs.map((proof) => (
                <View key={proof.id} style={styles.card}>
                  <View style={styles.topRow}>
                    <StatusBadge label={proof.concept_tag} tone="zinc" />
                    <StatusBadge
                      label={proof.is_public ? "PUBLIC" : "PRIVATE"}
                      tone={proof.is_public ? "emerald" : "zinc"}
                    />
                  </View>
                  <Text style={styles.slug} numberOfLines={1}>
                    /p/{proof.share_slug}
                  </Text>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchLabel}>Allow public link access</Text>
                    <Switch
                      value={proof.is_public}
                      disabled={mutatingId !== null}
                      onValueChange={(value) => handleToggleVisibility(proof, value)}
                      trackColor={{ false: COLORS.line, true: COLORS.emeraldBorder }}
                      thumbColor={proof.is_public ? COLORS.emerald : COLORS.textSecondary}
                    />
                  </View>

                  {proof.is_public ? (
                    <Pressable
                      onPress={() => openProof(proof, true)}
                      disabled={mutatingId !== null}
                      style={styles.shareButton}
                      accessibilityRole="link"
                    >
                      <Ionicons name="open-outline" size={16} color={COLORS.emerald} />
                      <Text style={styles.shareText}>Preview Public Proof</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => openProof(proof, false)}
                    disabled={!proof.is_public}
                    style={[
                      styles.shareButton,
                      !proof.is_public && styles.disabled,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !proof.is_public }}
                  >
                    <Ionicons
                      name="share-outline"
                      size={16}
                      color={proof.is_public ? COLORS.textPrimary : COLORS.textMuted}
                    />
                    <Text
                      style={[
                        styles.shareText,
                        !proof.is_public && { color: COLORS.textMuted },
                      ]}
                    >
                      {proof.is_public ? "Share Proof Link" : "Make Public to Share"}
                    </Text>
                  </Pressable>
                </View>
              ))
            )}
          </>
        )}

        {/* Signed-in account footer */}
        <View style={styles.accountCard}>
          <View style={styles.accountMeta}>
            <Text style={styles.accountLabel}>Signed in as</Text>
            <Text style={styles.accountEmail} numberOfLines={1}>
              {user.email ?? user.id}
            </Text>
          </View>
          <Pressable
            onPress={handleSignOut}
            style={styles.signOutBtn}
            accessibilityRole="button"
          >
            <Text style={styles.signOutText}>Sign Out</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.canvas,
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
    fontSize: 16,
    fontWeight: "600",
  },
  emptyBody: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  eligibleCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.emeraldBorder,
    backgroundColor: COLORS.emeraldSoft,
    padding: 16,
    gap: 10,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 16,
    gap: 12,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cardTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 20,
  },
  slug: {
    color: COLORS.textSecondary,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: COLORS.line,
    paddingTop: 10,
    minHeight: 44,
  },
  switchLabel: {
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  shareButton: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.lineStrong,
    backgroundColor: COLORS.elevated,
  },
  shareText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: "600",
  },
  primaryButton: {
    minHeight: 46,
    borderRadius: 8,
    backgroundColor: COLORS.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: {
    color: COLORS.canvas,
    fontSize: 14,
    fontWeight: "700",
  },
  accountCard: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 14,
  },
  accountMeta: {
    flex: 1,
    gap: 2,
  },
  accountLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  accountEmail: {
    color: COLORS.textPrimary,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  signOutBtn: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.lineStrong,
    backgroundColor: COLORS.elevated,
  },
  signOutText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.45,
  },
});
