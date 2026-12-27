import { webBase } from "./links";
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
  Platform.OS === "web" ? `${window.location.origin}${webBase}/auth-callback` : Linking.createURL("auth-callback");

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

// ---------------------------------------------------------------- linking

/**
 * Add Google or Apple as another way into the signed-in account. Afterwards
 * either one (or email) signs into the same account, whatever email Google or
 * Apple shares. Web: the page goes to Google/Apple and back to /auth-callback.
 */
export async function linkWith(provider: Provider) {
  if (provider === "apple" && Platform.OS === "ios") {
    const raw = Crypto.randomUUID();
    const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw);
    let credential: AppleAuthentication.AppleAuthenticationCredential;
    try {
      credential = await AppleAuthentication.signInAsync({ requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL], nonce: hashed });
    } catch (e: any) {
      if (e?.code === "ERR_REQUEST_CANCELED") return;
      throw e;
    }
    if (!credential.identityToken) throw new Error("Apple didn't finish. Please try again.");
    const { error } = await supabase.auth.linkIdentity({ provider: "apple", token: credential.identityToken, nonce: raw });
    if (error) throw error;
    return;
  }
  const redirectTo = `${callbackUrl()}${callbackUrl().includes("?") ? "&" : "?"}linked=${provider}`;
  if (Platform.OS === "web") {
    const { error } = await supabase.auth.linkIdentity({ provider, options: { redirectTo } });
    if (error) throw error;
    return;
  }
  const { data, error } = await supabase.auth.linkIdentity({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error) throw error;
  const result = await WebBrowser.openAuthSessionAsync(data.url!, redirectTo);
  if (result.type !== "success") return;
  const { queryParams } = Linking.parse(result.url);
  if (queryParams?.error_description) throw new Error(String(queryParams.error_description));
  if (queryParams?.code) {
    const { error: e2 } = await supabase.auth.exchangeCodeForSession(String(queryParams.code));
    if (e2) throw e2;
  }
}

/** Which of Google / Apple are connected to this account, and whether one can be removed. */
export async function linkedProviders() {
  const { data } = await supabase.auth.getUserIdentities();
  const ids = data?.identities ?? [];
  return {
    google: ids.find((i) => i.provider === "google") ?? null,
    apple: ids.find((i) => i.provider === "apple") ?? null,
    // The last way in can't be removed.
    canRemove: ids.length > 1,
  };
}

export async function unlink(provider: Provider) {
  const linked = await linkedProviders();
  const identity = linked[provider];
  if (!identity) return;
  if (!linked.canRemove) throw new Error("This is the only way into your account, so it can't be removed.");
  const { error } = await supabase.auth.unlinkIdentity(identity);
  if (error) throw error;
}
