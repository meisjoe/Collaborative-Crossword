import { Alert, Platform } from "react-native";

/** Ask yes/no. Works on phones (native dialog) and the web (browser dialog). */
export function confirm(title: string, message: string, ok = "OK"): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: ok, style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}
