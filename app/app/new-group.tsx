import { useState } from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { friendlyError } from "../lib/errors";
import { NO_LINKS_IN_NAMES, containsLink } from "../lib/safety";
import { useTheme } from "../lib/theme";
import type { Group } from "../lib/types";
import { useFriends } from "../lib/friends";
import { Body, Button, ErrorText, Field, Heading, Screen } from "../components/ui";

export default function NewGroup() {
  const t = useTheme();
  const router = useRouter();
  const { friends } = useFriends();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function toggle(id: string) {
    const next = new Set(picked);
    next.has(id) ? next.delete(id) : next.add(id);
    setPicked(next);
  }

  async function create() {
    if (containsLink(name)) return setError(NO_LINKS_IN_NAMES);
    setBusy(true);
    const { data, error } = await supabase.rpc("create_group", { group_name: name, member_ids: [...picked] });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    router.replace(`/group/${(data as Group).id}`);
  }

  return (
    <Screen>
      <Field label="Group name" value={name} onChangeText={setName} placeholder="e.g. Sunday Solvers" testID="group-name" />
      <Heading>Add friends</Heading>
      {friends.length === 0 && <Body muted>No friends yet. You can still make the group and share its invite link.</Body>}
      {friends.map((f) => {
        const on = picked.has(f.id);
        return (
          <Pressable
            key={f.id}
            onPress={() => toggle(f.id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}
          >
            <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? t.accent : t.muted} />
            <Body>{f.display_name}</Body>
          </Pressable>
        );
      })}
      <ErrorText>{error}</ErrorText>
      <View>
        <Button title="Create group" onPress={create} disabled={!name.trim()} busy={busy} testID="create-group" />
      </View>
    </Screen>
  );
}
