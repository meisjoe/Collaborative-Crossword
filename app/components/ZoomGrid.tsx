import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTheme } from "../lib/theme";
import { Grid } from "./Grid";

type GridProps = Omit<React.ComponentProps<typeof Grid>, "cellSize">;

// Smallest square that's comfortable to tap with a finger.
const TAP_SIZE = 34;

/**
 * The grid for phones: fills the space it's given. When the whole grid would
 * make squares too small to tap (big puzzles), it zooms in and scrolls to keep
 * the selected square in view; a button toggles between zoomed and whole-grid.
 */
export function ZoomGrid(props: GridProps) {
  const t = useTheme();
  const n = props.a.n;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const fit = box.w ? Math.floor(Math.min(box.w - 2, box.h - 2) / n) : 0;
  const needsZoom = fit > 0 && fit < TAP_SIZE - 6;
  const [zoomed, setZoomed] = useState<boolean | null>(null);
  const isZoomed = zoomed ?? needsZoom;
  const cell = isZoomed ? Math.max(TAP_SIZE, fit) : Math.max(12, Math.min(fit, 72));

  const vertical = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const horizontal = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Keep the selected square (and the rest of its word, when it fits) in view.
  useEffect(() => {
    if (!isZoomed || !box.w) return;
    const row = Math.floor(props.selected / n);
    const col = props.selected % n;
    const x = Math.max(0, Math.min(col * cell + cell / 2 - box.w / 2, n * cell + 2 - box.w));
    const y = Math.max(0, Math.min(row * cell + cell / 2 - box.h / 2, n * cell + 2 - box.h));
    horizontal.current?.scrollTo({ x, animated: true });
    vertical.current?.scrollTo({ y, animated: true });
  }, [props.selected, isZoomed, cell, box.w, box.h, n]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (Math.abs(width - box.w) > 1 || Math.abs(height - box.h) > 1) setBox({ w: width, h: height });
  };

  return (
    <View style={{ flex: 1, alignSelf: "stretch" }} onLayout={onLayout} testID="grid-viewport">
      {box.w > 0 && (
        <ScrollView ref={vertical} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }} scrollEnabled={isZoomed} showsVerticalScrollIndicator={false}>
          <ScrollView
            ref={horizontal}
            horizontal
            contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
            scrollEnabled={isZoomed}
            showsHorizontalScrollIndicator={false}
          >
            <Grid {...props} cellSize={cell} />
          </ScrollView>
        </ScrollView>
      )}
      {(needsZoom || zoomed) && (
        <Pressable
          onPress={() => setZoomed(!isZoomed)}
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
          <Ionicons name={isZoomed ? "contract-outline" : "expand-outline"} size={20} color={t.text} />
        </Pressable>
      )}
    </View>
  );
}
