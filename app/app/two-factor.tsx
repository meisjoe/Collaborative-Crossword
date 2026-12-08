import { useCallback, useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import { SvgXml } from "react-native-svg";
import * as Clipboard from "expo-clipboard";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { confirm } from "../lib/confirm";
import { securityStatus, type SecurityStatus } from "../lib/twoFactor";
import { Body, Button, Card, ErrorText, Field, Heading, Loading, Screen } from "../components/ui";
import { useRouter } from "expo-router";
import { useSignOutHere } from "../lib/signout";

type Setup = { factorId: string; qr: string; secret: string };

/**
 * Turn two-factor on (scan a QR code, enter the first code, save recovery
 * codes) or off, and make new recovery codes.
 */
export default function TwoFactor() {
  const t = useTheme();
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [justOn, setJustOn] = useState(false);
  const router = useRouter();
  const signOutHere = useSignOutHere();

  const load = useCallback(async () => {
    try {
      setStatus(await securityStatus());
    } catch (e) {
      setError(friendlyError(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function run(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(false);
  }

  const start = () =>
    run(async () => {
      // Clear any half-finished setup first.
      const { data: list } = await supabase.auth.mfa.listFactors();
      for (const f of list?.all ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app", issuer: "Crossword" });
      if (error) throw error;
      setSetup({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    });

  const finish = () =>
    run(async () => {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup!.factorId, code });
      if (error) throw error;
      const { data, error: e2 } = await supabase.rpc("new_recovery_codes");
      if (e2) throw e2;
      setCodes(data as string[]);
      setSetup(null);
      setCode("");
      // Every other device was signed in without the second step: sign them
      // out, so from now on every sign-in needs a code.
      await supabase.auth.signOut({ scope: "others" }).catch(() => {});
      setJustOn(true);
      await load();
    });

  const newCodes = () =>
    run(async () => {
      if (!(await confirm("Make new recovery codes?", "Your old recovery codes will stop working.", "Make new codes"))) return;
      const { data, error } = await supabase.rpc("new_recovery_codes");
      if (error) throw error;
      setCodes(data as string[]);
      await load();
    });

  const turnOff = () =>
    run(async () => {
      if (!(await confirm("Turn off two-factor?", "Signing in will only need your password or an emailed code.", "Turn off"))) return;
      const { data } = await supabase.auth.mfa.listFactors();
      for (const f of data?.totp ?? []) {
        const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
        if (error) throw error;
      }
      await supabase.auth.refreshSession();
      setCodes(null);
      await load();
    });

  async function copy(text: string, what: string) {
    await Clipboard.setStringAsync(text);
    setCopied(what);
  }

  if (!status) return error ? <Screen><ErrorText>{error}</ErrorText></Screen> : <Loading />;
  // The server's QR image has a size but no viewBox, so drawn smaller it got
  // cropped (the right and bottom edges cut off). With a viewBox it scales.
  const rawSvg = setup ? decodeURIComponent(setup.qr.slice(setup.qr.indexOf(",") + 1)) : "";
  const svg = /viewBox/.test(rawSvg)
    ? rawSvg
    : rawSvg.replace(/<svg([^>]*?)width="(\d+)"\s+height="(\d+)"/, '<svg$1width="$2" height="$3" viewBox="0 0 $2 $3"');

  return (
    <Screen>
      {codes ? (
        <Card>
          <Heading>Save your recovery codes</Heading>
          <Body>
            If you lose your phone, one of these gets you back in. Each works once. Keep them somewhere safe, like a password manager. You won't see them again.
          </Body>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }} testID="recovery-codes">
            {codes.map((c) => (
              <Text key={c} style={{ color: t.text, fontSize: 17, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", width: 140 }}>
                {c}
              </Text>
            ))}
          </View>
          <Button kind="secondary" title={copied === "codes" ? "Copied" : "Copy all"} onPress={() => copy(codes.join("\n"), "codes")} />
          <Button title="I've saved them" onPress={() => setCodes(null)} testID="codes-saved" />
        </Card>
      ) : setup ? (
        <Card>
          <Heading>Turn on two-factor</Heading>
          <Body>1. In an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy…), add an account by scanning this code:</Body>
          <View style={{ alignSelf: "center", backgroundColor: "#fff", padding: 8, borderRadius: 8 }}>
            <SvgXml xml={svg} width={190} height={190} />
          </View>
          <Body muted style={{ fontSize: 14 }}>On this phone? Copy the key instead and paste it into the app:</Body>
          <Text selectable style={{ color: t.text, fontSize: 15, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }} testID="totp-secret">
            {setup.secret}
          </Text>
          <Button small kind="secondary" title={copied === "key" ? "Copied" : "Copy key"} onPress={() => copy(setup.secret, "key")} />
          <Body>2. Enter the 6-digit code the app shows:</Body>
          <Field
            label="App code"
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            testID="setup-code"
          />
          <Button title="Turn on" onPress={finish} busy={busy} disabled={code.length !== 6} testID="setup-confirm" />
          <Button small kind="secondary" title="Cancel" onPress={() => (setSetup(null), setCode(""))} />
        </Card>
      ) : status.two_factor ? (
        <Card>
          <Heading>Two-factor is on</Heading>
          <Body testID="two-factor-on">
            Signing in needs your password (or an emailed code) and then a code from your authenticator app. {status.recovery_codes_left} recovery code
            {status.recovery_codes_left === 1 ? "" : "s"} left.
          </Body>
          {justOn && (
            <View style={{ gap: 8, padding: 12, borderRadius: 10, backgroundColor: t.selectedWord }} testID="two-factor-done">
              <Body style={{ fontWeight: "600" }}>You're all set.</Body>
              <Body style={{ fontSize: 14 }}>
                We signed you out on your other phones and browsers. Signing in on them now needs your password and a code from your authenticator app. You can stay signed in here, or sign out to try it.
              </Body>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Button small title="Done" onPress={() => router.back()} testID="two-factor-done-ok" />
                <Button small kind="secondary" title="Sign out to try it" onPress={signOutHere} testID="two-factor-sign-out-try" />
              </View>
            </View>
          )}
          <Button kind="secondary" title="Make new recovery codes" onPress={newCodes} busy={busy} testID="new-recovery-codes" />
          {status.is_admin || status.staff_role ? (
            <Body muted style={{ fontSize: 14 }}>Staff accounts must keep two-factor on.</Body>
          ) : (
            <Button kind="danger" title="Turn off two-factor" onPress={turnOff} busy={busy} testID="turn-off-two-factor" />
          )}
        </Card>
      ) : (
        <Card>
          <Heading>Two-factor authentication</Heading>
          <Body>
            Adds a second step when you sign in: a 6-digit code from an authenticator app on your phone. Someone who learns your password still can't get in.
          </Body>
          {(status.is_admin || status.staff_role) && <Body style={{ color: t.wrong }}>Staff accounts need two-factor to use staff tools.</Body>}
          <Button title="Set up two-factor" onPress={start} busy={busy} testID="setup-two-factor" />
        </Card>
      )}
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
