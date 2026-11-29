import { useState } from "react";
import { View } from "react-native";
import { friendlyError } from "../lib/errors";
import { Body, Button, ErrorText, Field } from "./ui";

/**
 * "We'll email you a code": send it, type it in, then onDone runs. `send` and
 * `check` do the actual work so this fits every flow (confirming it's you,
 * a new email address, a password reset).
 */
export function EmailCode({
  email,
  intro,
  send,
  check,
  onDone,
  sendLabel = "Email me a code",
  startSent = false,
  testID = "code",
}: {
  email: string;
  intro: string;
  send: () => Promise<void>;
  check: (code: string) => Promise<void>;
  onDone: () => Promise<void> | void;
  sendLabel?: string;
  /** The code was already sent by an earlier step. */
  startSent?: boolean;
  testID?: string;
}) {
  const [sent, setSent] = useState(startSent);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function doSend() {
    setError("");
    setBusy(true);
    try {
      await send();
      setSent(true);
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(false);
  }
  async function doCheck() {
    setError("");
    setBusy(true);
    try {
      await check(code);
      await onDone();
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(false);
  }

  return (
    <View style={{ gap: 10 }}>
      <Body>{sent ? `We sent a 6-digit code to ${email}. It works for 15 minutes.` : intro}</Body>
      {!sent ? (
        <Button title={sendLabel} onPress={doSend} busy={busy} testID={`${testID}-send`} />
      ) : (
        <>
          <Field
            label="Code"
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            placeholder="123456"
            testID={`${testID}-input`}
          />
          <Button title="Confirm" onPress={doCheck} busy={busy} disabled={code.length !== 6} testID={`${testID}-confirm`} />
          <Button small kind="secondary" title="Send a new code" onPress={doSend} disabled={busy} />
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
