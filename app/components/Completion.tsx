import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { PLAYER_COLORS, useTheme } from "../lib/theme";

const useNative = Platform.OS !== "web";

export type Score = {
  user_id: string;
  display_name: string;
  points: number;
  words: number;
};

/** Group puzzles: everyone who scored on this puzzle, most points first. */
export function Scoreboard({
  rows,
  me,
  colors,
  title = "THIS PUZZLE",
}: {
  rows: Score[];
  me: string;
  colors: Record<string, string>;
  title?: string;
}) {
  const t = useTheme();
  if (!rows.length) return null;
  const medal = ["🥇", "🥈", "🥉"];
  return (
    <View
      style={{
        alignSelf: "stretch",
        borderTopWidth: 1,
        borderTopColor: t.line,
        paddingTop: 10,
        gap: 6,
      }}
      testID="scoreboard"
    >
      <Text
        style={{
          color: t.muted,
          fontSize: 12,
          fontWeight: "700",
          letterSpacing: 0.8,
        }}
      >
        {title}
      </Text>
      {rows.map((r, i) => {
        const mine = r.user_id === me;
        return (
          <View
            key={r.user_id}
            testID={`score-${i}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingVertical: 4,
              paddingHorizontal: 8,
              borderRadius: 8,
              backgroundColor: mine ? t.selectedWord : "transparent",
            }}
          >
            <Text
              style={{
                width: 22,
                textAlign: "center",
                color: t.muted,
                fontWeight: "700",
              }}
            >
              {medal[i] ?? i + 1}
            </Text>
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: colors[r.user_id] ?? t.muted,
              }}
            />
            <Text
              style={{
                flex: 1,
                color: t.text,
                fontWeight: mine ? "700" : "500",
              }}
              numberOfLines={1}
            >
              {mine ? "You" : r.display_name}
            </Text>
            <Text style={{ color: t.muted, fontSize: 12 }}>
              {r.words} word{r.words === 1 ? "" : "s"}
            </Text>
            <Text
              style={{
                color: t.text,
                fontWeight: "800",
                minWidth: 44,
                textAlign: "right",
              }}
            >
              {r.points}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** A short burst of confetti falling over its container. */
function Confetti({ height }: { height: number }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: Math.random() * 100,
        drift: (Math.random() - 0.5) * 120,
        spin: (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540),
        delay: Math.random() * 350,
        duration: 1500 + Math.random() * 1100,
        color: PLAYER_COLORS[i % PLAYER_COLORS.length],
        w: 6 + Math.random() * 5,
        round: i % 3 === 0,
      })),
    [],
  );
  const values = useRef(pieces.map(() => new Animated.Value(0))).current;
  useEffect(() => {
    Animated.parallel(
      values.map((v, i) =>
        Animated.timing(v, {
          toValue: 1,
          duration: pieces[i].duration,
          delay: pieces[i].delay,
          easing: Easing.in(Easing.quad),
          useNativeDriver: useNative,
        }),
      ),
    ).start();
  }, [values, pieces]);
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      testID="confetti"
    >
      {pieces.map((p, i) => {
        const v = values[i];
        return (
          <Animated.View
            key={i}
            style={{
              position: "absolute",
              top: -16,
              left: `${p.left}%`,
              width: p.w,
              height: p.round ? p.w : p.w * 1.8,
              borderRadius: p.round ? p.w / 2 : 1.5,
              backgroundColor: p.color,
              opacity: v.interpolate({
                inputRange: [0, 0.8, 1],
                outputRange: [1, 1, 0],
              }),
              transform: [
                {
                  translateY: v.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, height + 32],
                  }),
                },
                {
                  translateX: v.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, p.drift],
                  }),
                },
                {
                  rotate: v.interpolate({
                    inputRange: [0, 1],
                    outputRange: ["0deg", `${p.spin}deg`],
                  }),
                },
              ],
            }}
          />
        );
      })}
    </View>
  );
}

/**
 * Opt-in for the daily puzzle email, at the bottom of the "Solved!" card.
 * Shown until someone has opted in (then it stays for this card so they can
 * untick it); hidden offline or signed out.
 */
function DailyEmailOptIn() {
  const t = useTheme();
  const [on, setOn] = useState<boolean | null>(null);
  const [offered, setOffered] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.rpc("my_notification_prefs").then(({ data, error }) => {
      if (error || !data) return;
      setOn(!!(data as { daily_email: boolean }).daily_email);
      setOffered(!(data as { daily_email: boolean }).daily_email);
    });
  }, []);
  if (on === null || !offered) return null;
  async function toggle() {
    const next = !on;
    setOn(next);
    setBusy(true);
    const { error } = await supabase.rpc("set_daily_email", { enabled: next });
    setBusy(false);
    if (error) setOn(!next);
  }
  return (
    <Pressable
      onPress={toggle}
      disabled={busy}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      testID="daily-email-optin"
      style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "stretch", borderTopWidth: 1, borderTopColor: t.line, paddingTop: 12, marginTop: 4 }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 5,
          borderWidth: 2,
          borderColor: on ? t.accent : t.muted,
          backgroundColor: on ? t.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {on && <Ionicons name="checkmark" size={16} color={t.accentText} />}
      </View>
      <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Email me each morning when the daily puzzle is ready</Text>
    </Pressable>
  );
}

/**
 * The "Solved!" card, laid over the finished puzzle (which shows dimmed
 * behind it). `celebrate`: the puzzle was just finished while watching, so the
 * card pops in with confetti; opening an already-finished puzzle just fades it in.
 */
export function Completion({
  time,
  points,
  scoreboard,
  me = "",
  colors = {},
  celebrate,
  onHide,
  onShare,
  children,
}: {
  time: string;
  points: number | null;
  /** Group puzzles: everyone who scored (null: solo, or still loading). */
  scoreboard?: Score[] | null;
  me?: string;
  colors?: Record<string, string>;
  celebrate: boolean;
  onHide: () => void;
  /** Share a spoiler-free result; says whether it was shared or copied. */
  onShare?: () => Promise<"shared" | "copied">;
  children?: React.ReactNode;
}) {
  const t = useTheme();
  const [h, setH] = useState(0);
  const [calm, setCalm] = useState(false);
  const [shareNote, setShareNote] = useState("");
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((r) => r && setCalm(true))
      .catch(() => {});
  }, []);
  const show = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(celebrate ? 0 : 1)).current;
  useEffect(() => {
    Animated.timing(show, {
      toValue: 1,
      duration: 250,
      useNativeDriver: useNative,
    }).start();
    if (celebrate)
      Animated.spring(pop, {
        toValue: 1,
        friction: 5,
        tension: 80,
        delay: 150,
        useNativeDriver: useNative,
      }).start();
  }, [show, pop, celebrate]);

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: show,
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
          zIndex: 10,
        },
      ]}
      onLayout={(e: LayoutChangeEvent) => setH(e.nativeEvent.layout.height)}
      testID="completion"
    >
      <Pressable
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: t.bg, opacity: 0.55 },
        ]}
        onPress={onHide}
        accessibilityLabel="Show the finished puzzle"
      />
      {celebrate && !calm && h > 0 && <Confetti height={h} />}
      <Animated.View
        style={{
          width: "100%",
          maxWidth: 360,
          maxHeight: "100%",
          backgroundColor: t.card,
          borderColor: t.line,
          borderWidth: 1,
          borderRadius: 16,
          overflow: "hidden",
          shadowColor: "#000",
          shadowOpacity: 0.2,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
          elevation: 8,
          transform: [
            {
              scale: pop.interpolate({
                inputRange: [0, 1],
                outputRange: [0.6, 1],
              }),
            },
          ],
        }}
      >
        {/* Scrolls when a big group's scoreboard makes it taller than the screen. */}
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 12, alignItems: "center" }}
        >
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 28,
              backgroundColor: t.success,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="checkmark" size={34} color="#fff" />
          </View>
          <Text style={{ color: t.text, fontSize: 22, fontWeight: "800" }}>
            Solved!
          </Text>
          <Text style={{ color: t.muted, fontSize: 15 }} testID="solved-time">
            in {time}
          </Text>
          {points !== null && (
            <Text
              style={{ color: t.text, fontSize: 17, fontWeight: "700" }}
              testID="game-points"
            >
              You earned {points} point{points === 1 ? "" : "s"}
            </Text>
          )}
          {scoreboard && (
            <Scoreboard rows={scoreboard} me={me} colors={colors} />
          )}
          <View style={{ alignSelf: "stretch", gap: 8, alignItems: "center" }}>
            {onShare && (
              <Pressable
                onPress={async () => {
                  const how = await onShare().catch(() => null);
                  setShareNote(how === "copied" ? "Copied! Paste it anywhere." : "");
                }}
                accessibilityRole="button"
                testID="share-result"
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: t.line, backgroundColor: pressed ? t.selectedWord : t.card })}
              >
                <Ionicons name="share-outline" size={18} color={t.text} />
                <Text style={{ color: t.text, fontWeight: "600" }}>Share result</Text>
              </Pressable>
            )}
            {shareNote ? (
              <Text style={{ color: t.muted, fontSize: 13 }} testID="share-note">
                {shareNote}
              </Text>
            ) : null}
            {children}
          </View>
          <Pressable onPress={onHide} testID="hide-completion" hitSlop={8}>
            <Text style={{ color: t.muted, textDecorationLine: "underline" }}>
              See the finished puzzle
            </Text>
          </Pressable>
          <DailyEmailOptIn />
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}
