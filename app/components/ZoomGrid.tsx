import { useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTheme } from "../lib/theme";
import { Grid } from "./Grid";

type GridProps = Omit<React.ComponentProps<typeof Grid>, "cellSize"> & {
  /** Shown right under the grid (the clue bar), so it sits against the grid's bottom edge, not the screen's. */
  below?: React.ReactNode;
};
const GAP = 6;

// Smallest square that's comfortable to tap with a finger.
const TAP_SIZE = 34;
// Biggest a pinch can make a square.
const MAX_CELL = 72;

/**
 * The grid for phones: fills the space it's given. When the whole grid would
 * make squares too small to tap (big puzzles), it zooms in and scrolls to keep
 * the selected square in view; a button toggles between zoomed and whole-grid.
 * Pinching (two fingers, or a trackpad pinch / Ctrl + scroll on a computer)
 * zooms anywhere in between.
 */
export function ZoomGrid({ below, ...props }: GridProps) {
  const t = useTheme();
  const n = props.a.n;
  // The space for the grid: everything given, less what goes under it.
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [belowH, setBelowH] = useState(0);
  const box = {
    w: area.w,
    h: Math.max(0, area.h - (below ? belowH + GAP : 0)),
  };
  const fit = box.w ? Math.floor(Math.min(box.w - 2, box.h - 2) / n) : 0;
  const needsZoom = fit > 0 && fit < TAP_SIZE - 6;
  const [zoomed, setZoomed] = useState<boolean | null>(null);
  const isPreset = zoomed ?? needsZoom;
  const whole = Math.max(12, Math.min(fit, MAX_CELL)); // the whole grid fits
  const [pinched, setPinched] = useState<number | null>(null); // a size chosen by pinching
  const clamp = (c: number) =>
    Math.round(Math.max(whole, Math.min(MAX_CELL, c)));
  const cell =
    pinched != null
      ? clamp(pinched)
      : isPreset
        ? Math.max(TAP_SIZE, fit)
        : whole;
  const isZoomed = cell > whole;

  // Two-finger pinch: scale from the size when the fingers went down.
  const pinch = useRef<{ d0: number; c0: number } | null>(null);
  const [pinching, setPinching] = useState(false);
  const spread = (e: GestureResponderEvent) => {
    const [a, b] = e.nativeEvent.touches;
    return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
  };
  const onTouchStart = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length === 2) {
      pinch.current = { d0: spread(e), c0: cell };
      setPinching(true);
    }
  };
  const onTouchMove = (e: GestureResponderEvent) => {
    if (!pinch.current || e.nativeEvent.touches.length !== 2) return;
    const next = clamp((pinch.current.c0 * spread(e)) / pinch.current.d0);
    if (next !== cell) setPinched(next);
  };
  const onTouchEnd = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length < 2 && pinch.current) {
      pinch.current = null;
      setPinching(false);
    }
  };

  // Computers: trackpad pinch arrives as Ctrl + scroll.
  const viewport = useRef<React.ComponentRef<typeof View>>(null);
  const cellRef = useRef(cell);
  cellRef.current = cell;
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const el = viewport.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setPinched(clamp(cellRef.current * Math.exp(-e.deltaY / 100)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.w, whole]);

  const vertical = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const horizontal = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Keep the selected square (and the rest of its word, when it fits) in view.
  useEffect(() => {
    if (!isZoomed || !box.w) return;
    const row = Math.floor(props.selected / n);
    const col = props.selected % n;
    const x = Math.max(
      0,
      Math.min(col * cell + cell / 2 - box.w / 2, n * cell + 2 - box.w),
    );
    const y = Math.max(
      0,
      Math.min(row * cell + cell / 2 - box.h / 2, n * cell + 2 - box.h),
    );
    horizontal.current?.scrollTo({ x, animated: true });
    vertical.current?.scrollTo({ y, animated: true });
  }, [props.selected, isZoomed, cell, box.w, box.h, n]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (Math.abs(width - area.w) > 1 || Math.abs(height - area.h) > 1)
      setArea({ w: width, h: height });
  };
  const onBelowLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (Math.abs(h - belowH) > 1) setBelowH(h);
  };
  // The grid takes only the height it needs (all of it when zoomed in), with the clue bar right under it.
  const gridH = Math.min(box.h, n * cell + 2);

  return (
    <View
      style={{ flex: 1, alignSelf: "stretch", gap: GAP }}
      onLayout={onLayout}
    >
      <View
        ref={viewport}
        style={{ height: box.w ? gridH : 0, alignSelf: "stretch" }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        testID="grid-viewport"
      >
        {box.w > 0 && (
          <ScrollView
            ref={vertical}
            style={{ flex: 1 }}
            contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
            scrollEnabled={isZoomed && !pinching}
            showsVerticalScrollIndicator={false}
          >
            <ScrollView
              ref={horizontal}
              horizontal
              contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
              scrollEnabled={isZoomed && !pinching}
              showsHorizontalScrollIndicator={false}
            >
              <Grid {...props} cellSize={cell} />
            </ScrollView>
          </ScrollView>
        )}
        {(needsZoom || zoomed != null || pinched != null) && (
          <Pressable
            onPress={() => {
              setPinched(null);
              setZoomed(!isZoomed);
            }}
            accessibilityLabel={isZoomed ? "Show whole grid" : "Zoom in"}
            testID="zoom-toggle"
            style={{
              position: "absolute",
              right: 8,
              bottom: 8,
              backgroundColor: t.card,
              borderColor: t.line,
              borderWidth: 1,
              borderRadius: 20,
              padding: 8,
            }}
          >
            <Ionicons
              name={isZoomed ? "contract-outline" : "expand-outline"}
              size={20}
              color={t.text}
            />
          </Pressable>
        )}
      </View>
      {below != null && <View onLayout={onBelowLayout}>{below}</View>}
    </View>
  );
}
