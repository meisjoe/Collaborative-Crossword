import { useEffect, useState } from "react";
import { Switch, Text, View } from "react-native";
import { SAFE_COLORS, TEXT_SCALE, useAppearance, useTheme, type Appearance, type TextSize } from "../../lib/theme";
import { useRegions } from "../../lib/leaderboard";
import { useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { describeAllowance, useAllowance } from "../../lib/play";
import { useStaffRole } from "../../lib/admin";
import { Body, Button, Card, Chips, Heading, Screen } from "../../components/ui";
import { useOffline } from "../../lib/offline";
import { SignInMethods } from "../../components/SignInMethods";
import { MyStats } from "../../components/MyStats";
import { useSignOutHere } from "../../lib/signout";
import { confirm } from "../../lib/confirm";
import { friendlyError } from "../../lib/errors";

export default function Me() {
  const { profile, session } = useAuth();
  const { allowance } = useAllowance();
  const staffRole = useStaffRole();
  const router = useRouter();
  const { preference, setPreference, textSize, setTextSize, highContrast, setHighContrast, colorSafe, setColorSafe, scheme } = useAppearance();
  const t = useTheme();
  const regions = useRegions();
  const regionName = regions.find((r) => r.code === profile?.region)?.name;
  const [methods, setMethods] = useState<{ has_password: boolean; providers: string[] } | null>(null);
  useEffect(() => {
    if (session) supabase.rpc("my_sign_in_methods").then(({ data }) => setMethods(data));
  }, [session]);
  const off = useOffline();
  const [signOutNote, setSignOutNote] = useState("");

  const signOutHere = useSignOutHere();

  // Lost phone, shared computer: end every other session, stay signed in here.
  async function signOutOthers() {
    setSignOutNote("");
    const ok = await confirm(
      "Sign out of all other devices?",
      "You'll stay signed in here. Other phones, tablets and browsers will need to sign in again (within the hour). Anything they haven't synced stays saved on them.",
      "Sign out others",
    );
    if (!ok) return;
    const { error } = await supabase.auth.signOut({ scope: "others" });
    setSignOutNote(error ? friendlyError(error) : "Signed out of all your other devices.");
  }


  return (
    <Screen>
      {off.online && <MyStats />}
      {off.online && (
        <Card>
          <Heading>Puzzle archive</Heading>
          <Body muted style={{ fontSize: 14 }}>Puzzles you've finished and your favorites. Play any of them again for fun.</Body>
          <Button small kind="secondary" title="Open the archive" onPress={() => router.push("/archive")} testID="open-archive" />
        </Card>
      )}
      <Card>
        <Heading>Account</Heading>
        <Body testID="me-name">{profile?.display_name}</Body>
        <Body muted style={{ fontSize: 14 }} testID="me-email">{session?.user.email}</Body>
        <SignInMethods email={session?.user.email} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button small kind="secondary" title="Change name" onPress={() => router.push("/account?change=name")} testID="change-name" />
          <Button small kind="secondary" title="Change email" onPress={() => router.push("/account?change=email")} testID="change-email" />
          <Button small kind="secondary" title={methods && !methods.has_password ? "Set a password" : "Change password"} onPress={() => router.push("/account?change=password")} testID="change-password" />
          <Button small kind="secondary" title="Two-factor authentication" onPress={() => router.push("/two-factor")} testID="open-two-factor" />
        </View>
        <Body muted style={{ fontSize: 13 }}>Each change is confirmed with a code sent to your email.</Body>
        <Button small kind="secondary" title="Sign out of all other devices" onPress={signOutOthers} testID="sign-out-others" />
        {signOutNote ? <Body muted style={{ fontSize: 13 }} testID="sign-out-note">{signOutNote}</Body> : null}
      </Card>
      <Card>
        <Heading>Notifications</Heading>
        <Body muted style={{ fontSize: 14 }}>Chat, friends solving, new group puzzles and more. Choose what reaches your phone.</Body>
        <Button small kind="secondary" title="Notification settings" onPress={() => router.push("/notifications")} testID="open-notifications" />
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
        <Body style={{ fontWeight: "700", marginTop: 6 }}>Clue text size</Body>
        <Chips<TextSize>
          options={[
            { value: "normal", label: "Normal" },
            { value: "large", label: "Large" },
            { value: "larger", label: "Larger" },
            { value: "largest", label: "Largest" },
          ]}
          value={textSize}
          onChange={setTextSize}
          testID="text-size"
        />
        <View style={{ backgroundColor: t.selectedWord, borderRadius: 8, padding: 10 }} testID="text-size-sample">
          <Text style={{ color: t.text, fontSize: 16 * TEXT_SCALE[textSize] }}>
            <Text style={{ fontWeight: "700" }}>5A </Text>Tiny flash of fire
          </Text>
          <Text style={{ color: t.muted, fontSize: 12 * TEXT_SCALE[textSize] }}>Worth 6 pts</Text>
        </View>
        <Body muted style={{ fontSize: 14 }}>Makes the clue, hints and clue list bigger in puzzles.</Body>
        <SettingSwitch
          title="High contrast"
          detail="Black and white backgrounds, stronger lines and bolder colors."
          value={highContrast}
          onChange={setHighContrast}
          testID="high-contrast"
        />
        <SettingSwitch
          title="Color-blind-safe letter colors"
          detail="Players' letters use colors that stay easy to tell apart with color blindness. Only changes what you see."
          value={colorSafe}
          onChange={setColorSafe}
          testID="color-safe"
        />
        {colorSafe && (
          <View style={{ flexDirection: "row", gap: 6 }} testID="color-safe-sample" accessible accessibilityLabel="Sample of the color-blind-safe letter colors">
            {SAFE_COLORS[scheme].slice(0, 6).map((c, i) => (
              <Text key={c} style={{ color: c, fontSize: 22, fontWeight: "700" }}>
                {"COLORS"[i]}
              </Text>
            ))}
          </View>
        )}
      </Card>
      <Card>
        <Heading>Plan</Heading>
        <Body>{describeAllowance(allowance)}</Body>
        {!allowance?.subscribed && !allowance?.prize_until && <Button title="See options" onPress={() => router.push("/paywall")} />}
      </Card>
      <Card>
        <Heading>Ideas for the app</Heading>
        <Body muted style={{ fontSize: 14 }}>Suggest a feature, or back the ideas other players want most.</Body>
        <Button kind="secondary" title="Feature requests" onPress={() => router.push("/features")} testID="open-features" />
      </Card>
      <Card>
        <Heading>Help</Heading>
        <Body muted style={{ fontSize: 14 }}>Questions, problems or ideas? Write to us and we'll reply here.</Body>
        <Button kind="secondary" title="Contact support" onPress={() => router.push("/support")} testID="contact-support" />
      </Card>
      {staffRole && <Button title={staffRole === "admin" ? "Admin" : "Staff tools"} onPress={() => router.push("/admin")} testID="open-admin" />}
      <Button kind="secondary" title="Sign out" onPress={signOutHere} testID="sign-out" />
    </Screen>
  );
}

function SettingSwitch({ title, detail, value, onChange, testID }: { title: string; detail: string; value: boolean; onChange: (v: boolean) => void; testID: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 10, marginTop: 4, borderTopWidth: 1, borderColor: t.line }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Body style={{ fontWeight: "700" }}>{title}</Body>
        <Body muted style={{ fontSize: 14 }}>{detail}</Body>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: t.accent, false: t.line }}
        thumbColor="#fff"
        {...({ activeThumbColor: "#fff" } as object)}
        testID={testID}
        accessibilityLabel={title}
      />
    </View>
  );
}
