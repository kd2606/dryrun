import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { type AttemptResponse, type TaskPublic } from "@dryrun/shared";
import { useAuth } from "@/components/AuthProvider";
import { DifficultyBadge, StatusBadge } from "@/components/Badge";
import { ErrorBanner } from "@/components/ErrorBanner";
import { useRefresh } from "@/lib/useRefresh";
import { createMobileApiClient, requestError } from "@/lib/api";
import { getOptionalApiUrl, getOptionalWebUrl } from "@/lib/env";
import { COLORS, MONO_FONT } from "@/theme";

export default function DrillsScreen() {
  const { initializing, user } = useAuth();
  if (initializing) return <ActivityIndicator style={{ flex: 1 }} color={COLORS.emerald} />;
  return <DrillsContent key={user?.id ?? "guest"} />;
}

function DrillsContent() {
  const router = useRouter();
  const { user } = useAuth();

  const [drills, setDrills] = useState<TaskPublic[]>([]);
  const [workbenchTasks, setWorkbenchTasks] = useState<TaskPublic[]>([]);
  const [attempts, setAttempts] = useState<AttemptResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const loadData = useCallback(
    async (signal: AbortSignal, isRefresh = false) => {
      if (!getOptionalApiUrl()) {
        setError({
          message:
            "EXPO_PUBLIC_API_URL is not configured. Copy apps/mobile/.env.example to apps/mobile/.env.",
        });
        setLoading(false);
        setRefreshing(false);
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
        const [spotRes, wbRes] = await Promise.all([
          api.listTasks({ mode: "spot-the-bug" }, signal),
          api.listTasks({ mode: "workbench" }, signal),
        ]);
        if (signal.aborted) return;

        setDrills(spotRes.tasks);
        setWorkbenchTasks(wbRes.tasks);

        if (user) {
          const attRes = await api.listAttempts(signal);
          if (!signal.aborted) {
            setAttempts(attRes.attempts);
          }
        } else {
          setAttempts([]);
        }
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
  useFocusEffect(useCallback(() => {
    refresh();
    return cancel;
  }, [refresh, cancel]));

  const passedTaskIds = new Set(
    attempts.filter((a) => a.tests_passed).map((a) => a.task_id)
  );
  const workbenchById = new Map(workbenchTasks.map((t) => [t.id, t]));
  const pendingRechecks = user
    ? workbenchTasks
        .filter((variant) => {
          if (!variant.variant_of_task_id) return false;
          const baseline = workbenchById.get(variant.variant_of_task_id);
          return Boolean(
            baseline &&
              passedTaskIds.has(baseline.id) &&
              !passedTaskIds.has(variant.id)
          );
        })
        .map((variant) => ({
          baseline: workbenchById.get(variant.variant_of_task_id as string) as TaskPublic,
          variant,
        }))
    : [];
  const nextRecheck = pendingRechecks[0] ?? null;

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
          <Text style={styles.heading}>Spot-the-Bug Drills</Text>
          <Text style={styles.subheading}>
            3-minute backend &amp; SQL root-cause drills designed for phone review.
          </Text>
        </View>

        {error ? (
          <ErrorBanner
            title="Could not finish loading"
            message={error.message}
            code={error.code}
            onRetry={() => refresh()}
          />
        ) : null}

        {nextRecheck ? (
          <Pressable
            accessibilityRole="link"
            style={styles.recheckBanner}
            onPress={() => {
              const site = getOptionalWebUrl() ?? "https://trydryrun.vercel.app";
              void Linking.openURL(`${site}/arena/${nextRecheck.variant.slug}`).catch(() =>
                setError({ message: "Could not open the task in your browser." })
              );
            }}
          >
            <View style={styles.recheckHeader}>
              <Ionicons name="git-compare-outline" size={16} color={COLORS.amber} />
              <Text style={styles.recheckTitle}>Unseen Transfer Recheck</Text>
              {pendingRechecks.length > 1 ? (
                <Text style={styles.recheckCount}>
                  +{pendingRechecks.length - 1} more queued
                </Text>
              ) : null}
            </View>
            <Text style={styles.recheckBody}>
              You passed <Text style={styles.recheckHighlight}>{nextRecheck.baseline.title}</Text>{" "}
              ({nextRecheck.variant.concept_tag}). Open{" "}
              <Text style={styles.recheckHighlight}>{nextRecheck.variant.title}</Text> to verify transfer and unlock your proof card.
            </Text>
          </Pressable>
        ) : null}

        {loading ? (
          <View style={styles.skeletonList}>
            <View style={styles.skeletonCard} />
            <View style={styles.skeletonCard} />
            <View style={styles.skeletonCard} />
          </View>
        ) : drills.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No drills loaded</Text>
            <Text style={styles.emptyBody}>
              {error
                ? "Check your connection and pull down to retry."
                : "No active spot-the-bug drills are currently available."}
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {drills.map((drill) => {
              const passed = passedTaskIds.has(drill.id);
              return (
                <Pressable
                  key={drill.id}
                  onPress={() => router.push(`/drill/${drill.slug}`)}
                  style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Open drill ${drill.title}`}
                >
                  <View style={styles.badges}>
                    <DifficultyBadge difficulty={drill.difficulty} />
                    <StatusBadge label={drill.concept_tag} tone="zinc" />
                    {passed ? <StatusBadge label="PASSED" tone="emerald" /> : null}
                  </View>
                  <Text style={styles.cardTitle}>{drill.title}</Text>
                  <View style={styles.cardFooter}>
                    <Text style={styles.meta}>
                      {drill.stack} · {drill.starter_code.split("\n").length} lines
                    </Text>
                    <View style={styles.openRow}>
                      <Text style={styles.openText}>{passed ? "Practice Again" : "Start"}</Text>
                      <Ionicons name="chevron-forward" size={14} color={COLORS.emerald} />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}

        {!user ? (
          <Pressable
            onPress={() => router.push("/login")}
            style={({ pressed }) => [styles.authNote, pressed && styles.cardPressed]}
            accessibilityRole="button"
          >
            <Text style={styles.authNoteText}>
              Browsing freely. Tap to sign in and save drill passes or view proof cards.
            </Text>
            <Ionicons name="log-in-outline" size={18} color={COLORS.textSecondary} />
          </Pressable>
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
  content: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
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
  recheckBanner: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.amberBorder,
    backgroundColor: COLORS.amberSoft,
    padding: 14,
    gap: 6,
  },
  recheckHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  recheckTitle: {
    color: COLORS.amberText,
    fontSize: 13,
    fontWeight: "700",
    flex: 1,
  },
  recheckCount: {
    color: COLORS.amber,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  recheckBody: {
    color: "#FEF3C7",
    fontSize: 13,
    lineHeight: 19,
  },
  recheckHighlight: {
    fontWeight: "600",
  },
  skeletonList: {
    gap: 12,
  },
  skeletonCard: {
    height: 112,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
  },
  list: {
    gap: 12,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 16,
    gap: 10,
    minHeight: 104,
  },
  cardPressed: {
    backgroundColor: COLORS.elevated,
    borderColor: COLORS.lineStrong,
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  cardTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 22,
  },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  meta: {
    color: COLORS.textMuted,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  openRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  openText: {
    color: COLORS.emerald,
    fontSize: 12,
    fontWeight: "600",
  },
  emptyCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    padding: 20,
    gap: 6,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: "600",
  },
  emptyBody: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  authNote: {
    marginTop: 4,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  authNoteText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
});
