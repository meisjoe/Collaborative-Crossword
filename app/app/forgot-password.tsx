import { useState } from "react";
import { useRouter } from "expo-router";
import { supabase } from "../lib/supabase";
import { allowChange, MIN_PASSWORD, passwordProblem } from "../lib/account";
import { EmailCode } from "../components/EmailCode";
import { TwoFactorPrompt } from "../components/TwoFactorPrompt";
import { needsSecondStep } from "../lib/twoFactor";
import { Body, Button, Card, ErrorText, Field, Heading, Screen, Title } from "../components/ui";

/** Forgot password: a code to your email, then choose a new password. */
export default function ForgotPassword() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [step, setStep] = useState<"email" | "code" | "second" | "password">("email");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setError("");
    const problem = passwordProblem(password, again);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await allowChange("password");
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      router.replace("/");
    } catch (e: any) {
      setError(e?.message ?? String(e));
    }
    setBusy(false);
  }

  return (
    <Screen style={{ justifyContent: "center", maxWidth: 480, width: "100%", alignSelf: "center" }}>
      <Title>Reset your password</Title>
      {step === "email" && (
        <Card>
          <Field label="Your account email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" testID="reset-email" />
          <Button title="Continue" onPress={() => setStep("code")} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())} testID="reset-continue" />
        </Card>
      )}
      {step === "code" && (
        <Card>
          <EmailCode
            email={email.trim()}
            intro={`We'll email a code to ${email.trim()} if there's an account with that address.`}
            send={async () => {
              const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
              if (error) throw error;
            }}
            check={async (code) => {
              const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code, type: "recovery" });
              if (error) throw error;
            }}
            onDone={async () => setStep((await needsSecondStep()) ? "second" : "password")}
            testID="reset-code"
          />
          <Button small kind="secondary" title="Use a different email" onPress={() => setStep("email")} />
        </Card>
      )}
      {step === "second" && (
        <Card>
          <TwoFactorPrompt onDone={() => setStep("password")} intro="Your account has two-factor on: enter the code from your authenticator app." />
        </Card>
      )}
      {step === "password" && (
        <Card>
          <Heading>Choose a new password</Heading>
          <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" testID="reset-password" />
          <Field label="New password again" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" testID="reset-password-again" />
          <Body muted style={{ fontSize: 14 }}>At least {MIN_PASSWORD} characters.</Body>
          <Button title="Save and sign in" onPress={save} busy={busy} disabled={!password} testID="reset-save" />
          <ErrorText>{error}</ErrorText>
        </Card>
      )}
      <Button small kind="secondary" title="Back to sign in" onPress={() => (supabase.auth.signOut({ scope: "local" }), router.replace("/sign-in"))} />
    </Screen>
  );
}
