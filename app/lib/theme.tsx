import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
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

// High contrast: pure black and white, strong outlines, darker accents.
const contrastLight: typeof light = {
  bg: "#ffffff",
  card: "#ffffff",
  text: "#000000",
  muted: "#333333",
  line: "#000000",
  gridLine: "#000000",
  black: "#000000",
  accent: "#8f2c00",
  accentText: "#ffffff",
  selectedCell: "#fff09a",
  selectedWord: "#c9e6ff",
  wrong: "#b00000",
  revealed: "#0036a8",
  success: "#00632b",
  gold: "#6e4600",
  expert: "#4a1a8c",
};

const contrastDark: typeof light = {
  bg: "#000000",
  card: "#1a1a1a",
  text: "#ffffff",
  muted: "#d6d6d6",
  line: "#ffffff",
  gridLine: "#ffffff",
  black: "#000000",
  accent: "#ffb48a",
  accentText: "#000000",
  selectedCell: "#4d3d00",
  selectedWord: "#262660",
  wrong: "#ff8080",
  revealed: "#a3c2ff",
  success: "#7cf0ac",
  gold: "#ffd75e",
  expert: "#d9c2ff",
};

export type Theme = typeof light;
export type Appearance = "system" | "light" | "dark";

const KEY = "appearance";
const TEXT_KEY = "clue-text-size";
const CONTRAST_KEY = "high-contrast";
const SAFE_KEY = "color-blind-safe";

/** How big clue text is (for people who find it small): a multiplier on the usual sizes. */
export type TextSize = "normal" | "large" | "larger" | "largest";
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.2, larger: 1.4, largest: 1.65 };

const AppearanceContext = createContext<{
  preference: Appearance;
  setPreference: (a: Appearance) => void;
  scheme: "light" | "dark";
  textSize: TextSize;
  setTextSize: (s: TextSize) => void;
  highContrast: boolean;
  setHighContrast: (v: boolean) => void;
  colorSafe: boolean;
  setColorSafe: (v: boolean) => void;
}>({
  preference: "system",
  setPreference: () => {},
  scheme: "light",
  textSize: "normal",
  setTextSize: () => {},
  highContrast: false,
  setHighContrast: () => {},
  colorSafe: false,
  setColorSafe: () => {},
});

/** Light, dark, or follow the device; clue text size; high contrast; color-blind-safe letters. Saved on this device. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<Appearance>("system");
  const [textSize, setSize] = useState<TextSize>("normal");
  const [highContrast, setContrast] = useState(false);
  const [colorSafe, setSafe] = useState(false);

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
    AsyncStorage.getItem(CONTRAST_KEY)
      .then((v) => setContrast(v === "1"))
      .catch(() => {});
    AsyncStorage.getItem(SAFE_KEY)
      .then((v) => setSafe(v === "1"))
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

  const setHighContrast = (v: boolean) => {
    setContrast(v);
    AsyncStorage.setItem(CONTRAST_KEY, v ? "1" : "0").catch(() => {});
  };

  const setColorSafe = (v: boolean) => {
    setSafe(v);
    AsyncStorage.setItem(SAFE_KEY, v ? "1" : "0").catch(() => {});
  };

  const scheme = preference === "system" ? (system === "dark" ? "dark" : "light") : preference;
  return (
    <AppearanceContext.Provider value={{ preference, setPreference, scheme, textSize, setTextSize, highContrast, setHighContrast, colorSafe, setColorSafe }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export const useAppearance = () => useContext(AppearanceContext);
/** Multiply clue text sizes by this. */
export const useTextScale = () => TEXT_SCALE[useAppearance().textSize];

export function themeFor(scheme: "light" | "dark", highContrast = false): Theme {
  if (highContrast) return scheme === "dark" ? contrastDark : contrastLight;
  return scheme === "dark" ? dark : light;
}

export function useTheme(): Theme {
  const { scheme, highContrast } = useAppearance();
  return themeFor(scheme, highContrast);
}

// Each player in a game gets a color for their cursor and letters.
// No blue here: blue marks revealed letters.
export const PLAYER_COLORS = ["#2f9e6b", "#c2410c", "#9333ea", "#db2777", "#ca8a04", "#0d9488", "#be123c", "#4b5563"];

// Letter colors for people with color blindness: based on the Okabe-Ito set,
// which stays distinct with red-green and blue-yellow color blindness. Darker
// on light backgrounds and lighter on dark ones so letters stay readable.
export const SAFE_COLORS = {
  // Blue comes later in the order: revealed letters are blue too.
  light: ["#d55e00", "#007a5a", "#aa3377", "#8a6100", "#4b2a8f", "#0072b2", "#000000", "#5e5e5e"],
  dark: ["#ff8c42", "#2ec4a0", "#e88bc4", "#f0e442", "#b39dff", "#56b4e9", "#ffffff", "#a8a8a8"],
};

/**
 * Player colors as shown on this device. With color-blind-safe letters on,
 * each player gets the next color from the safe set instead of their chosen
 * one (in a steady order, so the same group looks the same each time).
 */
export function useDisplayColors(colors: Record<string, string>): Record<string, string> {
  const { colorSafe, scheme } = useAppearance();
  return useMemo(() => {
    if (!colorSafe) return colors;
    const set = SAFE_COLORS[scheme];
    const out: Record<string, string> = {};
    Object.keys(colors).forEach((id, i) => (out[id] = set[i % set.length]));
    return out;
  }, [colors, colorSafe, scheme]);
}
