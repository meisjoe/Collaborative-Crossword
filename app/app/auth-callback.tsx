import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import { useAuth } from "../lib/auth";
import { Body, Button, Loading, Screen } from "../components/ui";

/** Where Apple/Google send people back to on the web. The sign-in client finishes it from the address. */
export default function AuthCallback() {
  const router = useRouter();
  const { session } = useAuth();
  const [error] = useState(() => {
    if (Platform.OS !== "web") return "";
    const params = new URLSearchParams(window.location.search + "&" + window.location.hash.slice(1));
    return params.get("error_description") ?? "";
  });

  useEffect(() => {
    if (session) router.replace("/");
  }, [session, router]);

  if (!error) return <Loading />;
  return (
    <Screen style={{ justifyContent: "center", maxWidth: 420 }}>
      <Body>Sign-in didn't finish: {error}</Body>
      <Button title="Back to sign in" onPress={() => router.replace("/sign-in")} />
    </Screen>
  );
}
