import "react-native-url-polyfill/auto";
import { createClient } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { deviceId, deviceReady } from "./device";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY!;

// Every request says which device it's from (see device.ts).
async function fetchWithDevice(input: RequestInfo | URL, init?: RequestInit) {
  const id = deviceId ?? (await deviceReady);
  const headers = new Headers(init?.headers);
  headers.set("x-device-id", id);
  return fetch(input, { ...init, headers });
}

export const supabase = createClient(url, key, {
  global: { fetch: fetchWithDevice },
  auth: {
    // Web keeps the session in localStorage; phones use AsyncStorage.
    storage: Platform.OS === "web" ? undefined : AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
    // Apple/Google sign-in come back with a one-time code that this client swaps for a session.
    flowType: "pkce",
  },
});
