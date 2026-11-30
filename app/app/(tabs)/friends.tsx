import { useState } from "react";
import { View } from "react-native";
import { supabase } from "../../lib/supabase";
import { useUnread } from "../../lib/unread";
import { useAuth } from "../../lib/auth";
import { friendlyError } from "../../lib/errors";
import { shareLink, shareableLink } from "../../lib/links";
import type { Profile } from "../../lib/types";
import { useFriendSuggestions, useFriends, type Suggestion } from "../../lib/friends";
import { Body, Button, Card, ErrorText, Field, Heading, Screen } from "../../components/ui";

export default function Friends() {
  const { profile } = useAuth();
  const { friends, reload: reloadFriends } = useFriends();
  const { suggestions, requests, reload: reloadSuggestions } = useFriendSuggestions();
  const { refreshRequests } = useUnread();
  const reload = () => {
    reloadFriends();
    reloadSuggestions();
  };
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const link = profile ? shareableLink(`/f/${profile.friend_code}`) : "";

  async function share() {
    const how = await shareLink("Solve crosswords with me!", link);
    setNotice(how === "copied" ? "Link copied. Paste it in a message to a friend." : "");
  }

  async function addByCode() {
    setError("");
    const { data, error } = await supabase.rpc("add_friend_by_code", { code });
    if (error) return setError(friendlyError(error));
    setNotice(`You and ${(data as Profile).display_name} are now friends.`);
    setCode("");
    reload();
  }

  async function call(fn: string, args: object) {
    setError("");
    const { error } = await supabase.rpc(fn, args);
    if (error) setError(friendlyError(error));
    reload();
    refreshRequests(); // the Friends badge
  }

  const together = (s: { shared_groups: string[]; puzzles_together?: number }) =>
    [
      `In ${s.shared_groups.join(", ")}`,
      s.puzzles_together ? `${s.puzzles_together} puzzle${s.puzzles_together === 1 ? "" : "s"} together` : "",
    ]
      .filter(Boolean)
      .join(" · ");

  async function remove(p: Profile) {
    await supabase.rpc("remove_friend", { friend: p.id });
    reload();
  }

  return (
    <Screen>
      {requests.length > 0 && (
        <>
          <Heading>Friend requests ({requests.length})</Heading>
          {requests.map((r) => (
            <Card key={r.user_id} style={{ gap: 8 }}>
              <Body style={{ fontWeight: "600" }}>{r.display_name}</Body>
              <Body muted style={{ fontSize: 14 }}>{together(r)}</Body>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button small title="Accept" onPress={() => call("respond_friend_request", { from_user: r.user_id, accept: true })} testID={`accept-${r.display_name}`} />
                <Button small kind="secondary" title="Decline" onPress={() => call("respond_friend_request", { from_user: r.user_id, accept: false })} />
              </View>
            </Card>
          ))}
        </>
      )}

      {suggestions.length > 0 && (
        <>
          <Heading>People from your groups</Heading>
          {suggestions.map((s: Suggestion) => (
            <Card key={s.user_id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Body style={{ fontWeight: "600" }}>{s.display_name}</Body>
                <Body muted style={{ fontSize: 14 }}>{together(s)}</Body>
              </View>
              {s.requested ? (
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Body muted style={{ fontSize: 14 }}>Requested</Body>
                  <Button small kind="secondary" title="Cancel" onPress={() => call("cancel_friend_request", { to_user: s.user_id })} />
                </View>
              ) : (
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Button small title="Add" onPress={() => call("send_friend_request", { to_user: s.user_id })} testID={`add-${s.display_name}`} />
                  <Button small kind="secondary" title="Hide" onPress={() => call("hide_suggestion", { hidden: s.user_id })} />
                </View>
              )}
            </Card>
          ))}
        </>
      )}

      <Card>
        <Heading>Your friend link</Heading>
        <Body>Anyone who opens it becomes your friend, so you can add them to groups.</Body>
        <Body muted style={{ fontSize: 14 }} >{link}</Body>
        <Button title="Share friend link" onPress={share} testID="share-friend-link" />
        {notice ? <Body>{notice}</Body> : null}
      </Card>

      <Card>
        <Heading>Have a friend code?</Heading>
        <Field label="Friend code" value={code} onChangeText={setCode} autoCapitalize="characters" placeholder="e.g. K7QM2XPA" />
        <Button kind="secondary" title="Add friend" onPress={addByCode} disabled={!code.trim()} />
        <ErrorText>{error}</ErrorText>
      </Card>

      <Heading>Friends ({friends.length})</Heading>
      {friends.length === 0 && <Body muted>No friends yet. Share your link to get started.</Body>}
      {friends.map((f) => (
        <Card key={f.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Body style={{ fontWeight: "600" }}>{f.display_name}</Body>
          <View>
            <Button small kind="secondary" title="Remove" onPress={() => remove(f)} />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
