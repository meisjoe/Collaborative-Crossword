import { useEffect, useState } from "react";
import { Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";

/** A star that keeps a finished puzzle in your Favorites. */
export function FavoriteStar({
  puzzleId,
  initial,
  size = 26,
  onChange,
  testID = "favorite",
}: {
  puzzleId: string;
  /** Known state (archive rows); left out, it's looked up. */
  initial?: boolean;
  size?: number;
  onChange?: (on: boolean) => void;
  testID?: string;
}) {
  const t = useTheme();
  const [on, setOn] = useState<boolean | null>(initial ?? null);
  useEffect(() => {
    if (initial !== undefined) return setOn(initial);
    supabase.rpc("is_favorite", { pz: puzzleId }).then(({ data, error }) => !error && setOn(!!data));
  }, [puzzleId, initial]);
  if (on === null) return null;
  return (
    <Pressable
      onPress={async () => {
        const next = !on;
        setOn(next);
        const { error } = await supabase.rpc("set_favorite", { pz: puzzleId, fav: next });
        if (error) setOn(!next);
        else onChange?.(next);
      }}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={on ? "Remove from favorites" : "Add to favorites"}
      testID={testID}
    >
      <Ionicons name={on ? "star" : "star-outline"} size={size} color={on ? t.gold : t.muted} />
    </Pressable>
  );
}
