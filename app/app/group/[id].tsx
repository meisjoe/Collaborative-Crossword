import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { confirm } from "../../lib/confirm";
import { shareLink, shareableLink } from "../../lib/links";
import { useGroup } from "../../lib/group";
import { useFriends } from "../../lib/friends";
import { DEFAULT_SIZE, DIFFICULTIES, SIZES, describeAllowance, timeAgo, useAllowance, useStartGame } from "../../lib/play";
import type { Difficulty } from "../../lib/types";
import { Chat } from "../../components/Chat";
import { ColorPicker } from "../../components/ColorPicker";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Loading, Screen } from "../../components/ui";

type GameRow = { id: string; started_at: string; completed_at: string | null; started_by: string; puzzles: { title: string; size: number; difficulty: string } | null };

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const me = session?.user.id;
  const router = useRouter();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const data = useGroup(id);
  const [tab, setTab] = useState<"puzzles" | "chat" | "members">("puzzles");

  useEffect(() => {
    if (data.missing) router.replace("/groups");
  }, [data.missing, router]);

  if (!data.group) return <Loading />;
  const isOwner = data.group.owner_id === me;

  const puzzles = <PuzzlesPanel groupId={id} names={data.names} />;
  const members = <MembersPanel data={data} isOwner={isOwner} me={me!} />;
  const chat = <Chat groupId={id} names={data.names} colors={data.colors} />;

  return (
    <>
      <Stack.Screen options={{ title: data.group.name }} />
      {wide ? (
        <View style={{ flex: 1, flexDirection: "row" }}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
            {puzzles}
            {members}
          </ScrollView>
          <View style={{ width: 380, borderLeftWidth: 1, borderColor: "#8883" }}>{chat}</View>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
            <Chips
              options={[
                { value: "puzzles", label: "Puzzles" },
                { value: "chat", label: "Chat" },
                { value: "members", label: "Members" },
              ]}
              value={tab}
              onChange={setTab}
            />
          </View>
          {tab === "chat" ? chat : <Screen>{tab === "puzzles" ? puzzles : members}</Screen>}
        </View>
      )}
    </>
  );
}

function PuzzlesPanel({ groupId, names }: { groupId: string; names: Record<string, string> }) {
  const t = useTheme();
  const router = useRouter();
  const { allowance } = useAllowance();
  const { start, busy, error } = useStartGame();
  const [size, setSize] = useState(DEFAULT_SIZE);
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [games, setGames] = useState<GameRow[]>([]);

  useFocusEffect(
    useCallback(() => {
      const load = () =>
        supabase
          .from("games")
          .select("id, started_at, completed_at, started_by, puzzles(title, size, difficulty)")
          .eq("group_id", groupId)
          .order("started_at", { ascending: false })
          .limit(30)
          .then(({ data }) => setGames((data as any) ?? []));
      load();
      const ch = supabase
        .channel(`group-games-${groupId}-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `group_id=eq.${groupId}` }, load)
        .subscribe();
      return () => {
        supabase.removeChannel(ch);
      };
    }, [groupId]),
  );

  return (
    <View style={{ gap: 12 }}>
      <Card>
        <Heading>Start a group puzzle</Heading>
        <Chips options={SIZES} value={size} onChange={setSize} />
        <Chips options={DIFFICULTIES} value={difficulty} onChange={setDifficulty} />
        <Button title="Start puzzle" onPress={() => start({ groupId, size, difficulty })} busy={busy} testID="start-group" />
        <ErrorText>{error}</ErrorText>
        <Body muted style={{ fontSize: 14 }}>
          Starting uses one of your puzzles; everyone else joins free. {describeAllowance(allowance)}
        </Body>
      </Card>
      <Heading>Group puzzles</Heading>
      {games.length === 0 && <Body muted>No puzzles yet.</Body>}
      {games.map((g) => (
        <Pressable key={g.id} onPress={() => router.push(`/game/${g.id}`)} accessibilityRole="button">
          <Card style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <Body style={{ fontWeight: "600" }}>{g.puzzles?.title}</Body>
              <Body muted style={{ fontSize: 14 }}>
                Started by {names[g.started_by] ?? "a former member"} · {timeAgo(g.started_at)}
              </Body>
            </View>
            <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Join in"}</Body>
          </Card>
        </Pressable>
      ))}
    </View>
  );
}

function MembersPanel({ data, isOwner, me }: { data: ReturnType<typeof useGroup>; isOwner: boolean; me: string }) {
  const t = useTheme();
  const router = useRouter();
  const { friends } = useFriends();
  const group = data.group!;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState(group.name);

  const call = async (fn: string, args: object, after?: () => void) => {
    setError("");
    const { error } = await supabase.rpc(fn, args);
    if (error) setError(friendlyError(error));
    else {
      after?.();
      data.reload();
    }
  };

  async function shareInvite() {
    let code = group.invite_code;
    if (!code) {
      const { data: c, error } = await supabase.rpc("create_group_invite", { g: group.id });
      if (error) return setError(friendlyError(error));
      code = c as string;
      data.reload();
    }
    const how = await shareLink(`Join "${group.name}" and solve crosswords with us!`, shareableLink(`/join/${code}`));
    setNotice(how === "copied" ? "Invite link copied." : "");
  }

  async function handOver(userId: string, who: string) {
    if (await confirm("Hand over group?", `${who} will become the owner and manage the group. You'll stay a member.`, "Hand over")) {
      call("transfer_group_ownership", { g: group.id, new_owner: userId });
    }
  }

  async function remove(userId: string, who: string) {
    if (await confirm("Remove member?", `Remove ${who} from ${group.name}?`, "Remove")) {
      call("remove_group_member", { g: group.id, member: userId });
    }
  }

  async function leave() {
    const others = data.members.length - 1;
    const msg = !others
      ? "You're the last member, so the group and its chat will be deleted."
      : isOwner
        ? "The most active member will become the owner."
        : "You can rejoin with an invite link.";
    if (await confirm("Leave group?", msg, "Leave")) call("leave_group", { g: group.id }, () => router.replace("/groups"));
  }

  const notInGroup = friends.filter((f) => !data.members.some((m) => m.id === f.id));

  return (
    <View style={{ gap: 12 }}>
      <Card>
        <ColorPicker groupId={group.id} me={me} members={data.members} onChanged={data.reload} />
      </Card>
      <Heading>Members ({data.members.length})</Heading>
      {data.members.map((m) => (
        <Card key={m.id} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: data.colors[m.id] }} />
          <Body style={{ flex: 1, fontWeight: "600" }}>
            {m.display_name}
            {m.id === me ? " (you)" : ""}
            {m.id === group.owner_id ? <Body muted style={{ fontSize: 14 }}>  · Owner</Body> : null}
          </Body>
          {isOwner && m.id !== me && (
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Button small kind="secondary" title="Make owner" onPress={() => handOver(m.id, m.display_name)} />
              <Button small kind="danger" title="Remove" onPress={() => remove(m.id, m.display_name)} />
            </View>
          )}
        </Card>
      ))}

      {isOwner && (
        <Card>
          <Heading>Invite</Heading>
          <Button title="Share invite link" onPress={shareInvite} testID="share-invite" />
          {group.invite_code && (
            <>
              <Body muted style={{ fontSize: 14 }}>{shareableLink(`/join/${group.invite_code}`)}</Body>
              <Button small kind="secondary" title="Turn off invite link" onPress={() => call("revoke_group_invite", { g: group.id })} />
            </>
          )}
          {notice ? <Body>{notice}</Body> : null}
          {notInGroup.length > 0 && <Heading>Add friends</Heading>}
          {notInGroup.map((f) => (
            <View key={f.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Body>{f.display_name}</Body>
              <Button small kind="secondary" title="Add" onPress={() => call("add_group_member", { g: group.id, member: f.id })} />
            </View>
          ))}
        </Card>
      )}

      {isOwner && (
        <Card>
          <Heading>Group name</Heading>
          <Field label="Name" value={name} onChangeText={setName} />
          <Button small kind="secondary" title="Rename" disabled={!name.trim() || name === group.name} onPress={() => call("rename_group", { g: group.id, new_name: name })} />
        </Card>
      )}

      <ErrorText>{error}</ErrorText>
      <Button kind="danger" title="Leave group" onPress={leave} />
      <Body muted style={{ fontSize: 13, color: t.muted }}>
        {isOwner
          ? "You manage this group. You can hand it to another member any time. If you leave, the most active member takes over."
          : `${data.names[group.owner_id] ?? "The owner"} manages this group.`}
      </Body>
    </View>
  );
}
