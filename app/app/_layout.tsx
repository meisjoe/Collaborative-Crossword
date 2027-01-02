import { useEffect } from "react";
import { Stack, useRouter, useSegments, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "../lib/auth";
import { ThemeProvider, useAppearance, useTheme } from "../lib/theme";
import { Body, Button, Card, Loading, Screen } from "../components/ui";
import { TwoFactorPrompt } from "../components/TwoFactorPrompt";
import { supabase } from "../lib/supabase";
import { OfflineProvider } from "../lib/offline";
import { UnreadProvider } from "../lib/unread";
import { usePush } from "../lib/push";
import { useShell } from "../lib/shell";
import { WebShell } from "../components/WebShell";
import { Platform, View } from "react-native";
import { PhoneNav } from "../components/PhoneNav";

// Phone browsers: size the app to the part of the screen that's actually
// visible (iPhone Safari's address bar otherwise covers the bottom menu), and
// let it reach the screen edges so the menu can sit just above the home bar.
if (Platform.OS === "web" && typeof document !== "undefined") {
  const meta = document.querySelector('meta[name="viewport"]');
  if (meta && !/viewport-fit/.test(meta.getAttribute("content") ?? "")) meta.setAttribute("content", `${meta.getAttribute("content")}, viewport-fit=cover`);
  const style = document.createElement("style");
  style.textContent = "@supports (height: 100dvh) { html, body, #root { height: 100dvh !important; min-height: 0 !important; } }";
  document.head.appendChild(style);
}

// Web: keep the app itself cached so a closed tab can reopen without a
// connection (the puzzles are kept by the offline store). Not in development,
// where the bundle changes on every save.
if (Platform.OS === "web" && !__DEV__ && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  // Under the site's base path (e.g. /Collaborative-Crossword on GitHub Pages).
  const base = (process.env.EXPO_PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
  const register = () => navigator.serviceWorker.register(`${base}/sw.js`, { scope: `${base}/` }).catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
}

// Remember where someone was headed (e.g. a friend link) while they sign in.
let pendingPath: string | null = null;

function Gate() {
  const { session, loading, secondStep } = useAuth();
  const segments = useSegments();
  const pathname = usePathname();
  const router = useRouter();
  const t = useTheme();
  const { scheme } = useAppearance();
  usePush(!!session && !secondStep);
  const { shell } = useShell();

  useEffect(() => {
    if (loading) return;
    const onSignIn = segments[0] === "sign-in";
    const onReset = segments[0] === "forgot-password"; // works signed out; the code then signs you in
    const onCallback = segments[0] === "auth-callback"; // back from Apple/Google, finishing sign-in
    const onUnsubscribe = segments[0] === "unsubscribe"; // the link in the daily email works signed out
    if (!session && !onSignIn && !onReset && !onCallback && !onUnsubscribe) {
      if (pathname && pathname !== "/") pendingPath = pathname;
      router.replace("/sign-in");
    } else if (session && onSignIn) {
      const next = pendingPath ?? "/";
      pendingPath = null;
      router.replace(next as any);
    }
  }, [session, loading, segments, pathname, router]);

  if (loading) return <Loading />;

  // Signed in, waiting for the authenticator-app code. (The account and
  // password-reset screens ask for it in their own steps.)
  if (session && secondStep && !["account", "forgot-password"].includes(segments[0] as string)) {
    return (
      <Screen style={{ justifyContent: "center", maxWidth: 480, width: "100%", alignSelf: "center" }}>
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        <Card>
          <TwoFactorPrompt onDone={() => {}} />
        </Card>
        <Card>
          <Body muted style={{ fontSize: 14 }}>Not your account, or can't get a code right now? Sign out and come back later.</Body>
          <Button kind="secondary" title="Sign out" onPress={() => supabase.auth.signOut({ scope: "local" })} testID="two-factor-sign-out" />
        </Card>
      </Screen>
    );
  }

  const stack = (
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
      <Stack.Screen name="auth-callback" options={{ headerShown: false }} />
      <Stack.Screen name="account" options={{ title: "Account" }} />
      <Stack.Screen name="two-factor" options={{ title: "Two-factor authentication" }} />
      <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
      <Stack.Screen name="game/[id]" options={{ title: "" }} />
      <Stack.Screen name="letters/[id]" options={{ title: "Letter Set" }} />
      <Stack.Screen name="group/[id]/index" options={{ title: "Group" }} />
      <Stack.Screen name="group/[id]/settings" options={{ title: "Group settings" }} />
      <Stack.Screen name="new-group" options={{ title: "New group", presentation: "modal" }} />
      <Stack.Screen name="paywall" options={{ title: "Keep solving", presentation: "modal" }} />
      <Stack.Screen name="region" options={{ title: "Your region", presentation: "modal" }} />
      <Stack.Screen name="f/[code]" options={{ title: "Friend link" }} />
      <Stack.Screen name="join/[code]" options={{ title: "Group invite" }} />
      <Stack.Screen name="support/index" options={{ title: "Support" }} />
      <Stack.Screen name="support/[id]" options={{ title: "Support" }} />
      <Stack.Screen name="admin/index" options={{ title: "Admin" }} />
      <Stack.Screen name="admin/support" options={{ title: "Support inbox" }} />
      <Stack.Screen name="admin/clues" options={{ title: "Clues" }} />
      <Stack.Screen name="admin/words" options={{ title: "Excluded words" }} />
      <Stack.Screen name="admin/reports" options={{ title: "Chat reports" }} />
      <Stack.Screen name="admin/features" options={{ title: "Feature requests" }} />
      <Stack.Screen name="features" options={{ title: "Feature requests" }} />
      <Stack.Screen name="unsubscribe" options={{ title: "Daily puzzle email" }} />
      <Stack.Screen name="archive" options={{ title: "Puzzle archive" }} />
      <Stack.Screen name="watch/[id]" options={{ title: "Watch the solve" }} />
      <Stack.Screen name="daily" options={{ title: "Daily puzzle" }} />
      <Stack.Screen name="weekly" options={{ title: "Sunday puzzles" }} />
      <Stack.Screen name="race/[id]" options={{ title: "Race" }} />
      <Stack.Screen name="admin/user/[id]" options={{ title: "Account" }} />
    </Stack>
  );
  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {/* Wide browser windows: top bar and sidebar around every screen. */}
      {shell ? (
        <WebShell>{stack}</WebShell>
      ) : session && !["sign-in", "forgot-password", "auth-callback"].includes(segments[0] as string) ? (
        // Phones and narrow windows: the bottom menu under every page.
        <View style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>{stack}</View>
          <PhoneNav />
        </View>
      ) : (
        stack
      )}
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <OfflineProvider>
            <UnreadProvider>
              <Gate />
            </UnreadProvider>
          </OfflineProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
