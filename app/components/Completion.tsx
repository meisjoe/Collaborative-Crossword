import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { PLAYER_COLORS, useTheme } from "../lib/theme";

const useNative = Platform.OS !== "web";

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
        Animated.timing(v, { toValue: 1, duration: pieces[i].duration, delay: pieces[i].delay, easing: Easing.in(Easing.quad), useNativeDriver: useNative }),
      ),
    ).start();
  }, [values, pieces]);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="confetti">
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
              opacity: v.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }),
              transform: [
                { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, height + 32] }) },
                { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, p.drift] }) },
                { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ["0deg", `${p.spin}deg`] }) },
              ],
            }}
          />
        );
      })}
    </View>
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
  celebrate,
  onHide,
  children,
}: {
  time: string;
  points: number | null;
  celebrate: boolean;
  onHide: () => void;
  children?: React.ReactNode;
}) {
  const t = useTheme();
  const [h, setH] = useState(0);
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.().then((r) => r && setCalm(true)).catch(() => {});
  }, []);
  const show = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(celebrate ? 0 : 1)).current;
  useEffect(() => {
    Animated.timing(show, { toValue: 1, duration: 250, useNativeDriver: useNative }).start();
    if (celebrate) Animated.spring(pop, { toValue: 1, friction: 5, tension: 80, delay: 150, useNativeDriver: useNative }).start();
  }, [show, pop, celebrate]);

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { opacity: show, alignItems: "center", justifyContent: "center", padding: 16, zIndex: 10 }]}
      onLayout={(e: LayoutChangeEvent) => setH(e.nativeEvent.layout.height)}
      testID="completion"
    >
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, opacity: 0.55 }]} onPress={onHide} accessibilityLabel="Show the finished puzzle" />
      {celebrate && !calm && h > 0 && <Confetti height={h} />}
      <Animated.View
        style={{
          width: "100%",
          maxWidth: 360,
          backgroundColor: t.card,
          borderColor: t.line,
          borderWidth: 1,
          borderRadius: 16,
          padding: 20,
          gap: 12,
          alignItems: "center",
          shadowColor: "#000",
          shadowOpacity: 0.2,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
          elevation: 8,
          transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
        }}
      >
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: t.success, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="checkmark" size={34} color="#fff" />
        </View>
        <Text style={{ color: t.text, fontSize: 22, fontWeight: "800" }}>Solved!</Text>
        <Text style={{ color: t.muted, fontSize: 15 }} testID="solved-time">
          in {time}
        </Text>
        {points !== null && (
          <Text style={{ color: t.text, fontSize: 17, fontWeight: "700" }} testID="game-points">
            You earned {points} point{points === 1 ? "" : "s"}
          </Text>
        )}
        <View style={{ alignSelf: "stretch", gap: 8, alignItems: "center" }}>{children}</View>
        <Pressable onPress={onHide} testID="hide-completion" hitSlop={8}>
          <Text style={{ color: t.muted, textDecorationLine: "underline" }}>See the finished puzzle</Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}
