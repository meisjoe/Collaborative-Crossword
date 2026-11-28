import { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { friendlyError } from "../../lib/errors";
import type { Group } from "../../lib/types";
import { Body, Button, Loading, Screen, Title } from "../../components/ui";

// Opened from a group's invite link.
export default function JoinGroup() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.rpc("join_group", { code }).then(({ data, error }) => {
      if (error) setError(friendlyError(error));
      else router.replace(`/group/${(data as Group).id}`);
    });
  }, [code, router]);

  if (!error) return <Loading />;
  return (
    <Screen style={{ justifyContent: "center" }}>
      <Title>Couldn't join</Title>
      <Body>{error}</Body>
      <Button kind="secondary" title="Home" onPress={() => router.replace("/")} />
    </Screen>
  );
}
