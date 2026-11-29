import { useEffect, useState } from "react";
import { View } from "react-native";
import { useAppearance, type Appearance } from "../../lib/theme";
import { useRegions } from "../../lib/leaderboard";
import { useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { describeAllowance, useAllowance } from "../../lib/play";
import { useIsAdmin } from "../../lib/admin";
import { Body, Button, Card, Chips, Heading, Screen } from "../../components/ui";

export default function Me() {
  const { profile, session } = useAuth();
  const { allowance } = useAllowance();
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const { preference, setPreference } = useAppearance();
  const regions = useRegions();
  const regionName = regions.find((r) => r.code === profile?.region)?.name;
  const [methods, setMethods] = useState<{ has_password: boolean; providers: string[] } | null>(null);
  useEffect(() => {
    if (session) supabase.rpc("my_sign_in_methods").then(({ data }) => setMethods(data));
  }, [session]);
  const linked = (methods?.providers ?? []).filter((p) => p === "google" || p === "apple").map((p) => (p === "google" ? "Google" : "Apple"));

  return (
    <Screen>
      <Card>
        <Heading>Account</Heading>
        <Body testID="me-name">{profile?.display_name}</Body>
        <Body muted style={{ fontSize: 14 }} testID="me-email">{session?.user.email}</Body>
        {linked.length > 0 && <Body muted style={{ fontSize: 14 }}>Also signs in with {linked.join(" and ")}</Body>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button small kind="secondary" title="Change name" onPress={() => router.push("/account?change=name")} testID="change-name" />
          <Button small kind="secondary" title="Change email" onPress={() => router.push("/account?change=email")} testID="change-email" />
          <Button small kind="secondary" title={methods && !methods.has_password ? "Set a password" : "Change password"} onPress={() => router.push("/account?change=password")} testID="change-password" />
          <Button small kind="secondary" title="Two-factor authentication" onPress={() => router.push("/two-factor")} testID="open-two-factor" />
        </View>
        <Body muted style={{ fontSize: 13 }}>Each change is confirmed with a code sent to your email.</Body>
      </Card>
      <Card>
        <Heading>Region</Heading>
        <Body>{regionName ?? "Setting up..."}</Body>
        <Body muted style={{ fontSize: 14 }}>From your device's time zone ({profile?.time_zone}).</Body>
        <Button small kind="secondary" title="How regions work" onPress={() => router.push("/region")} />
      </Card>
      <Card>
        <Heading>Appearance</Heading>
        <Chips<Appearance>
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          value={preference}
          onChange={setPreference}
        />
        <Body muted style={{ fontSize: 14 }}>System follows your device's light or dark setting.</Body>
      </Card>
      <Card>
        <Heading>Plan</Heading>
        <Body>{describeAllowance(allowance)}</Body>
        {!allowance?.subscribed && !allowance?.prize_until && <Button title="See options" onPress={() => router.push("/paywall")} />}
      </Card>
      <Card>
        <Heading>Help</Heading>
        <Body muted style={{ fontSize: 14 }}>Questions, problems or ideas? Write to us and we'll reply here.</Body>
        <Button kind="secondary" title="Contact support" onPress={() => router.push("/support")} testID="contact-support" />
      </Card>
      {isAdmin && <Button title="Admin" onPress={() => router.push("/admin")} testID="open-admin" />}
      <Button kind="secondary" title="Sign out" onPress={() => supabase.auth.signOut()} />
    </Screen>
  );
}
