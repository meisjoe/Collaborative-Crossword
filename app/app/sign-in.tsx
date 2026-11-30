import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { supabase } from "../lib/supabase";
import { friendlyError } from "../lib/errors";
import { suspended } from "../lib/auth";
import { NO_LINKS_IN_NAMES, containsLink } from "../lib/safety";
import { Body, Button, ErrorText, Field, Screen, Title } from "../components/ui";
import { EmailCode } from "../components/EmailCode";
import { SocialSignIn } from "../components/SocialSignIn";
import { confirmCode, sendCode } from "../lib/account";

export default function SignIn() {
  const router = useRouter();
  const [mode, setMode] = useState<"sign-in" | "sign-up" | "email-code">("sign-in"); // returning players are the common case
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(suspended ? "This account has been suspended." : "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (mode === "sign-up") {
        if (!name.trim()) throw new Error("Pick a display name your friends will see.");
        if (containsLink(name)) throw new Error(NO_LINKS_IN_NAMES);
        if (password.length < 8) throw new Error("Use at least 8 characters for your password.");
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: name.trim() } },
        });
        if (error) throw error;
        if (!data.session) setNotice("Check your email to confirm your account, then sign in.");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen style={{ justifyContent: "center", maxWidth: 420 }}>
      <View style={{ gap: 6 }}>
        <Title>Crossword</Title>
        <Body muted>Solve crosswords together with friends, or on your own.</Body>
      </View>
      <SocialSignIn />
      {mode === "sign-up" && (
        <Field label="Display name" value={name} onChangeText={setName} placeholder="What friends will see" autoComplete="nickname" testID="name" />
      )}
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        testID="email"
      />
      {mode === "email-code" ? (
        <>
          {/^\S+@\S+\.\S+$/.test(email.trim()) ? (
            <EmailCode
              key={email.trim()}
              email={email.trim()}
              intro="We'll email you a code to sign in. No password needed."
              send={() => sendCode(email.trim())}
              check={(code) => confirmCode(email.trim(), code)}
              onDone={() => {}}
              sendLabel="Email me a code"
              testID="signin-code"
            />
          ) : (
            <Body muted>Enter your account email, and we'll send you a code to sign in.</Body>
          )}
          <Button kind="secondary" title="Use my password instead" onPress={() => (setMode("sign-in"), setError(""))} testID="use-password" />
        </>
      ) : (
      <>
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
        onSubmitEditing={submit}
        testID="password"
      />
      <ErrorText>{error}</ErrorText>
      {notice ? <Body>{notice}</Body> : null}
      <Button title={mode === "sign-up" ? "Create account" : "Sign in"} onPress={submit} busy={busy} testID="submit" />
      {mode === "sign-in" && (
        <>
          <Button kind="secondary" title="Email me a code instead" onPress={() => (setMode("email-code"), setError(""))} testID="email-code-instead" />
          <Button kind="secondary" title="Forgot password?" onPress={() => router.push("/forgot-password")} testID="forgot-password" />
        </>
      )}
      </>
      )}
      <Button
        kind="secondary"
        title={mode === "sign-up" ? "I already have an account" : "Create a new account"}
        testID="switch-mode"
        onPress={() => {
          setMode(mode === "sign-up" ? "sign-in" : "sign-up");
          setError("");
        }}
      />
    </Screen>
  );
}
