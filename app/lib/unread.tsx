// Unread group chat: counts per group for the badges on the chat button, the
// group cards and the Groups tab. The server keeps what each person has read
// (group_reads), so counts agree across devices. New messages arrive live; an
// open chat marks itself read (see Chat.tsx).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { supabase } from "./supabase";
import { useAuth } from "./auth";

type Unread = {
  counts: Record<string, number>;
  total: number;
  refresh: () => Promise<void>;
  /** A chat on screen: its messages are read as they arrive. Returns a cleanup. */
  showing: (groupId: string) => () => void;
  markRead: (groupId: string, upto?: number) => void;
};

const Ctx = createContext<Unread>({ counts: {}, total: 0, refresh: async () => {}, showing: () => () => {}, markRead: () => {} });
export const useUnread = () => useContext(Ctx);

export function UnreadProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const [counts, setCounts] = useState<Record<string, number>>({});
  const open = useRef(new Map<string, number>()); // group -> chats showing it

  const refresh = useCallback(async () => {
    if (!me) return setCounts({});
    const { data, error } = await supabase.rpc("my_unread");
    if (error || !data) return;
    const next: Record<string, number> = {};
    for (const r of data as { group_id: string; unread: number }[]) if (!open.current.get(r.group_id)) next[r.group_id] = r.unread;
    setCounts(next);
  }, [me]);

  const markRead = useCallback((groupId: string, upto?: number) => {
    setCounts((c) => (c[groupId] ? { ...c, [groupId]: 0 } : c));
    supabase.rpc("mark_group_read", { g: groupId, upto: upto ?? null }).then(() => {});
  }, []);

  const showing = useCallback(
    (groupId: string) => {
      open.current.set(groupId, (open.current.get(groupId) ?? 0) + 1);
      markRead(groupId);
      return () => {
        const n = (open.current.get(groupId) ?? 1) - 1;
        if (n > 0) open.current.set(groupId, n);
        else open.current.delete(groupId);
      };
    },
    [markRead],
  );

  useEffect(() => {
    if (!me) return;
    refresh();
    // New messages in any of my groups (the server only sends me those).
    const ch = supabase
      .channel(`unread-${me}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (p) => {
        const m = p.new as { id: number; group_id: string; user_id: string | null };
        if (m.user_id === me) return;
        if (open.current.get(m.group_id)) return markRead(m.group_id, m.id);
        setCounts((c) => ({ ...c, [m.group_id]: (c[m.group_id] ?? 0) + 1 }));
      })
      .subscribe((st) => st === "SUBSCRIBED" && refresh()); // catch up after a reconnect
    const sub = AppState.addEventListener("change", (s) => s === "active" && refresh());
    return () => {
      supabase.removeChannel(ch);
      sub.remove();
    };
  }, [me, refresh, markRead]);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return <Ctx.Provider value={{ counts, total, refresh, showing, markRead }}>{children}</Ctx.Provider>;
}
