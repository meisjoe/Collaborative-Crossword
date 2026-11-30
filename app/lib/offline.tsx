// Offline play: puzzles kept on the device, letters typed without a
// connection, and syncing them when the connection comes back.
//
// While online the app keeps a download ("pack") of up to 5 unplayed puzzles
// per level plus the player's games in progress. Offline, letters are saved
// here with the time they were typed. Back online, they're sent to the server
// first (sync_offline), and only then is the pack refreshed, because the
// server only trusts typing times after the last download.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { supabase } from "./supabase";
import { useAuth } from "./auth";
import type { Cell, Game, Puzzle } from "./types";
import { gameTitle } from "./title";

export type Entry = { i: number; l: string; t: string }; // l = "" clears the square
export type Snapshot = { game: Game; puzzle: Puzzle; cells: Cell[] };
export type LocalGame = { local_id: string; puzzle: Puzzle; group_id: string | null; started_at: string };

type Store = {
  packedAt: string | null;
  puzzles: Puzzle[]; // downloaded, not started
  games: Record<string, Snapshot>; // server games, as last seen online
  local: Record<string, LocalGame>; // started offline, not synced yet
  pending: Record<string, Entry[]>; // letters typed offline, by game id (server or local)
  moved: Record<string, string>; // local id -> server game id, once synced
  groups: { id: string; name: string }[];
  notices: string[]; // what the last sync wants the player to know
  clockOffset: number; // server time minus this device's clock, in ms
  known: Record<string, number>; // per game: the last letter-log id this device has seen
  othersAt: Record<string, number>; // per game: when a sync found letters from elsewhere
};

const EMPTY: Store = { packedAt: null, puzzles: [], games: {}, local: {}, pending: {}, moved: {}, groups: [], notices: [], clockOffset: 0, known: {}, othersAt: {} };
const PER_LEVEL = 5;
const REPACK_MS = 30 * 60e3;
const TOPUP_MS = 5 * 60e3; // when the server had too few puzzles to fill the download
const PROBE_MS = 15e3; // only while offline, to notice the connection coming back
const FLUSH_MS = 60e3; // solo letters wait on the device at most this long
export const isLocalGame = (id: string) => id.startsWith("local-");

/** A request that failed because there was no connection (not a server refusal). */
export function isNetworkError(e: unknown) {
  const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as any).message) : String(e ?? "");
  return /fetch|network|load failed|timed? ?out|abort/i.test(msg);
}

type OfflineState = {
  online: boolean;
  ready: boolean;
  store: Store;
  /** Changes after each sync, so open screens can reload from the server. */
  syncedAt: number;
  noConnection: () => void;
  type: (gameId: string, idx: number, letter: string | null) => void;
  remember: (game: Game, puzzle: Puzzle, cells: Cell[]) => void;
  boardFor: (gameId: string) => Snapshot | null;
  start: (puzzleId: string, groupId: string | null) => string | null;
  dismissNotices: () => void;
  refresh: (force?: boolean) => Promise<void>;
  /** Letters and offline-started games on this device not yet on the server. */
  unsynced: () => number;
};

const Ctx = createContext<OfflineState | null>(null);
export function useOffline() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOffline outside OfflineProvider");
  return v;
}

/**
 * Is the server reachable? Assumed yes until a request fails or the browser
 * says it's offline; only then is it checked (every 15s, on app focus, and on
 * the browser's "online" event) until the connection is back.
 */
function useOnline(): [boolean, () => void, () => void] {
  const [online, setOnline] = useState(true);
  const probe = useCallback(async () => {
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.onLine === false) return setOnline(false);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const r = await fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/health`, {
        signal: ctrl.signal,
        headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_KEY! },
      });
      setOnline(r.status < 500);
    } catch {
      setOnline(false);
    } finally {
      clearTimeout(timer);
    }
  }, []);
  useEffect(() => {
    if (online) return;
    const iv = setInterval(probe, PROBE_MS);
    return () => clearInterval(iv);
  }, [online, probe]);
  useEffect(() => {
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.onLine === false) setOnline(false);
    const sub = AppState.addEventListener("change", (s) => s === "active" && probe());
    const goOff = () => setOnline(false);
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("online", probe);
      window.addEventListener("offline", goOff);
    }
    return () => {
      sub.remove();
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.removeEventListener("online", probe);
        window.removeEventListener("offline", goOff);
      }
    };
  }, [probe]);
  const lost = useCallback(() => setOnline(false), []);
  return [online, lost, probe];
}

function levelOf(p: Puzzle) {
  if (p.size >= 21) return "expert";
  const s = p.difficulty_score ?? 5;
  return s <= 3 ? "easy" : s <= 6 ? "medium" : "hard";
}
export const puzzlesByLevel = (ps: Puzzle[]) => ({
  easy: ps.filter((p) => levelOf(p) === "easy"),
  medium: ps.filter((p) => levelOf(p) === "medium"),
  hard: ps.filter((p) => levelOf(p) === "hard"),
  expert: ps.filter((p) => levelOf(p) === "expert"),
});

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const uid = session?.user.id ?? null;
  const [online, noConnection, probe] = useOnline();
  const [store, setStore] = useState<Store>(EMPTY);
  const [ready, setReady] = useState(false);
  const [syncedAt, setSyncedAt] = useState(0);
  const storeRef = useRef(store);
  const busy = useRef<Promise<void> | null>(null);
  const key = uid ? `offline:v1:${uid}` : null;
  // Web: every tab shares one saved copy. Each change starts from the saved
  // copy (localStorage is read and written synchronously) and other tabs pick
  // it up from the "storage" event, so tabs never overwrite each other.
  const web = Platform.OS === "web" && typeof localStorage !== "undefined";
  const readSaved = useCallback((): Store | null => {
    if (!web || !key) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...EMPTY, ...(JSON.parse(raw) as Store) } : null;
    } catch {
      return null;
    }
  }, [web, key]);

  const update = useCallback(
    (fn: (s: Store) => Store) => {
      const next = fn(readSaved() ?? storeRef.current);
      storeRef.current = next;
      setStore(next);
      if (!key) return;
      if (web) {
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {}
      } else AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => {});
    },
    [key, web, readSaved],
  );

  useEffect(() => {
    if (!web || !key) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key || !e.newValue) return;
      const s = { ...EMPTY, ...(JSON.parse(e.newValue) as Store) };
      storeRef.current = s;
      setStore(s);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [web, key]);

  /** The time now by the server's clock (as last measured). */
  const serverNow = useCallback(() => new Date(Date.now() + storeRef.current.clockOffset), []);
  /** Measure the clock difference from a request that returned the server's time. */
  const measure = (sentAt: number, serverTime: string | undefined) => {
    const back = Date.now();
    if (!serverTime || back - sentAt > 5000) return; // too slow to be accurate
    const offset = Date.parse(serverTime) - (sentAt + back) / 2;
    update((c) => ({ ...c, clockOffset: Math.round(offset) }));
  };

  // Load this player's saved puzzles and letters.
  useEffect(() => {
    setReady(false);
    storeRef.current = EMPTY;
    setStore(EMPTY);
    if (!key) return;
    AsyncStorage.getItem(key)
      .then((raw) => {
        const s = raw ? { ...EMPTY, ...(JSON.parse(raw) as Store) } : EMPTY;
        storeRef.current = s;
        setStore(s);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, [key]);

  const refresh = useCallback(
    async (force = false) => {
      if (!uid) return;
      // One at a time; a call made while one is running waits, then runs, so
      // letters typed meanwhile still go.
      while (busy.current) await busy.current;
      let done = () => {};
      busy.current = new Promise<void>((r) => (done = r));
      const body = async () => {
        // 1. Send what was typed offline.
        const s = readSaved() ?? storeRef.current;
        const sent: Record<string, number> = {};
        const games: any[] = [];
        for (const lg of Object.values(s.local)) {
          const entries = s.pending[lg.local_id] ?? [];
          sent[lg.local_id] = entries.length;
          games.push({ local_id: lg.local_id, game_id: null, puzzle_id: lg.puzzle.id, group_id: lg.group_id, started_at: lg.started_at, entries });
        }
        for (const [id, entries] of Object.entries(s.pending)) {
          if (isLocalGame(id) || !entries.length) continue;
          sent[id] = entries.length;
          games.push({ local_id: id, game_id: id, known: s.known[id] ?? null, entries });
        }
        if (games.length) {
          const sentAt = Date.now();
          const { data, error } = await supabase.rpc("sync_offline", { payload: { games } });
          if (error) {
            if (isNetworkError(error)) noConnection();
            return;
          }
          measure(sentAt, (data as any).server_time);
          const notices: string[] = [];
          update((cur) => {
            const next: Store = {
              ...cur,
              local: { ...cur.local },
              pending: { ...cur.pending },
              moved: { ...cur.moved },
              known: { ...cur.known },
              othersAt: { ...cur.othersAt },
            };
            type Result = { local_id: string; status: string; game_id?: string; flagged?: boolean; latest?: number; others?: boolean };
            for (const r of (data as any).results as Result[]) {
              if (r.game_id && r.latest) next.known[r.game_id] = r.latest;
              if (r.game_id && r.others) next.othersAt[r.game_id] = Date.now();
              const lg = cur.local[r.local_id];
              const title = lg ? gameTitle(lg.puzzle, lg.started_at) : cur.games[r.local_id] ? gameTitle(cur.games[r.local_id].puzzle, cur.games[r.local_id].game.started_at) : "A puzzle";
              // Letters typed while this sync was under way go next time.
              const rest = (next.pending[r.local_id] ?? []).slice(sent[r.local_id] ?? 0);
              delete next.pending[r.local_id];
              if (rest.length && r.status === "synced" && r.game_id) next.pending[r.game_id] = [...(next.pending[r.game_id] ?? []), ...rest];
              delete next.local[r.local_id];
              if (r.status === "synced" && r.game_id && lg) next.moved[r.local_id] = r.game_id;
              if (r.status === "unpaid") notices.push(`You were out of puzzle starts for the day you began “${title}”, so it wasn't saved.`);
              if (r.status === "already_played") notices.push(`“${title}” had already been played on another device, so it wasn't saved.`);
              if (r.flagged) notices.push(`The times on letters for “${title}” didn't add up, so they were counted from now and earned no points.`);
            }
            next.notices = [...cur.notices, ...notices];
            return next;
          });
        }

        // 2. Top up the download.
        const cur = storeRef.current;
        const age = cur.packedAt ? serverNow().getTime() - Date.parse(cur.packedAt) : Infinity;
        const short = cur.puzzles.length < PER_LEVEL * 3 && age > TOPUP_MS;
        let changed = games.length > 0;
        if (force || age > REPACK_MS || short) {
          changed = true;
          // Only games that changed since the last download come back in full.
          const sentAt = Date.now();
          const { data, error } = await supabase.rpc("offline_pack", {
            have: cur.puzzles.map((p) => p.id),
            per_level: PER_LEVEL,
            games_since: cur.packedAt,
          });
          if (error) {
            if (isNetworkError(error)) noConnection();
            return;
          }
          const pack = data as {
            packed_at: string;
            server_time: string;
            puzzles: Puzzle[];
            drop: string[];
            game_ids: string[];
            games: (Snapshot & { latest: number | null })[];
          };
          measure(sentAt, pack.server_time);
          const { data: groups } = await supabase.from("groups").select("id, name").order("name");
          update((c) => {
            const keep = c.puzzles.filter((p) => !pack.drop.includes(p.id));
            const games: Record<string, Snapshot> = {};
            for (const id of pack.game_ids) if (c.games[id]) games[id] = c.games[id];
            const known = { ...c.known };
            for (const { latest, ...g } of pack.games) {
              games[g.game.id] = g;
              if (latest) known[g.game.id] = latest;
            }
            return { ...c, packedAt: pack.packed_at, puzzles: [...keep, ...pack.puzzles], games, known, groups: groups ?? c.groups };
          });
        }
        if (changed) setSyncedAt(Date.now());
      };
      try {
        // Web: only one tab talks to the server at a time; the others skip.
        const locks = web ? (navigator as any).locks : null;
        if (locks) await locks.request(`offline-sync:${uid}`, { ifAvailable: true }, async (lock: unknown) => lock && (await body()));
        else await body();
      } finally {
        busy.current = null;
        done();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [uid, update, noConnection, readSaved, web, serverNow],
  );

  // Back online (or just opened): sync, then download. Then once a minute,
  // which sends nothing unless letters are waiting or the download is due.
  // Also when the app goes to the background or the tab is hidden.
  useEffect(() => {
    if (!online || !ready || !uid) return;
    refresh();
    const iv = setInterval(() => refresh(), FLUSH_MS);
    const sub = AppState.addEventListener("change", (st) => st !== "active" && refresh());
    const onHide = () => document.visibilityState === "hidden" && refresh();
    if (Platform.OS === "web" && typeof document !== "undefined") document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(iv);
      sub.remove();
      if (Platform.OS === "web" && typeof document !== "undefined") document.removeEventListener("visibilitychange", onHide);
    };
  }, [online, ready, uid, refresh]);

  const type = useCallback(
    (gameId: string, idx: number, letter: string | null) =>
      update((s) => ({
        ...s,
        pending: { ...s.pending, [gameId]: [...(s.pending[gameId] ?? []), { i: idx, l: letter ?? "", t: serverNow().toISOString() }] },
      })),
    [update, serverNow],
  );

  const remember = useCallback(
    (game: Game, puzzle: Puzzle, cells: Cell[]) => update((s) => ({ ...s, games: { ...s.games, [game.id]: { game, puzzle, cells } } })),
    [update],
  );

  const boardFor = useCallback(
    (gameId: string): Snapshot | null => {
      const s = storeRef.current;
      let base: Snapshot | null = s.games[gameId] ?? null;
      const lg = s.local[gameId];
      if (lg) {
        base = {
          game: { id: lg.local_id, puzzle_id: lg.puzzle.id, group_id: lg.group_id, started_by: uid ?? "", started_at: lg.started_at, completed_at: null, paid_with: "free" },
          puzzle: lg.puzzle,
          cells: [],
        };
      }
      if (!base) return null;
      const cells = new Map(base.cells.map((c) => [c.idx, c]));
      for (const e of s.pending[gameId] ?? []) {
        if (cells.get(e.i)?.revealed) continue;
        if (e.l) cells.set(e.i, { game_id: gameId, idx: e.i, letter: e.l, filled_by: uid, revealed: false });
        else cells.delete(e.i);
      }
      return { ...base, cells: [...cells.values()] };
    },
    [uid],
  );

  const start = useCallback(
    (puzzleId: string, groupId: string | null) => {
      const p = storeRef.current.puzzles.find((x) => x.id === puzzleId);
      if (!p) return null;
      const id = `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      update((s) => ({
        ...s,
        puzzles: s.puzzles.filter((x) => x.id !== puzzleId),
        local: { ...s.local, [id]: { local_id: id, puzzle: p, group_id: groupId, started_at: serverNow().toISOString() } },
      }));
      return id;
    },
    [update],
  );

  const lostConnection = useCallback(() => {
    noConnection();
    setTimeout(probe, 3000);
  }, [noConnection, probe]);

  const dismissNotices = useCallback(() => update((s) => ({ ...s, notices: [] })), [update]);

  const unsynced = useCallback(() => {
    const s = readSaved() ?? storeRef.current;
    return Object.values(s.pending).reduce((n, e) => n + e.length, 0) + Object.keys(s.local).length;
  }, [readSaved]);

  const value: OfflineState = {
    online,
    ready,
    store,
    syncedAt,
    noConnection: lostConnection,
    type,
    remember,
    boardFor,
    start,
    dismissNotices,
    refresh,
    unsynced,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
