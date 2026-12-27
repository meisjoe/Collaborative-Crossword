import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { CUSTOM_SWATCHES, DEFAULT_RULES, checkColor, colorCheckText, type ColorRules } from "../lib/colors";
import { Body, ErrorText, Heading } from "./ui";

type Member = { id: string; display_name: string; color: string | null };

/**
 * Pick your letter and cursor color in a group: tap any bubble. Colors too
 * close to another member's are hidden. Your recent picks from the
 * bigger set come first, so they're easy to find again.
 */
export function ColorPicker({ groupId, me, members, onChanged }: { groupId: string; me: string; members: Member[]; onChanged: () => void }) {
  const t = useTheme();
  const [palette, setPalette] = useState<string[]>([]);
  const [rules, setRules] = useState<ColorRules>(DEFAULT_RULES);
  const [recent, setRecent] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showMore, setShowMore] = useState(false);

  const loadRecent = () => supabase.rpc("my_recent_colors").then(({ data }) => setRecent((data as string[]) ?? []));
  useEffect(() => {
    supabase.rpc("player_colors").then(({ data }) => setPalette((data as string[]) ?? []));
    supabase.rpc("color_rules").then(({ data }) => {
      if (data) setRules({ min_distance: Number(data.min_distance), min_contrast: Number(data.min_contrast), reserved: data.reserved ?? DEFAULT_RULES.reserved });
    });
    loadRecent();
  }, []);

  const mine = members.find((m) => m.id === me)?.color ?? null;
  const others = useMemo(() => members.filter((m) => m.id !== me).map((m) => ({ color: m.color, name: m.display_name })), [members, me]);
  const exactOwner = (c: string) => members.find((m) => m.color === c && m.id !== me);
  // Recent picks outside the palette; my current one first if it's custom.
  const recentRow = useMemo(() => {
    const list = recent.filter((c) => !palette.includes(c));
    return mine && !palette.includes(mine) && !list.includes(mine) ? [mine, ...list] : list;
  }, [recent, palette, mine]);
  const more = CUSTOM_SWATCHES.filter((c) => !recentRow.includes(c));

  async function use(c: string) {
    if (c === mine || busy) return;
    setError("");
    setBusy(true);
    const { error } = await supabase.rpc("set_my_color", { g: groupId, new_color: c });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    loadRecent();
    onChanged();
  }

  // Colors too close to someone else's are left out (except my own).
  const usable = (c: string, fromPalette: boolean) => c === mine || checkColor(c, others, rules, fromPalette).ok;

  const bubble = (c: string, prefix: string, fromPalette: boolean, size = 40) => {
    const owner = exactOwner(c);
    const result = checkColor(c, others, rules, fromPalette);
    const selected = c === mine;
    return (
      <Pressable
        key={c}
        onPress={() => use(c)}
        disabled={busy || (!result.ok && !selected)}
        accessibilityRole="radio"
        accessibilityState={{ selected, disabled: !result.ok }}
        accessibilityLabel={owner ? `Color taken by ${owner.display_name}` : selected ? "Your color" : result.ok ? "Choose this color" : colorCheckText(result)}
        testID={`${prefix}-${c}`}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: c,
          opacity: result.ok || selected ? 1 : 0.28,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: selected ? 3 : 0,
          borderColor: t.text,
        }}
      >
        {selected ? (
          <Ionicons name="checkmark" size={size / 2} color="#fff" />
        ) : owner ? (
          <Text style={{ color: "#fff", fontWeight: "700" }}>{owner.display_name.slice(0, 1).toUpperCase()}</Text>
        ) : !result.ok ? (
          <Ionicons name="close" size={size / 2.5} color="#fff" />
        ) : null}
      </Pressable>
    );
  };

  const label = (text: string) => <Body muted style={{ fontSize: 13, fontWeight: "600", marginTop: 6 }}>{text}</Body>;
  const row = (children: React.ReactNode, testID?: string, gap = 10) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap }} testID={testID}>{children}</View>
  );

  return (
    <View style={{ gap: 8 }}>
      <Heading>Your color</Heading>
      <Body muted style={{ fontSize: 14 }}>
        Your letters and cursor show in this color in this group's puzzles. Colors too close to someone else's aren't shown.
      </Body>
      {row(palette.filter((c) => usable(c, true)).map((c) => bubble(c, "color", true)))}
      {recentRow.some((c) => usable(c, false)) && (
        <>
          {label("Recent")}
          {row(recentRow.filter((c) => usable(c, false)).map((c) => bubble(c, "recent", false)), "recent-colors")}
        </>
      )}
      <Pressable
        onPress={() => setShowMore((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: showMore }}
        testID="more-colors-toggle"
        style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, marginTop: 4 }}
      >
        <Ionicons name="color-palette-outline" size={18} color={t.accent} />
        <Text style={{ color: t.accent, fontWeight: "600", fontSize: 15 }}>More colors</Text>
        <Ionicons name={showMore ? "chevron-up" : "chevron-down"} size={18} color={t.accent} />
      </Pressable>
      {showMore && row(more.filter((c) => usable(c, false)).map((c) => bubble(c, "swatch", false, 34)), "more-colors", 8)}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
