import { useEffect, useState } from "react";
import { View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth";
import { useTheme } from "../../../lib/theme";
import { friendlyError } from "../../../lib/errors";
import { confirm } from "../../../lib/confirm";
import { shareLink, shareableLink } from "../../../lib/links";
import { useGroup } from "../../../lib/group";
import { useFriends } from "../../../lib/friends";
import { ColorPicker } from "../../../components/ColorPicker";
import { Body, Button, Card, ErrorText, Field, Heading, Loading, Screen } from "../../../components/ui";

/** A group's settings (from the cog): your color, members, invite link, name, leaving. */
export default function GroupSettings() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const router = useRouter();
  const data = useGroup(id);
  useEffect(() => {
    if (data.missing) router.replace("/groups");
  }, [data.missing, router]);
  if (!data.group) return <Loading />;
  return (
    <>
      <Stack.Screen options={{ title: `${data.group.name}: settings` }} />
      <Screen>
        <MembersPanel data={data} isOwner={data.group.owner_id === session?.user.id} me={session!.user.id} />
        <Button kind="secondary" title="All of this group's puzzles" onPress={() => router.push(`/group/${id}`)} testID="group-puzzles-link" />
      </Screen>
    </>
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
