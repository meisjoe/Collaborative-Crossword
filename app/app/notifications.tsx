import { useCallback, useEffect, useState } from "react";
import { Linking, Switch, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { pushState, turnOnPush, type PushState } from "../lib/push";
import { Body, Button, Card, ErrorText, Heading, Loading, Screen } from "../components/ui";

type Prefs = Record<Kind, boolean> & { daily_email: boolean };
type Kind = "chat" | "mention" | "friend_solving" | "new_puzzle" | "puzzle_done" | "friends" | "added_to_group" | "prize" | "puzzle_ready";

const KINDS: { kind: Kind; title: string; detail: string }[] = [
  { kind: "chat", title: "Group chat", detail: "New messages, bundled: at most one every few minutes per group, and none if you've already read them." },
  { kind: "mention", title: "Mentions", detail: "When someone @mentions you in a group chat. Sent straight away." },
  { kind: "friend_solving", title: "Friends solving", detail: "When someone starts working on your group's puzzle. At most once per friend every 3 hours." },
  { kind: "new_puzzle", title: "New group puzzles", detail: "When someone starts a puzzle in one of your groups." },
  { kind: "puzzle_done", title: "Puzzle finished", detail: "When your group solves a puzzle, with the points you earned." },
  { kind: "friends", title: "Friends", detail: "Friend requests, and when someone becomes your friend." },
  { kind: "added_to_group", title: "Added to a group", detail: "When someone adds you to a group." },
  { kind: "prize", title: "Weekly prize", detail: "When you win your region's week." },
  { kind: "puzzle_ready", title: "Puzzle ready", detail: "When a new puzzle you asked for has been made." },
];

const STATE_TEXT: Record<PushState, string> = {
  on: "Notifications are on for this phone.",
  undetermined: "This phone hasn't been allowed to show notifications yet.",
  denied: "Notifications are turned off for this app in your phone's settings.",
  unsupported: "Notifications go to the phone app. These settings apply there.",
  simulator: "Notifications only work on a real phone.",
  "not-set-up": "This build of the app isn't set up for notifications yet.",
};

export default function Notifications() {
  const t = useTheme();
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.rpc("my_notification_prefs").then(({ data, error }) => (error ? setError(friendlyError(error)) : setPrefs(data as Prefs)));
    pushState().then(setState);
  }, []);

  const toggle = useCallback(async (kind: Kind, on: boolean) => {
    setPrefs((p) => (p ? { ...p, [kind]: on } : p));
    const { data, error } = await supabase.rpc("set_notification_pref", { kind, enabled: on });
    if (error) {
      setError(friendlyError(error));
      setPrefs((p) => (p ? { ...p, [kind]: !on } : p));
    } else setPrefs(data as Prefs);
  }, []);

  if (!prefs) return error ? <Screen><ErrorText>{error}</ErrorText></Screen> : <Loading />;
  return (
    <Screen>
      <Card>
        <Heading>This device</Heading>
        <Body muted style={{ fontSize: 14 }} testID="push-state">
          {state ? STATE_TEXT[state] : ""}
        </Body>
        {state === "undetermined" && <Button title="Allow notifications" onPress={async () => setState(await turnOnPush(true))} testID="allow-push" />}
        {state === "denied" && <Button kind="secondary" title="Open phone settings" onPress={() => Linking.openSettings()} />}
      </Card>
      <Card>
        <Heading>Notify me about</Heading>
        {KINDS.map(({ kind, title, detail }) => (
          <View key={kind} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6, borderTopWidth: kind === "chat" ? 0 : 1, borderColor: t.line }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Body style={{ fontWeight: "600" }}>{title}</Body>
              <Body muted style={{ fontSize: 13 }}>{detail}</Body>
            </View>
            <Switch
              value={prefs[kind]}
              onValueChange={(on) => toggle(kind, on)}
              trackColor={{ true: t.accent, false: t.line }}
              thumbColor="#fff"
              {...({ activeThumbColor: "#fff" } as object)}
              testID={`pref-${kind}`}
              accessibilityLabel={title}
            />
          </View>
        ))}
        <ErrorText>{error}</ErrorText>
      </Card>
      <Card>
        <Heading>Email</Heading>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: "600" }}>Daily puzzle email</Body>
            <Body muted style={{ fontSize: 13 }}>Each morning at 8, a link to today's daily puzzle and your streak. Not sent if you've already started it.</Body>
          </View>
          <Switch
            value={prefs.daily_email}
            onValueChange={async (on) => {
              setPrefs((p) => (p ? { ...p, daily_email: on } : p));
              const { error } = await supabase.rpc("set_daily_email", { enabled: on });
              if (error) {
                setError(friendlyError(error));
                setPrefs((p) => (p ? { ...p, daily_email: !on } : p));
              }
            }}
            trackColor={{ true: t.accent, false: t.line }}
            thumbColor="#fff"
            {...({ activeThumbColor: "#fff" } as object)}
            testID="pref-daily_email"
            accessibilityLabel="Daily puzzle email"
          />
        </View>
      </Card>
    </Screen>
  );
}
