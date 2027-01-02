import { Pressable, StyleSheet, Text, View } from "react-native";
import { COLORS, MONO_FONT } from "@/theme";

interface ErrorBannerProps {
  title?: string;
  message: string;
  code?: string;
  retryLabel?: string;
  onRetry?: () => void;
}

export function ErrorBanner({
  title = "Request failed",
  message,
  code,
  retryLabel = "Retry",
  onRetry,
}: ErrorBannerProps) {
  return (
    <View style={styles.container} accessibilityRole="alert">
      <View style={styles.headerRow}>
        <Text style={styles.title}>{title}</Text>
        {code ? <Text style={styles.code}>{code}</Text> : null}
      </View>
      <Text style={styles.message}>{message}</Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
        >
          <Text style={styles.retryText}>{retryLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.roseSoft,
    borderColor: COLORS.roseBorder,
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 6,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  title: {
    color: "#FFE4E6",
    fontSize: 13,
    fontWeight: "600",
  },
  code: {
    color: COLORS.roseText,
    fontFamily: MONO_FONT,
    fontSize: 10,
    borderWidth: 1,
    borderColor: COLORS.roseBorder,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  message: {
    color: COLORS.roseText,
    fontSize: 13,
    lineHeight: 19,
  },
  retryButton: {
    alignSelf: "flex-start",
    marginTop: 4,
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: COLORS.roseBorder,
    backgroundColor: COLORS.canvas,
  },
  retryText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.75,
  },
});
