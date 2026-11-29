import { useEffect } from "react";
import { Stack, useRouter, useSegments, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "../lib/auth";
import { ThemeProvider, useAppearance, useTheme } from "../lib/theme";
import { Loading } from "../components/ui";

// Remember where someone was headed (e.g. a friend link) while they sign in.
let pendingPath: string | null = null;

function Gate() {
  const { session, loading } = useAuth();
  const segments = useSegments();
  const pathname = usePathname();
  const router = useRouter();
  const t = useTheme();
  const { scheme } = useAppearance();

  useEffect(() => {
    if (loading) return;
    const onSignIn = segments[0] === "sign-in";
    const onReset = segments[0] === "forgot-password"; // works signed out; the code then signs you in
    if (!session && !onSignIn && !onReset) {
      if (pathname && pathname !== "/") pendingPath = pathname;
      router.replace("/sign-in");
    } else if (session && onSignIn) {
      const next = pendingPath ?? "/";
      pendingPath = null;
      router.replace(next as any);
    }
  }, [session, loading, segments, pathname, router]);

  if (loading) return <Loading />;

  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: "Home" }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        <Stack.Screen name="forgot-password" options={{ headerShown: false }} />
        <Stack.Screen name="account" options={{ title: "Account" }} />
        <Stack.Screen name="game/[id]" options={{ title: "" }} />
        <Stack.Screen name="group/[id]" options={{ title: "Group" }} />
        <Stack.Screen name="new-group" options={{ title: "New group", presentation: "modal" }} />
        <Stack.Screen name="paywall" options={{ title: "Keep solving", presentation: "modal" }} />
        <Stack.Screen name="region" options={{ title: "Your region", presentation: "modal" }} />
        <Stack.Screen name="f/[code]" options={{ title: "Friend link" }} />
        <Stack.Screen name="join/[code]" options={{ title: "Group invite" }} />
        <Stack.Screen name="support/index" options={{ title: "Support" }} />
        <Stack.Screen name="support/[id]" options={{ title: "Support" }} />
        <Stack.Screen name="admin/index" options={{ title: "Admin" }} />
        <Stack.Screen name="admin/support" options={{ title: "Support inbox" }} />
        <Stack.Screen name="admin/user/[id]" options={{ title: "Account" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
