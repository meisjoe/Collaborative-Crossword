// Push notifications on phones (expo-notifications). The phone asks once for
// permission (from Me > Notifications), then hands its push token to the
// server, which sends notifications through Expo. Tapping one opens the
// screen it's about. The web app doesn't get pushes (settings still apply to
// the phone app).
import { useEffect } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { supabase } from "./supabase";

export const pushSupported = Platform.OS !== "web";
let currentToken: string | null = null;

if (pushSupported) {
  // Show notifications that arrive while the app is open, too.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

export type PushState = "unsupported" | "simulator" | "not-set-up" | "denied" | "undetermined" | "on";

export async function pushState(): Promise<PushState> {
  if (!pushSupported) return "unsupported";
  if (!Device.isDevice) return "simulator";
  if (!projectId()) return "not-set-up";
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted" ? "on" : status === "denied" ? "denied" : "undetermined";
}

const projectId = () =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;

/** Ask for permission (if needed) and register this phone. Returns the new state. */
export async function turnOnPush(ask = true): Promise<PushState> {
  const state = await pushState();
  if (state === "unsupported" || state === "simulator" || state === "not-set-up") return state;
  if (state !== "on") {
    if (!ask) return state;
    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== "granted") return status === "denied" ? "denied" : "undetermined";
  }
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", { name: "Crossword", importance: Notifications.AndroidImportance.DEFAULT });
  }
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: projectId()! });
  currentToken = token;
  await supabase.rpc("register_push_token", { token, platform: Platform.OS });
  return "on";
}

/** Before signing out: stop notifications to this phone. */
export async function forgetThisPhone() {
  if (currentToken) await supabase.rpc("unregister_push_token", { token: currentToken });
  currentToken = null;
}

/** Signed in: keep this phone registered (if allowed before), and open what a tapped notification is about. */
export function usePush(signedIn: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!pushSupported || !signedIn) return;
    turnOnPush(false).catch(() => {});
    const open = (r: Notifications.NotificationResponse | null) => {
      const url = r?.notification.request.content.data?.url;
      if (typeof url === "string" && url.startsWith("/")) router.push(url as never);
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [signedIn, router]);
}
