import { StyleSheet, Text, View } from "react-native";
import { COLORS, MONO_FONT } from "@/theme";

type BadgeTone = "emerald" | "amber" | "rose" | "zinc";

const TONE_STYLES: Record<BadgeTone, { bg: string; border: string; text: string }> = {
  emerald: {
    bg: COLORS.emeraldSoft,
    border: COLORS.emeraldBorder,
    text: COLORS.emeraldText,
  },
  amber: {
    bg: COLORS.amberSoft,
    border: COLORS.amberBorder,
    text: COLORS.amberText,
  },
  rose: {
    bg: COLORS.roseSoft,
    border: COLORS.roseBorder,
    text: COLORS.roseText,
  },
  zinc: {
    bg: COLORS.elevated,
    border: COLORS.line,
    text: COLORS.textSecondary,
  },
};

export function StatusBadge({
  label,
  tone = "zinc",
}: {
  label: string;
  tone?: BadgeTone;
}) {
  const palette = TONE_STYLES[tone];
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: palette.bg, borderColor: palette.border },
      ]}
    >
      <Text style={[styles.text, { color: palette.text }]}>{label}</Text>
    </View>
  );
}

export function DifficultyBadge({ difficulty }: { difficulty: "easy" | "medium" | "hard" }) {
  const tone: BadgeTone =
    difficulty === "easy" ? "emerald" : difficulty === "medium" ? "amber" : "rose";
  return <StatusBadge label={difficulty} tone={tone} />;
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    borderRadius: 5,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  text: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.5,
    textTransform: "uppercase",
  },
});
