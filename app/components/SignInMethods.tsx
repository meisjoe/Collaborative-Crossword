import { useCallback, useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { linkWith, linkedProviders, unlink, useSocialProviders, type Provider } from "../lib/social";
import { friendlyError } from "../lib/errors";
import { confirm } from "../lib/confirm";
import { Body, Button } from "./ui";

const NAMES: Record<Provider, string> = { google: "Google", apple: "Apple" };

/**
 * Connect Google or Apple to this account, so either signs into it (whatever
 * email they share), instead of making a second account. Only shows the ones
 * switched on for the project.
 */
export function SignInMethods({ email }: { email: string | undefined }) {
  const on = useSocialProviders();
  const [linked, setLinked] = useState<Awaited<ReturnType<typeof linkedProviders>> | null>(null);
  const [busy, setBusy] = useState<Provider | null>(null);
  const [note, setNote] = useState("");
  const load = useCallback(() => linkedProviders().then(setLinked).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load]);

  const providers = (["google", "apple"] as Provider[]).filter((p) => on[p] || linked?.[p]);

  async function connect(p: Provider) {
    setNote("");
    setBusy(p);
    try {
      await linkWith(p); // on the web the page leaves here and comes back to /auth-callback
      if (Platform.OS !== "web") {
        await load();
        setNote(`${NAMES[p]} now signs into this account too.`);
      }
    } catch (e) {
      setNote(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(p: Provider) {
    setNote("");
    const ok = await confirm(`Disconnect ${NAMES[p]}?`, `${NAMES[p]} won't sign into this account any more. You can still sign in with your email.`, "Disconnect");
    if (!ok) return;
    setBusy(p);
    try {
      await unlink(p);
      await load();
      setNote(`${NAMES[p]} disconnected.`);
    } catch (e) {
      setNote(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  if (!providers.length) return null;
  return (
    <View style={{ gap: 6 }} testID="sign-in-methods">
      <Body style={{ fontWeight: "600" }}>Ways to sign in</Body>
      <Body muted style={{ fontSize: 14 }}>Email{email ? ` (${email})` : ""}</Body>
      {providers.map((p) =>
        linked?.[p] ? (
          <View key={p} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Body muted style={{ fontSize: 14, flexShrink: 1 }}>
              {NAMES[p]}
              {linked[p]?.identity_data?.email ? ` (${linked[p]!.identity_data!.email})` : ""}
            </Body>
            {linked.canRemove && (
              <Button small kind="secondary" title="Disconnect" busy={busy === p} onPress={() => disconnect(p)} testID={`unlink-${p}`} />
            )}
          </View>
        ) : (
          <Button key={p} small kind="secondary" title={`Connect ${NAMES[p]}`} busy={busy === p} onPress={() => connect(p)} testID={`link-${p}`} />
        ),
      )}
      <Body muted style={{ fontSize: 13 }}>
        Connect Google or Apple so they open this account, even if they use a different email.
      </Body>
      {note ? <Body muted style={{ fontSize: 13 }} testID="link-note">{note}</Body> : null}
    </View>
  );
}
