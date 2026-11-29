import { useEffect, useState } from "react";
import { useAppearance, type Appearance } from "../../lib/theme";
import { useRegions } from "../../lib/leaderboard";
import { useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { friendlyError } from "../../lib/errors";
import { NO_LINKS_IN_NAMES, containsLink } from "../../lib/safety";
import { describeAllowance, useAllowance } from "../../lib/play";
import { useIsAdmin } from "../../lib/admin";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Screen } from "../../components/ui";

export default function Me() {
  const { profile, session, refreshProfile } = useAuth();
  const { allowance } = useAllowance();
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const [name, setName] = useState(profile?.display_name ?? "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const { preference, setPreference } = useAppearance();
  const regions = useRegions();
  const regionName = regions.find((r) => r.code === profile?.region)?.name;

  useEffect(() => setName(profile?.display_name ?? ""), [profile]);

  async function save() {
    setError("");
    if (containsLink(name)) return setError(NO_LINKS_IN_NAMES);
    const { error } = await supabase.from("profiles").update({ display_name: name.trim() }).eq("id", profile!.id);
    if (error) return setError(friendlyError(error));
    setSaved(true);
    refreshProfile();
  }

  return (
    <Screen>
      <Card>
        <Heading>Profile</Heading>
        <Field label="Display name" value={name} onChangeText={(v) => (setName(v), setSaved(false))} />
        <Button kind="secondary" title={saved ? "Saved" : "Save"} onPress={save} disabled={!name.trim() || name === profile?.display_name} />
        <ErrorText>{error}</ErrorText>
        <Body muted style={{ fontSize: 14 }}>{session?.user.email}</Body>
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
