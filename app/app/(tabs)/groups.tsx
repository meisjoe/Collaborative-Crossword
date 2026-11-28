import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Group } from "../../lib/types";
import { Body, Button, Card, Heading, Screen } from "../../components/ui";

type Row = Group & { group_members: { count: number }[] };

export default function Groups() {
  const router = useRouter();
  const { session } = useAuth();
  const [groups, setGroups] = useState<Row[]>([]);

  useFocusEffect(
    useCallback(() => {
      supabase
        .from("groups")
        .select("*, group_members(count)")
        .order("created_at", { ascending: false })
        .then(({ data }) => setGroups((data as any) ?? []));
    }, []),
  );

  return (
    <Screen>
      <Button title="New group" onPress={() => router.push("/new-group")} testID="new-group" />
      <Heading>Your groups</Heading>
      {groups.length === 0 && <Body muted>You're not in any groups yet. Make one with your friends.</Body>}
      {groups.map((g) => (
        <Pressable key={g.id} onPress={() => router.push(`/group/${g.id}`)} accessibilityRole="button">
          <Card>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Body style={{ fontWeight: "600" }}>{g.name}</Body>
              {g.owner_id === session?.user.id && <Body muted style={{ fontSize: 14 }}>Owner</Body>}
            </View>
            <Body muted style={{ fontSize: 14 }}>
              {g.group_members[0]?.count ?? 0} member{g.group_members[0]?.count === 1 ? "" : "s"}
            </Body>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
