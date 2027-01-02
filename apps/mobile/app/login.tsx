import { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/components/AuthProvider";
import { ErrorBanner } from "@/components/ErrorBanner";
import { COLORS } from "@/theme";

export default function LoginScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const { configured, signIn, signUp, signInWithGoogle } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const lockRef = useRef(false);

  const navigateAfterSignIn = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  };

  const handleGoogleSignIn = async () => {
    if (lockRef.current || !configured) return;
    lockRef.current = true;
    setGoogleSubmitting(true);
    setErrorMessage(null);
    setConfirmationMessage(null);

    try {
      const result = await signInWithGoogle(returnTo);
      if (result.cancelled) {
        return;
      }
      if (result.error) {
        setErrorMessage(result.error);
        return;
      }
      // Native linking may already have opened the callback screen.
      if (result.code && navigation.isFocused()) {
        router.replace({ pathname: "/auth/callback", params: { code: result.code } });
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Google sign-in failed."
      );
    } finally {
      lockRef.current = false;
      setGoogleSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (lockRef.current) return;
    if (!email.trim() || !password) {
      setErrorMessage("Enter both your email and password.");
      return;
    }
    if (password.length < 8) {
      setErrorMessage("Password must be at least 8 characters.");
      return;
    }

    lockRef.current = true;
    setSubmitting(true);
    setErrorMessage(null);
    setConfirmationMessage(null);

    try {
      const result =
        mode === "signin"
          ? await signIn(email, password)
          : await signUp(email, password, returnTo);

      if (result.error) {
        setErrorMessage(result.error);
        return;
      }
      if (result.needsEmailConfirmation) {
        setConfirmationMessage(
          "Check your email to confirm your account before signing in."
        );
        return;
      }
      navigateAfterSignIn();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Authentication failed."
      );
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["bottom", "left", "right"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <Text style={styles.title}>
              {mode === "signin" ? "Sign in to DryRun" : "Create your account"}
            </Text>
            <Text style={styles.subtitle}>
              Browse and inspect drills anytime. Sign in to record attempts, hints, viva reviews,
              and proof cards.
            </Text>

            {!configured ? (
              <ErrorBanner
                title="Supabase not configured"
                message="Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env."
              />
            ) : null}

            <View style={styles.modeSwitch}>
              <Pressable
                onPress={() => {
                  setMode("signin");
                  setErrorMessage(null);
                  setConfirmationMessage(null);
                }}
                style={[styles.modeTab, mode === "signin" && styles.modeTabActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === "signin" }}
              >
                <Text
                  style={[
                    styles.modeTabText,
                    mode === "signin" && styles.modeTabTextActive,
                  ]}
                >
                  Sign In
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMode("signup");
                  setErrorMessage(null);
                  setConfirmationMessage(null);
                }}
                style={[styles.modeTab, mode === "signup" && styles.modeTabActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === "signup" }}
              >
                <Text
                  style={[
                    styles.modeTabText,
                    mode === "signup" && styles.modeTabTextActive,
                  ]}
                >
                  Create Account
                </Text>
              </Pressable>
            </View>

            {errorMessage ? (
              <ErrorBanner title="Authentication error" message={errorMessage} />
            ) : null}

            {confirmationMessage ? (
              <View style={styles.successBox} accessibilityRole="alert">
                <Text style={styles.successText}>{confirmationMessage}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={handleGoogleSignIn}
              disabled={submitting || googleSubmitting || !configured}
              style={({ pressed }) => [
                styles.googleButton,
                (submitting || googleSubmitting || !configured) && styles.disabled,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Continue with Google"
            >
              {googleSubmitting ? (
                <ActivityIndicator color={COLORS.textPrimary} />
              ) : (
                <View style={styles.googleInner}>
                  <Ionicons name="logo-google" size={18} color={COLORS.textPrimary} />
                  <Text style={styles.googleText}>Continue with Google</Text>
                </View>
              )}
            </Pressable>

            <View style={styles.dividerRow} accessibilityElementsHidden>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or</Text>
              <View style={styles.dividerLine} />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={COLORS.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                style={styles.input}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Minimum 8 characters"
                placeholderTextColor={COLORS.textMuted}
                secureTextEntry
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                style={styles.input}
              />
            </View>

            <Pressable
              onPress={handleSubmit}
              disabled={submitting || googleSubmitting || !configured}
              style={({ pressed }) => [
                styles.submitButton,
                (submitting || googleSubmitting || !configured) && styles.disabled,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
            >
              {submitting ? (
                <ActivityIndicator color={COLORS.canvas} />
              ) : (
                <Text style={styles.submitText}>
                  {mode === "signin" ? "Sign In" : "Create Account"}
                </Text>
              )}
            </Pressable>
          </View>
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
    flexGrow: 1,
    justifyContent: "center",
    padding: 20,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.line,
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    gap: 14,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 22,
    fontWeight: "600",
    letterSpacing: -0.3,
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  modeSwitch: {
    flexDirection: "row",
    backgroundColor: COLORS.canvas,
    borderColor: COLORS.line,
    borderWidth: 1,
    borderRadius: 8,
    padding: 3,
  },
  modeTab: {
    flex: 1,
    minHeight: 40,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  modeTabActive: {
    backgroundColor: COLORS.elevated,
  },
  modeTabText: {
    color: COLORS.textMuted,
    fontSize: 13,
    fontWeight: "500",
  },
  modeTabTextActive: {
    color: COLORS.textPrimary,
    fontWeight: "600",
  },
  successBox: {
    backgroundColor: COLORS.emeraldSoft,
    borderColor: COLORS.emeraldBorder,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
  },
  successText: {
    color: COLORS.emeraldText,
    fontSize: 13,
    lineHeight: 19,
  },
  googleButton: {
    minHeight: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.lineStrong,
    backgroundColor: COLORS.elevated,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  googleInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  googleText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: "600",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: COLORS.line,
  },
  dividerText: {
    color: COLORS.textMuted,
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  field: {
    gap: 6,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: "500",
  },
  input: {
    minHeight: 46,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.canvas,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  submitButton: {
    marginTop: 4,
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: COLORS.emerald,
    alignItems: "center",
    justifyContent: "center",
  },
  submitText: {
    color: COLORS.canvas,
    fontSize: 15,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.85,
  },
});
