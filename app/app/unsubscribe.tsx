import { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { Body, Button, Card, Heading, Loading, Screen } from "../components/ui";

/** The "Stop these emails" link in the daily puzzle email. Works signed out. */
export default function Unsubscribe() {
  const { t: token } = useLocalSearchParams<{ t?: string }>();
  const { session } = useAuth();
  const router = useRouter();
  const [state, setState] = useState<"busy" | "done" | "bad">("busy");
  useEffect(() => {
    if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return setState("bad");
    supabase.rpc("unsubscribe_daily_email", { token }).then(({ data, error }) => setState(!error && data ? "done" : "bad"));
  }, [token]);
  if (state === "busy") return <Loading />;
  return (
    <Screen>
      <Card>
        <Heading>{state === "done" ? "You're unsubscribed" : "That link didn't work"}</Heading>
        <Body testID="unsubscribe-result">
          {state === "done"
            ? "We won't send the daily puzzle email anymore. You can turn it back on any time in Me → Notification settings."
            : "It may be old or cut off. You can turn the daily email off in Me → Notification settings."}
        </Body>
        <Button title={session ? "Back to the app" : "Sign in"} onPress={() => router.replace(session ? "/" : "/sign-in")} />
      </Card>
    </Screen>
  );
}
