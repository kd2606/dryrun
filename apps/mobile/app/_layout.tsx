import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "@/components/AuthProvider";
import { COLORS } from "@/theme";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: COLORS.surface },
            headerTintColor: COLORS.textPrimary,
            headerTitleStyle: { fontWeight: "600", fontSize: 16 },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: COLORS.canvas },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="drill/[slug]"
            options={{
              title: "Spot-the-Bug",
              headerBackTitle: "Drills",
            }}
          />
          <Stack.Screen
            name="login"
            options={{
              title: "Sign In",
              presentation: "modal",
            }}
          />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
