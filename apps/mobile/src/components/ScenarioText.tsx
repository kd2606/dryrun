import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { COLORS, MONO_FONT } from "@/theme";

function renderInline(line: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <Text key={key++} style={styles.inlineCode}>
          {token.slice(1, -1)}
        </Text>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <Text key={key++} style={styles.bold}>
          {token.slice(2, -2)}
        </Text>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}

export function ScenarioText({ content }: { content: string }) {
  const blocks = content.split(/\n{2,}/);
  return (
    <View style={styles.container}>
      {blocks.map((block, index) => {
        const lines = block
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const first = lines[0] ?? "";
        if (first.startsWith("### ")) {
          const rest = lines.slice(1).join(" ");
          return (
            <View key={index} style={styles.section}>
              <Text style={styles.heading}>{first.slice(4)}</Text>
              {rest ? <Text style={styles.paragraph}>{renderInline(rest)}</Text> : null}
            </View>
          );
        }
        return (
          <Text key={index} style={styles.paragraph}>
            {renderInline(lines.join(" "))}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  section: {
    gap: 4,
  },
  heading: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  paragraph: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 20,
  },
  bold: {
    color: COLORS.textPrimary,
    fontWeight: "600",
  },
  inlineCode: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    color: COLORS.emeraldText,
    backgroundColor: COLORS.elevated,
  },
});
