import { useEffect, useState } from "react";
import { Platform } from "react-native";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import * as Crypto from "expo-crypto";
import * as AppleAuthentication from "expo-apple-authentication";
import { supabase } from "./supabase";

export type Provider = "apple" | "google";

/** Which of Apple / Google are switched on for this project (buttons only show for those). */
export function useSocialProviders() {
  const [on, setOn] = useState<Record<Provider, boolean>>({ apple: false, google: false });
  useEffect(() => {
    fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_KEY! } })
      .then((r) => r.json())
      .then((s) => setOn({ apple: !!s?.external?.apple, google: !!s?.external?.google }))
      .catch(() => {});
  }, []);
  return on;
}

/** Where Apple/Google send people back to after signing in. */
export const callbackUrl = () =>
  Platform.OS === "web" ? `${window.location.origin}/auth-callback` : Linking.createURL("auth-callback");

export async function signInWith(provider: Provider) {
  // iPhone: Apple's own sign-in sheet (Face ID), as Apple prefers.
  if (provider === "apple" && Platform.OS === "ios") return signInWithAppleSheet();

  if (Platform.OS === "web") {
    // The page goes to Apple/Google and comes back to /auth-callback.
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: callbackUrl() } });
    if (error) throw error;
    return;
  }

  // Android (and Google on iPhone): a secure browser window, then back to the app.
  const redirectTo = callbackUrl();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error) throw error;
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== "success") return; // closed the window
  const { queryParams } = Linking.parse(result.url);
  if (queryParams?.error_description) throw new Error(String(queryParams.error_description));
  if (!queryParams?.code) throw new Error("Sign-in didn't finish. Please try again.");
  const { error: e2 } = await supabase.auth.exchangeCodeForSession(String(queryParams.code));
  if (e2) throw e2;
}

async function signInWithAppleSheet() {
  const raw = Crypto.randomUUID();
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw);
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: hashed,
    });
  } catch (e: any) {
    if (e?.code === "ERR_REQUEST_CANCELED") return;
    throw e;
  }
  if (!credential.identityToken) throw new Error("Apple didn't finish signing in. Please try again.");
  const { error } = await supabase.auth.signInWithIdToken({ provider: "apple", token: credential.identityToken, nonce: raw });
  if (error) throw error;
  // Apple shares the name only on the first sign-in, and only here.
  const name = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(" ");
  if (name) await supabase.rpc("set_first_name", { new_name: name }); // fails quietly for existing accounts
}

export async function appleSheetAvailable() {
  return Platform.OS === "ios" && (await AppleAuthentication.isAvailableAsync());
}
