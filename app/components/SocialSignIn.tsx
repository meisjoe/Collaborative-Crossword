import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as AppleAuthentication from "expo-apple-authentication";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { appleSheetAvailable, signInWith, useSocialProviders, type Provider } from "../lib/social";
import { ErrorText } from "./ui";

/** "Continue with Apple / Google". Hidden for providers that aren't set up. */
export function SocialSignIn() {
  const t = useTheme();
  const on = useSocialProviders();
  const [nativeApple, setNativeApple] = useState(false);
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    appleSheetAvailable().then(setNativeApple);
  }, []);

  async function go(p: Provider) {
    setError("");
    setBusy(p);
    try {
      await signInWith(p);
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(null);
  }

  if (!on.apple && !on.google) return null;

  const button = (p: Provider, label: string, icon: keyof typeof Ionicons.glyphMap, dark: boolean) => (
    <Pressable
      key={p}
      accessibilityRole="button"
      onPress={() => go(p)}
      disabled={!!busy}
      testID={`continue-${p}`}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        height: 48,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: dark ? "#000" : t.line,
        backgroundColor: dark ? "#000" : "#fff",
        opacity: busy && busy !== p ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      <Ionicons name={icon} size={20} color={dark ? "#fff" : "#1f1f1f"} />
      <Text style={{ color: dark ? "#fff" : "#1f1f1f", fontSize: 16, fontWeight: "600" }}>{busy === p ? "Opening…" : label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 10 }} testID="social-sign-in">
      {on.apple &&
        (nativeApple && Platform.OS === "ios" ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={10}
            style={{ height: 48 }}
            onPress={() => go("apple")}
          />
        ) : (
          button("apple", "Continue with Apple", "logo-apple", true)
        ))}
      {on.google && button("google", "Continue with Google", "logo-google", false)}
      <ErrorText>{error}</ErrorText>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
        <Text style={{ color: t.muted }}>or use your email</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: t.line }} />
      </View>
    </View>
  );
}
