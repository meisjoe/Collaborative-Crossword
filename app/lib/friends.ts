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

