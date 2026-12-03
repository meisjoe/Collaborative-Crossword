import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const light = {
  bg: "#faf9f6",
  card: "#ffffff",
  text: "#1d1d1b",
  muted: "#6b6a66",
  line: "#d9d6cf",
  gridLine: "#1d1d1b",
  black: "#1d1d1b",
  accent: "#b4441c",
  accentText: "#ffffff",
  selectedCell: "#f6d36b",
  selectedWord: "#fbeec2",
  wrong: "#d93a3a",
  revealed: "#3a6fd9",
  success: "#2f7d4f",
  gold: "#b7791f",
  expert: "#6b3fa0",
};

const dark: typeof light = {
  bg: "#171716",
  card: "#222220",
  text: "#ecebe6",
  muted: "#9c9a94",
  line: "#3a3936",
  gridLine: "#5c5b57",
  black: "#000000",
  accent: "#f08a5d",
  accentText: "#171716",
  selectedCell: "#8a6d12",
  selectedWord: "#3d3520",
  wrong: "#ff6b6b",
  revealed: "#7aa2ff",
  success: "#5cc489",
  gold: "#f2c14e",
  expert: "#b393ff",
};

export type Theme = typeof light;
export type Appearance = "system" | "light" | "dark";

const KEY = "appearance";
const TEXT_KEY = "clue-text-size";

/** How big clue text is (for people who find it small): a multiplier on the usual sizes. */
export type TextSize = "normal" | "large" | "larger" | "largest";
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.2, larger: 1.4, largest: 1.65 };

const AppearanceContext = createContext<{
  preference: Appearance;
  setPreference: (a: Appearance) => void;
  scheme: "light" | "dark";
  textSize: TextSize;
  setTextSize: (s: TextSize) => void;
}>({
  preference: "system",
  setPreference: () => {},
  scheme: "light",
  textSize: "normal",
  setTextSize: () => {},
});

/** Light, dark, or follow the device; and the clue text size. Saved on this device. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<Appearance>("system");
  const [textSize, setSize] = useState<TextSize>("normal");

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (v === "light" || v === "dark" || v === "system") setPref(v);
      })
      .catch(() => {});
    AsyncStorage.getItem(TEXT_KEY)
      .then((v) => {
        if (v && v in TEXT_SCALE) setSize(v as TextSize);
      })
      .catch(() => {});
  }, []);

  const setPreference = (a: Appearance) => {
    setPref(a);
    AsyncStorage.setItem(KEY, a).catch(() => {});
  };

  const setTextSize = (v: TextSize) => {
    setSize(v);
    AsyncStorage.setItem(TEXT_KEY, v).catch(() => {});
  };

  const scheme = preference === "system" ? (system === "dark" ? "dark" : "light") : preference;
  return <AppearanceContext.Provider value={{ preference, setPreference, scheme, textSize, setTextSize }}>{children}</AppearanceContext.Provider>;
}

export const useAppearance = () => useContext(AppearanceContext);
/** Multiply clue text sizes by this. */
export const useTextScale = () => TEXT_SCALE[useAppearance().textSize];

export function useTheme(): Theme {
  return useAppearance().scheme === "dark" ? dark : light;
}

// Each player in a game gets a color for their cursor and letters.
// No blue here: blue marks revealed letters.
export const PLAYER_COLORS = ["#2f9e6b", "#c2410c", "#9333ea", "#db2777", "#ca8a04", "#0d9488", "#be123c", "#4b5563"];
