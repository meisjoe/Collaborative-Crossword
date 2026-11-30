import { useEffect, useState } from "react";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { NO_LINKS_IN_NAMES, containsLink } from "../lib/safety";
import { allowChange, confirmCode, MIN_PASSWORD, passwordProblem, sendCode } from "../lib/account";
import { shortDate } from "../lib/admin";
import { EmailCode } from "../components/EmailCode";
import { TwoFactorPrompt } from "../components/TwoFactorPrompt";
import { needsSecondStep } from "../lib/twoFactor";
import { Body, Button, Card, ErrorText, Field, Heading, Loading, Screen } from "../components/ui";
import { Text } from "react-native";

type Change = "name" | "email" | "password";
const TITLES: Record<Change, string> = { name: "Change display name", email: "Change email", password: "Change password" };

/**
 * Change display name, email or password. Each one: type the new value, then
 * confirm with a code emailed to your current address. A new email address
 * gets its own code too.
 */
export default function Account() {
  const { change = "name" } = useLocalSearchParams<{ change: Change }>();
  const { session, profile, refreshProfile } = useAuth();
  const t = useTheme();
  const router = useRouter();
  const email = session?.user.email ?? "";
  const [step, setStep] = useState<"edit" | "confirm" | "second" | "new-email" | "done">("edit");
  const [value, setValue] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [nextNameChange, setNextNameChange] = useState<string | null | undefined>(undefined);
  const [hasPassword, setHasPassword] = useState(true);
  useEffect(() => {
    supabase.rpc("my_sign_in_methods").then(({ data }) => data && setHasPassword(data.has_password));
  }, []);
  const [saving, setSaving] = useState(false);
  const [everyDays, setEveryDays] = useState(0); // 0 = no waiting period between name changes

  useEffect(() => {
    if (change !== "name") return setNextNameChange(null);
    supabase.rpc("my_name_change_info").then(({ data }) => {
      setNextNameChange(data?.next_change_at ?? null);
      setEveryDays(data?.every_days ?? 0);
    });
  }, [change]);

  // (The profile reloads after the code, so it may be briefly missing mid-change.)
  if (!session || nextNameChange === undefined || (!profile && step === "edit")) return <Loading />;

  async function next() {
    setError("");
    if (change === "name") {
      if (!value.trim()) return setError("Enter a name.");
      if (value.trim() === profile?.display_name) return setError("That's your name already.");
      if (containsLink(value)) return setError(NO_LINKS_IN_NAMES);
      // A name change needs no emailed code: it's saved straight away.
      setSaving(true);
      try {
        await apply();
      } catch (e) {
        setError(friendlyError(e));
      } finally {
        setSaving(false);
      }
      return;
    } else if (change === "email") {
      if (!/^\S+@\S+\.\S+$/.test(value.trim())) return setError("Enter a valid email address.");
      if (value.trim().toLowerCase() === email.toLowerCase()) return setError("That's your email already.");
    } else {
      const problem = passwordProblem(value, again);
      if (problem) return setError(problem);
    }
    setStep("confirm");
  }

  // After the emailed code: accounts with two-factor also need the app code.
  async function afterEmailCode() {
    if (await needsSecondStep()) setStep("second");
    else await apply();
  }

  // After the code to the current address is confirmed.
  async function apply() {
    if (change === "name") {
      const { error } = await supabase.rpc("change_display_name", { new_name: value.trim() });
      if (error) throw error;
      await refreshProfile();
      setStep("done");
    } else if (change === "password") {
      await allowChange("password");
      const { error } = await supabase.auth.updateUser({ password: value });
      if (error) throw error;
      setStep("done");
    } else {
      await allowChange("email");
      const { error } = await supabase.auth.updateUser({ email: value.trim() });
      if (error) throw error;
      setStep("new-email");
    }
  }

  const done =
    change === "name"
      ? `Your name is now ${profile?.display_name ?? value.trim()}.${everyDays ? ` You can change it again in ${everyDays} days.` : ""}`
      : change === "email"
        ? `Your email is now ${email}. Use it to sign in from now on.`
        : hasPassword
          ? "Your password is changed. Use the new one next time you sign in."
          : "Your password is set. You can now also sign in with your email and password.";

  return (
    <Screen>
      <Stack.Screen options={{ title: change === "password" && !hasPassword ? "Set a password" : TITLES[change] }} />
      {step === "done" ? (
        <Card>
          <Body testID="account-done">{done}</Body>
          <Button title="Back" onPress={() => router.back()} />
        </Card>
      ) : step === "new-email" ? (
        <Card>
          <Heading>Now confirm the new address</Heading>
          <EmailCode
            email={value.trim()}
            intro=""
            send={async () => {
              // Still within 10 minutes of confirming: ask again for a fresh code.
              await allowChange("email");
              const { error } = await supabase.auth.updateUser({ email: value.trim() });
              if (error) throw error;
            }}
            check={async (code) => {
              const { error } = await supabase.auth.verifyOtp({ email: value.trim(), token: code, type: "email_change" });
              if (error) throw error;
            }}
            onDone={async () => {
              await supabase.auth.refreshSession();
              setStep("done");
            }}
            startSent
            testID="new-email-code"
          />
        </Card>
      ) : step === "second" ? (
        <Card>
          <TwoFactorPrompt onDone={apply} intro="Your account has two-factor on: enter the code from your authenticator app to finish." />
        </Card>
      ) : step === "confirm" ? (
        <Card>
          <Heading>Confirm it's you</Heading>
          <EmailCode
            email={email}
            intro={`To keep your account safe, we'll email a code to ${email}.`}
            send={() => sendCode(email)}
            check={(code) => confirmCode(email, code)}
            onDone={afterEmailCode}
            testID="confirm-code"
          />
          <Button small kind="secondary" title="Go back" onPress={() => setStep("edit")} />
        </Card>
      ) : (
        <Card>
          {change === "name" && (
            <>
              <Body>
                Your name now: <Text style={{ fontWeight: "700" }}>{profile?.display_name}</Text>
              </Body>
              {nextNameChange ? (
                <Body testID="name-too-soon">
                  You can change your name once every {everyDays} days. Next change: {shortDate(nextNameChange)}.
                </Body>
              ) : (
                <>
                  <Field label="New display name" value={value} onChangeText={setValue} maxLength={40} autoComplete="nickname" testID="new-name" />
                  <Body muted style={{ fontSize: 14 }}>
                    This is what friends see. It doesn't have to be unique: you sign in with your email.{everyDays ? ` You can change it once every ${everyDays} days.` : ""}
                  </Body>
                </>
              )}
            </>
          )}
          {change === "email" && (
            <>
              <Body>
                Your email now: <Text style={{ fontWeight: "700" }}>{email}</Text>
              </Body>
              <Field label="New email" value={value} onChangeText={setValue} autoCapitalize="none" keyboardType="email-address" autoComplete="email" testID="new-email" />
              <Body muted style={{ fontSize: 14 }}>We'll email a code to your current address, then one to the new address. You'll sign in with the new one.</Body>
            </>
          )}
          {change === "password" && (
            <>
              <Field label="New password" value={value} onChangeText={setValue} secureTextEntry autoComplete="new-password" testID="new-password" />
              <Field label="New password again" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" testID="new-password-again" />
              <Body muted style={{ fontSize: 14 }}>At least {MIN_PASSWORD} characters. We'll email a code to confirm it's you.</Body>
            </>
          )}
          {!(change === "name" && nextNameChange) && <Button title={change === "name" ? "Save" : "Continue"} onPress={next} disabled={!value} busy={saving} testID="account-continue" />}
          <ErrorText>{error}</ErrorText>
        </Card>
      )}
      <Body muted style={{ fontSize: 13, color: t.muted }}>Didn't get a code? Check your spam folder, or send a new one.</Body>
    </Screen>
  );
}
