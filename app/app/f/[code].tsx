import { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { friendlyError } from "../../lib/errors";
import type { Profile } from "../../lib/types";
import { Body, Button, Loading, Screen, Title } from "../../components/ui";

// Opened from someone's friend link.
export default function FriendLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  const [friend, setFriend] = useState<Profile | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.rpc("add_friend_by_code", { code }).then(({ data, error }) => {
      if (error) setError(friendlyError(error));
      else setFriend(data as Profile);
    });
  }, [code]);

  if (!friend && !error) return <Loading />;
  return (
    <Screen style={{ justifyContent: "center" }}>
      <Title>{friend ? `You and ${friend.display_name} are friends` : "Couldn't add friend"}</Title>
      <Body>{friend ? "Make a group together to solve puzzles as a team." : error}</Body>
      {friend && <Button title="Make a group" onPress={() => router.replace("/new-group")} />}
      <Button kind="secondary" title="Home" onPress={() => router.replace("/")} />
    </Screen>
  );
}
