import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "@/theme";

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: COLORS.surface },
        headerTintColor: COLORS.textPrimary,
        headerTitleStyle: { fontWeight: "600", fontSize: 16 },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: COLORS.canvas },
        tabBarStyle: {
          backgroundColor: COLORS.surface,
          borderTopColor: COLORS.line,
          borderTopWidth: 1,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarActiveTintColor: COLORS.emerald,
        tabBarInactiveTintColor: COLORS.textMuted,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "600",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Drills",
          headerTitle: "DryRun Drills",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="code-slash-outline"
              color={typeof color === "string" ? color : COLORS.textMuted}
              size={size}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="viva"
        options={{
          title: "Viva",
          headerTitle: "Viva Defense",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="mic-outline"
              color={typeof color === "string" ? color : COLORS.textMuted}
              size={size}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="proofs"
        options={{
          title: "Proofs",
          headerTitle: "Proof Cards",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="shield-checkmark-outline"
              color={typeof color === "string" ? color : COLORS.textMuted}
              size={size}
            />
          ),
        }}
      />
    </Tabs>
  );
}
