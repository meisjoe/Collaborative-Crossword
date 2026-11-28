import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { Body, ErrorText, Heading } from "./ui";

/**
 * Pick your letter and cursor color in a group. Colors other members are using
 * show their initial and can't be picked.
 */
export function ColorPicker({
  groupId,
  me,
  members,
  onChanged,
}: {
  groupId: string;
  me: string;
  members: { id: string; display_name: string; color: string | null }[];
  onChanged: () => void;
}) {
  const t = useTheme();
  const [palette, setPalette] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    supabase.rpc("player_colors").then(({ data }) => setPalette((data as string[]) ?? []));
  }, []);

  const mine = members.find((m) => m.id === me)?.color;
  const takenBy = (c: string) => members.find((m) => m.color === c && m.id !== me);

  async function pick(c: string) {
    if (c === mine || takenBy(c)) return;
    setError("");
    setBusy(c);
    const { error } = await supabase.rpc("set_my_color", { g: groupId, new_color: c });
    setBusy(null);
    if (error) setError(friendlyError(error));
    onChanged();
  }

  return (
    <View style={{ gap: 8 }}>
      <Heading>Your color</Heading>
      <Body muted style={{ fontSize: 14 }}>
        Your letters and cursor show in this color in this group's puzzles.
      </Body>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {palette.map((c) => {
          const other = takenBy(c);
          const selected = c === mine;
          return (
            <Pressable
              key={c}
              onPress={() => pick(c)}
              disabled={!!other || busy !== null}
              accessibilityRole="radio"
              accessibilityState={{ selected, disabled: !!other }}
              accessibilityLabel={other ? `Color taken by ${other.display_name}` : selected ? "Your color" : "Choose this color"}
              testID={`color-${c}`}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: c,
                opacity: other ? 0.3 : 1,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: selected ? 3 : 0,
                borderColor: t.text,
              }}
            >
              {selected ? (
                <Ionicons name="checkmark" size={20} color="#fff" />
              ) : other ? (
                <Text style={{ color: "#fff", fontWeight: "700" }}>{other.display_name.slice(0, 1).toUpperCase()}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
