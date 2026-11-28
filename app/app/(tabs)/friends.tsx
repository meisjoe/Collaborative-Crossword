import { useState } from "react";
import { View } from "react-native";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { friendlyError } from "../../lib/errors";
import { shareLink, shareableLink } from "../../lib/links";
import type { Profile } from "../../lib/types";
import { useFriends } from "../../lib/friends";
import { Body, Button, Card, ErrorText, Field, Heading, Screen } from "../../components/ui";

export default function Friends() {
  const { profile } = useAuth();
  const { friends, reload } = useFriends();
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

  async function remove(p: Profile) {
    await supabase.rpc("remove_friend", { friend: p.id });
    reload();
  }

  return (
    <Screen>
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
