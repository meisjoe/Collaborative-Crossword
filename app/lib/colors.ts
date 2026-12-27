// Color math for letter colors, matching the database's color_problem()
// (supabase/migrations/20261227010000_custom_colors.sql): how different two
// colors look, and whether one reads well on a white square.

export type ColorRules = { min_distance: number; min_contrast: number; reserved: string[] };
export const DEFAULT_RULES: ColorRules = { min_distance: 20, min_contrast: 2.8, reserved: ["#3a6fd9", "#d93a3a", "#1d1d1b"] };

const channel = (h: string, i: number) => {
  const c = parseInt(h.slice(i, i + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export const isHex = (h: string) => /^#[0-9a-f]{6}$/.test(h);

/** "2F9E6B", "#2f9e6b" or "#29b" -> "#2f9e6b" (null if it isn't a color). */
export function normalizeHex(input: string): string | null {
  let h = input.trim().toLowerCase();
  if (!h.startsWith("#")) h = "#" + h;
  if (/^#[0-9a-f]{3}$/.test(h)) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
  return isHex(h) ? h : null;
}

function lab(h: string): [number, number, number] {
  const r = channel(h, 1), g = channel(h, 3), b = channel(h, 5);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** How different two colors look (CIE76; under ~20 reads as "the same color"). */
export function colorDistance(a: string, b: string): number {
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Contrast ratio against white. */
export function contrastWithWhite(h: string): number {
  const l = 0.2126 * channel(h, 1) + 0.7152 * channel(h, 3) + 0.0722 * channel(h, 5);
  return 1.05 / (l + 0.05);
}

export type ColorCheck = { ok: true } | { ok: false; reason: "too_light" | "reserved" | "taken"; by?: string };

/**
 * Can I use this color? `others` are the colors other members already use.
 * Palette colors are pre-checked for readability, so only proximity applies.
 */
export function checkColor(c: string, others: { color: string | null; name: string }[], rules: ColorRules, fromPalette = false): ColorCheck {
  if (!fromPalette) {
    if (contrastWithWhite(c) < rules.min_contrast) return { ok: false, reason: "too_light" };
    if (rules.reserved.some((r) => colorDistance(c, r) < rules.min_distance)) return { ok: false, reason: "reserved" };
  }
  const near = others.find((o) => o.color && colorDistance(c, o.color) < rules.min_distance);
  return near ? { ok: false, reason: "taken", by: near.name } : { ok: true };
}

export function colorCheckText(check: ColorCheck): string {
  if (check.ok) return "";
  if (check.reason === "too_light") return "Too light to read on a white square";
  if (check.reason === "reserved") return "Too close to the blue or red the grid uses for revealed and wrong letters";
  return `Too close to ${check.by}'s color`;
}

/** #rrggbb from hue (0-360), saturation and lightness (0-1). */
export function hsl(hue: number, s: number, l: number): string {
  const k = (n: number) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return "#" + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

/**
 * More colors for the picker: for each of 24 hues, the brightest shade that
 * still reads on white, a middle one and a deep one; minus any near the grid's
 * reserved blue and red; plus a few greys.
 */
export const CUSTOM_SWATCHES: string[] = (() => {
  const rows: string[][] = [[], [], []];
  for (let hue = 0; hue < 360; hue += 15) {
    let l = 0.6;
    while (l > 0.2 && contrastWithWhite(hsl(hue, 0.8, l)) < DEFAULT_RULES.min_contrast + 0.3) l -= 0.01;
    rows.forEach((row, i) => {
      const c = hsl(hue, 0.8, l - 0.08 * i);
      if (!DEFAULT_RULES.reserved.some((r) => colorDistance(c, r) < DEFAULT_RULES.min_distance)) row.push(c);
    });
  }
  return [...rows.flat(), "#78716c", "#57534e", "#475569"];
})();
