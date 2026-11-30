import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import { useAuth } from "../lib/auth";
import { friendlyError } from "../lib/errors";
import { Body, Button, Loading, Screen } from "../components/ui";

/** Where Apple/Google send people back to on the web. The sign-in client finishes it from the address. */
export default function AuthCallback() {
  const router = useRouter();
  const { session } = useAuth();
  const [{ error, linked }] = useState(() => {
    if (Platform.OS !== "web") return { error: "", linked: "" };
    const params = new URLSearchParams(window.location.search + "&" + window.location.hash.slice(1));
    return { error: params.get("error_description") ?? "", linked: params.get("linked") ?? "" };
  });

  // Back from connecting Google/Apple to an account: return to Me.
  useEffect(() => {
    if (session && !error) router.replace(linked ? "/me" : "/");
  }, [session, error, linked, router]);

  if (!error) return <Loading />;
  return (
    <Screen style={{ justifyContent: "center", maxWidth: 420 }}>
      <Body testID="callback-error">
        {linked ? `Couldn't connect ${linked === "google" ? "Google" : "Apple"}: ` : "Sign-in didn't finish: "}
        {friendlyError(error)}
      </Body>
      {session ? (
        <Button title="Back" onPress={() => router.replace("/me")} />
      ) : (
        <Button title="Back to sign in" onPress={() => router.replace("/sign-in")} />
      )}
    </Screen>
  );
}
