import { Platform } from "react-native";

export const COLORS = {
  canvas: "#09090B",
  surface: "#111114",
  elevated: "#18181B",
  line: "#27272A",
  lineStrong: "#3F3F46",
  textPrimary: "#F4F4F5",
  textSecondary: "#A1A1AA",
  textMuted: "#71717A",
  emerald: "#10B981",
  emeraldSoft: "rgba(16, 185, 129, 0.14)",
  emeraldBorder: "rgba(16, 185, 129, 0.42)",
  emeraldText: "#6EE7B7",
  amber: "#F59E0B",
  amberSoft: "rgba(245, 158, 11, 0.14)",
  amberBorder: "rgba(245, 158, 11, 0.42)",
  amberText: "#FCD34D",
  rose: "#F43F5E",
  roseSoft: "rgba(244, 63, 94, 0.14)",
  roseBorder: "rgba(244, 63, 94, 0.42)",
  roseText: "#FDA4AF",
} as const;

export const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});
