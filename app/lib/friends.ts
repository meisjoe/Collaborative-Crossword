import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { supabase } from "./supabase";
import { useAuth } from "./auth";
import type { Profile } from "./types";

export function useFriends() {
  const { session } = useAuth();
  const [friends, setFriends] = useState<Profile[]>([]);
  const load = useCallback(async () => {
    if (!session) return;
    const me = session.user.id;
    const { data } = await supabase.from("friendships").select("user_a, user_b");
    const ids = (data ?? []).map((f) => (f.user_a === me ? f.user_b : f.user_a));
    if (!ids.length) return setFriends([]);
    const { data: people } = await supabase.from("profiles").select("*").in("id", ids).order("display_name");
    setFriends(people ?? []);
  }, [session]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  return { friends, reload: load };
}


export type Suggestion = { user_id: string; display_name: string; shared_groups: string[]; puzzles_together: number; requested: boolean };
export type FriendRequest = { user_id: string; display_name: string; shared_groups: string[]; created_at: string };

/** People from your current groups who aren't friends yet, and requests waiting for you. */
export function useFriendSuggestions() {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const load = useCallback(async () => {
    const [s, r] = await Promise.all([supabase.rpc("friend_suggestions"), supabase.rpc("incoming_friend_requests")]);
    setSuggestions((s.data as Suggestion[]) ?? []);
    setRequests((r.data as FriendRequest[]) ?? []);
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  return { suggestions, requests, reload: load };
}
