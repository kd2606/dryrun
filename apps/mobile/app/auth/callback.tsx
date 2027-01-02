import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useAuth } from "@/components/AuthProvider";
import { ErrorBanner } from "@/components/ErrorBanner";
import { finishRedirect } from "@/lib/authRedirect";
import { COLORS } from "@/theme";

export default function AuthCallback() {
  const { code, error } = useLocalSearchParams<{ code?: string; error?: string }>();
  const { initializing } = useAuth();
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (initializing) return;
    if (error || typeof code !== "string" || !code) {
      setFailed(true);
      return;
    }
    let active = true;
    setFailed(false);
    void finishRedirect(code).then(
      (target) => { if (active) router.dismissTo(target); },
      () => { if (active) setFailed(true); }
    );
    return () => { active = false; };
  }, [initializing, code, error, router]);

  return (
    <View style={{ flex: 1, justifyContent: "center", padding: 20 }}>
      <Stack.Screen options={{ title: "Sign In" }} />
      {failed ? (
        <ErrorBanner
          title="Sign-in could not finish"
          message="Check your connection and sign in again on this device."
          onRetry={() => router.replace("/login")}
        />
      ) : <ActivityIndicator color={COLORS.emerald} />}
    </View>
  );
}
