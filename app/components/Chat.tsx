import { useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import type { Message } from "../lib/types";
import { NO_LINKS_MESSAGE, containsLink } from "../lib/safety";
import { Button, ErrorText } from "./ui";
import { useUnread } from "../lib/unread";

/**
 * A group's chat. One running conversation per group; messages sent during a
 * puzzle are tagged with it (gameId).
 */
export function Chat({
  groupId,
  gameId,
  names,
  colors,
  style,
}: {
  groupId: string;
  gameId?: string | null;
  names: Record<string, string>;
  colors?: Record<string, string>;
  style?: object;
}) {
  const t = useTheme();
  const { session } = useAuth();
  const me = session?.user.id;
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const list = useRef<FlatList<Message>>(null);
  const { showing } = useUnread();
  // While this chat is on screen its messages count as read.
  useEffect(() => showing(groupId), [groupId, showing]);

  useEffect(() => {
    let alive = true;
    let joined = false;
    const load = () =>
      supabase
        .from("messages")
        .select("*")
        .eq("group_id", groupId)
        .order("created_at", { ascending: false })
        .limit(100)
        .then(({ data }) => alive && data && setMessages(data.reverse()));
    load();
    const channel = supabase
      .channel(`chat-${groupId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `group_id=eq.${groupId}` }, (p) => {
        const m = p.new as Message;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      })
      .subscribe((st) => {
        // Back after a dropped connection: fetch what was missed.
        if (st !== "SUBSCRIBED") return;
        if (joined) load();
        joined = true;
      });
    return () => {
      alive = false;
      supabase.removeChannel(channel);
    };
  }, [groupId]);

  useEffect(() => {
    setTimeout(() => list.current?.scrollToEnd({ animated: false }), 50);
  }, [messages.length]);

  async function send() {
    const body = text.trim();
    if (!body || !me) return;
    if (containsLink(body)) return setError(NO_LINKS_MESSAGE); // keep their text so they can edit it
    setText("");
    setError("");
    const { data, error } = await supabase
      .from("messages")
      .insert({ group_id: groupId, game_id: gameId ?? null, user_id: me, body })
      .select()
      .single();
    if (error) {
      setError(friendlyError(error));
      setText(body);
    } else setMessages((prev) => (prev.some((x) => x.id === data.id) ? prev : [...prev, data]));
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[{ flex: 1, minHeight: 200 }, style]}>
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={{ padding: 8, gap: 6 }}
        ListEmptyComponent={<Text style={{ color: t.muted, padding: 8 }}>No messages yet. Say hi!</Text>}
        renderItem={({ item }) => {
          const mine = item.user_id === me;
          const who = item.user_id ? names[item.user_id] ?? "Former member" : "Former member";
          return (
            <View style={[styles.bubble, mine ? { alignSelf: "flex-end", backgroundColor: t.accent } : { alignSelf: "flex-start", backgroundColor: t.card, borderColor: t.line, borderWidth: 1 }]}>
              {!mine && <Text style={{ color: (item.user_id && colors?.[item.user_id]) || t.muted, fontSize: 12, fontWeight: "700" }}>{who}</Text>}
              <Text style={{ color: mine ? t.accentText : t.text, fontSize: 15 }}>{item.body}</Text>
            </View>
          );
        }}
      />
      <ErrorText>{error}</ErrorText>
      <View style={[styles.row, { borderTopColor: t.line }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={send}
          placeholder="Message the group"
          placeholderTextColor={t.muted}
          returnKeyType="send"
          blurOnSubmit={false}
          testID="chat-input"
          style={[styles.input, { color: t.text, borderColor: t.line, backgroundColor: t.card }]}
        />
        <View>
          <Button small title="Send" onPress={send} disabled={!text.trim()} testID="chat-send" />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: "85%", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, gap: 2 },
  row: { flexDirection: "row", gap: 8, padding: 8, borderTopWidth: 1, alignItems: "center" },
  input: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
});
