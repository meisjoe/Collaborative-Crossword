// The wide-web layout ("shell"): a top bar with an account menu and a left
// sidebar with your solo puzzle and groups, instead of the bottom tabs. Only
// in a browser window at least SHELL_MIN wide, and only when signed in;
// phones and narrow windows keep the tabs.
import { Platform, useWindowDimensions } from "react-native";
import { useAuth } from "./auth";

export const SHELL_MIN = 1024;
export const SIDEBAR = 272;
export const TOPBAR = 56;

export function useShell() {
  const { width, height } = useWindowDimensions();
  const { session, secondStep } = useAuth();
  const shell = Platform.OS === "web" && width >= SHELL_MIN && !!session && !secondStep;
  return {
    shell,
    // The room a screen actually has, beside the sidebar and under the top bar.
    width: shell ? width - SIDEBAR : width,
    height: shell ? height - TOPBAR : height,
  };
}
