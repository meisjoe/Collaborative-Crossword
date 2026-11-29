import { useState } from "react";
import { View } from "react-native";
import { friendlyError } from "../lib/errors";
import { redeemRecoveryCode, verifyAppCode } from "../lib/twoFactor";
import { Body, Button, ErrorText, Field, Heading } from "./ui";

/** "Enter the code from your authenticator app", or a recovery code if the phone is lost. */
export function TwoFactorPrompt({ onDone, intro }: { onDone: () => Promise<void> | void; intro?: string }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovered, setRecovered] = useState(false);

  async function submit() {
    setError("");
    setBusy(true);
    try {
      if (recovery) {
        await redeemRecoveryCode(code);
        setRecovered(true);
      } else {
        await verifyAppCode(code);
      }
      await onDone();
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(false);
  }

  if (recovered) {
    return (
      <View style={{ gap: 10 }}>
        <Body>Recovery code accepted. Two-factor is now off. Turn it back on with your new phone in Me → Two-factor authentication.</Body>
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }} testID="two-factor-prompt">
      <Heading>Two-factor authentication</Heading>
      <Body>
        {recovery
          ? "Enter one of the recovery codes you saved when you turned on two-factor. Using one turns two-factor off so you can set it up again."
          : intro ?? "Enter the 6-digit code from your authenticator app."}
      </Body>
      <Field
        label={recovery ? "Recovery code" : "App code"}
        value={code}
        onChangeText={(v) => setCode(recovery ? v.toUpperCase().slice(0, 12) : v.replace(/\D/g, "").slice(0, 6))}
        keyboardType={recovery ? "default" : "number-pad"}
        autoCapitalize="characters"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        placeholder={recovery ? "ABCDE-23456" : "123456"}
        testID={recovery ? "recovery-code-input" : "app-code-input"}
      />
      <Button title="Continue" onPress={submit} busy={busy} disabled={recovery ? code.replace(/\W/g, "").length < 10 : code.length !== 6} testID="two-factor-submit" />
      <ErrorText>{error}</ErrorText>
      <Button
        small
        kind="secondary"
        title={recovery ? "Use my authenticator app" : "Lost your phone? Use a recovery code"}
        onPress={() => (setRecovery(!recovery), setCode(""), setError(""))}
        testID="toggle-recovery"
      />
    </View>
  );
}
