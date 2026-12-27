import { Platform, Share } from "react-native";
import * as Linking from "expo-linking";
import * as Clipboard from "expo-clipboard";

// Links people share. On the web they point at this site. In the phone apps
// they currently use the app's own scheme (crossword://...); before launch
// these should become https links on your domain ("universal links") so they
// open the app if installed and the website otherwise.
export function shareableLink(path: string) {
  if (Platform.OS === "web" && typeof window !== "undefined") return `${window.location.origin}${webBase}${path}`;
  return Linking.createURL(path);
}

export async function shareLink(message: string, url: string) {
  if (Platform.OS === "web") {
    const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
    if (nav?.share) {
      try {
        await nav.share({ text: message, url });
        return "shared";
      } catch {
        /* fall through to copying */
      }
    }
    await Clipboard.setStringAsync(url);
    return "copied";
  }
  await Share.share({ message: `${message} ${url}` });
  return "shared";
}

/** The path the web app is served under (e.g. "/Collaborative-Crossword" on GitHub Pages); "" at the site root. */
export const webBase = (process.env.EXPO_PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
