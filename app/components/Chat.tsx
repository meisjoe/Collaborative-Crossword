import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import type { Message } from "../lib/types";
import { NO_LINKS_MESSAGE, containsLink } from "../lib/safety";
import { Button, ErrorText } from "./ui";
import { useUnread } from "../lib/unread";
import { MessageMenu } from "./MessageMenu";

export const REACTIONS = ["👍", "❤️", "😂", "🎉", "😮", "🤔"] as const;
type Reaction = { message_id: number; user_id: string; emoji: string };
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
  // Reactions on the messages shown: message id -> list.
  const [reactions, setReactions] = useState<Record<number, Reaction[]>>({});
  const addReaction = (r: Reaction) =>
    setReactions((prev) => {
      const list = prev[r.message_id] ?? [];
      if (list.some((x) => x.user_id === r.user_id && x.emoji === r.emoji)) return prev;
      return { ...prev, [r.message_id]: [...list, r] };
    });
  const dropReaction = (r: Reaction) =>
    setReactions((prev) => ({ ...prev, [r.message_id]: (prev[r.message_id] ?? []).filter((x) => !(x.user_id === r.user_id && x.emoji === r.emoji)) }));
  async function toggleReaction(messageId: number, emoji: string) {
    if (!me) return;
    const r = { message_id: messageId, user_id: me, emoji };
    if ((reactions[messageId] ?? []).some((x) => x.user_id === me && x.emoji === emoji)) {
      dropReaction(r);
      const { error } = await supabase.from("message_reactions").delete().match(r);
      if (error) addReaction(r);
    } else {
      addReaction(r);
      const { error } = await supabase.from("message_reactions").insert(r);
      if (error) {
        dropReaction(r);
        setError(friendlyError(error));
      }
    }
  }
  // @mentions: other members by name, longest first so "Sam Lee" wins over "Sam".
  const others = useMemo(
    () => Object.entries(names).filter(([id]) => id !== me).map(([id, name]) => ({ id, name })).filter((x) => x.name),
    [names, me],
  );
  const mentionRe = useMemo(() => {
    const all = Object.values(names).filter(Boolean).sort((a, b) => b.length - a.length);
    return all.length ? new RegExp(`(@(?:${all.map(escapeRe).join("|")}))(?![\\p{L}\\p{N}])`, "giu") : null;
  }, [names]);
  const myName = me ? names[me] : undefined;
  const mentionsMe = (body: string) => !!myName && new RegExp(`@${escapeRe(myName)}(?![\\p{L}\\p{N}])`, "iu").test(body);
  // Typing "@" and the start of a name suggests members.
  const atQuery = /(?:^|\s)@([^@\n]{0,30})$/.exec(text)?.[1];
  const suggestions =
    atQuery == null ? [] : others.filter((o) => o.name.toLowerCase().startsWith(atQuery.toLowerCase()) && o.name.toLowerCase() !== atQuery.toLowerCase()).slice(0, 5);
  const input = useRef<TextInputInstance>(null);
  const pickMention = (name: string) => {
    const next = text.replace(/@([^@\n]{0,30})$/, `@${name} `);
    setText(next);
    // Keep typing after the name, not at the start of the box.
    input.current?.focus();
    setTimeout(() => input.current?.setSelection?.(next.length, next.length), 0);
  };
  const renderBody = (body: string, color: string) => {
    if (!mentionRe || !body.includes("@")) return body;
    return body.split(mentionRe).map((part, i) =>
      i % 2 === 1 ? (
        <Text key={i} style={{ fontWeight: "700", color }}>
          {part}
        </Text>
      ) : (
        part
      ),
    );
  };
  // Tap someone else's message to react or report it.
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [reported, setReported] = useState<Set<number>>(new Set());
  useEffect(() => {
    supabase.rpc("my_message_reports", { g: groupId }).then(({ data }) => data && setReported(new Set(data as number[])));
  }, [groupId]);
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
        .then(({ data }) => {
          if (!alive || !data) return;
          setMessages(data.reverse());
          const ids = data.map((m) => m.id);
          if (ids.length)
            supabase
              .from("message_reactions")
              .select("message_id, user_id, emoji")
              .in("message_id", ids)
              .order("created_at")
              .then(({ data: rs }) => {
                if (!alive || !rs) return;
                const by: Record<number, Reaction[]> = {};
                for (const r of rs as Reaction[]) (by[r.message_id] ??= []).push(r);
                setReactions(by);
              });
        });
    load();
    const channel = supabase
      .channel(`chat-${groupId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `group_id=eq.${groupId}` }, (p) => {
        const m = p.new as Message;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      })
      // A moderator removed a message.
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "messages", filter: `group_id=eq.${groupId}` }, (p) => {
        const id = (p.old as { id: number }).id;
        setMessages((prev) => prev.filter((x) => x.id !== id));
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "message_reactions", filter: `group_id=eq.${groupId}` }, (p) =>
        addReaction(p.new as Reaction),
      )
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "message_reactions", filter: `group_id=eq.${groupId}` }, (p) =>
        dropReaction(p.old as Reaction),
      )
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
          const forMe = !mine && mentionsMe(item.body);
          // Reactions grouped by emoji, in the usual order.
          const rs = reactions[item.id] ?? [];
          const counts = REACTIONS.map((e) => ({ e, n: rs.filter((r) => r.emoji === e).length, mine: rs.some((r) => r.emoji === e && r.user_id === me) })).filter((x) => x.n);
          return (
            <View style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "85%", gap: 2, alignItems: mine ? "flex-end" : "flex-start" }}>
              <Pressable
                onPress={() => setMenuFor(item)}
                onLongPress={() => setMenuFor(item)}
                accessibilityHint={mine ? "React" : "React or report"}
                testID={`message-${item.id}`}
                style={[
                  styles.bubble,
                  mine
                    ? { backgroundColor: t.accent }
                    : { backgroundColor: forMe ? t.selectedWord : t.card, borderColor: forMe ? t.accent : t.line, borderWidth: forMe ? 2 : 1 },
                ]}
              >
                {!mine && <Text style={{ color: (item.user_id && colors?.[item.user_id]) || t.muted, fontSize: 12, fontWeight: "700" }}>{who}</Text>}
                <Text style={{ color: mine ? t.accentText : t.text, fontSize: 15 }} testID={forMe ? `mentions-me-${item.id}` : undefined}>
                  {renderBody(item.body, mine ? t.accentText : t.accent)}
                </Text>
                {reported.has(item.id) && <Text style={{ color: t.muted, fontSize: 11 }}>You reported this</Text>}
              </Pressable>
              {counts.length > 0 && (
                <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
                  {counts.map((c) => (
                    <Pressable
                      key={c.e}
                      onPress={() => toggleReaction(item.id, c.e)}
                      accessibilityLabel={`${c.e} ${c.n}${c.mine ? ", including you" : ""}`}
                      testID={`reaction-${item.id}-${c.e}`}
                      style={{ flexDirection: "row", gap: 3, alignItems: "center", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: c.mine ? t.accent : t.line, backgroundColor: c.mine ? t.selectedWord : t.card }}
                    >
                      <Text style={{ fontSize: 13 }}>{c.e}</Text>
                      <Text style={{ fontSize: 12, color: t.text, fontWeight: "600" }}>{c.n}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          );
        }}
      />
      {menuFor && (
        <MessageMenu
          message={menuFor}
          who={menuFor.user_id ? names[menuFor.user_id] ?? "Former member" : "Former member"}
          reported={reported.has(menuFor.id)}
          mine={menuFor.user_id === me}
          top={
            <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 }}>
              {REACTIONS.map((e) => {
                const on = (reactions[menuFor.id] ?? []).some((r) => r.user_id === me && r.emoji === e);
                return (
                  <Pressable
                    key={e}
                    onPress={() => {
                      toggleReaction(menuFor.id, e);
                      setMenuFor(null);
                    }}
                    accessibilityLabel={on ? `Take back ${e}` : `React ${e}`}
                    testID={`react-${e}`}
                    style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: on || pressed ? t.selectedWord : "transparent", borderWidth: on ? 1 : 0, borderColor: t.accent })}
                  >
                    <Text style={{ fontSize: 24 }}>{e}</Text>
                  </Pressable>
                );
              })}
            </View>
          }
          onClose={() => setMenuFor(null)}
          onReported={() => setReported((s) => new Set([...s, menuFor.id]))}
        />
      )}
      <ErrorText>{error}</ErrorText>
      {suggestions.length > 0 && (
        <View style={{ borderTopWidth: 1, borderColor: t.line, paddingHorizontal: 8, paddingVertical: 4, flexDirection: "row", flexWrap: "wrap", gap: 6 }} testID="mention-suggestions">
          {suggestions.map((o) => (
            <Pressable
              key={o.id}
              onPress={() => pickMention(o.name)}
              testID={`mention-${o.id}`}
              style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: t.line, backgroundColor: pressed ? t.selectedWord : t.card })}
            >
              <Text style={{ color: colors?.[o.id] || t.text, fontWeight: "600" }}>@{o.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={[styles.row, { borderTopColor: t.line }]}>
        <TextInput
          ref={input}
          value={text}
          onChangeText={setText}
          onSubmitEditing={send}
          placeholder="Message the group (@ to mention)"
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
  bubble: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, gap: 2 },
  row: { flexDirection: "row", gap: 8, padding: 8, borderTopWidth: 1, alignItems: "center" },
  input: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
});
