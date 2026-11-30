// The wide-web layout ("shell"): a top bar with an account menu and a left
// sidebar with your solo puzzle and groups, instead of the bottom tabs. Only
// in a browser window at least SHELL_MIN wide, and only when signed in;
// phones and narrow windows get the bottom menu (components/PhoneNav).
import { Platform, useWindowDimensions } from "react-native";
import { useAuth } from "./auth";
import { usePathname } from "expo-router";
import { PHONE_NAV, PHONE_NAV_HANDLE, isTucked } from "../components/PhoneNav";

export const SHELL_MIN = 1024;
export const SIDEBAR = 272;
export const TOPBAR = 56;

export function useShell() {
  const { width, height } = useWindowDimensions();
  const { session, secondStep } = useAuth();
  const path = usePathname();
  const shell = Platform.OS === "web" && width >= SHELL_MIN && !!session && !secondStep;
  return {
    shell,
    // The room a screen actually has, beside the sidebar and under the top bar.
    width: shell ? width - SIDEBAR : width,
    // (Phones and narrow windows: less the bottom menu.)
    height: shell ? height - TOPBAR : session && !secondStep ? height - (isTucked(path) ? PHONE_NAV_HANDLE : PHONE_NAV) : height,
  };
}
