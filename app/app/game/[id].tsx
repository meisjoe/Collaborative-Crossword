import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { PLAYER_COLORS, useTextScale, useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { confirm } from "../../lib/confirm";
import { useGroup } from "../../lib/group";
import { analyze, clueText, formatTime, stepClue, type Dir } from "../../lib/puzzle";
import type { Cell, Clue, Game, Puzzle } from "../../lib/types";
import { Grid, type Cursor } from "../../components/Grid";
import { ZoomGrid } from "../../components/ZoomGrid";
import { Keyboard } from "../../components/Keyboard";
import { Chat } from "../../components/Chat";
import { Body, Button, ErrorText, Loading } from "../../components/ui";
import { HelpMenu, type HelpAction } from "../../components/HelpMenu";
import { penaltyNote, useGameHelp } from "../../lib/help";
import { describeAllowance, useAllowance } from "../../lib/play";
import { PUZZLE_SIZE } from "../../lib/play";
import { PuzzlePicker } from "../../components/PuzzlePicker";
import { isLocalGame, isNetworkError, useOffline } from "../../lib/offline";
import { useUnread } from "../../lib/unread";
import { Badge } from "../../components/Badge";
import { GroupButton, MainMenuButton } from "../../components/PuzzleMenus";
import { Completion, type Score } from "../../components/Completion";
import { FavoriteStar } from "../../components/Favorite";
import { PotentialGauge } from "../../components/PotentialGauge";
import { ClueSheet } from "../../components/ClueSheet";
import { ReportClue } from "../../components/ReportClue";
import { resultGrid, resultText, shareText } from "../../lib/shareResult";
import { RaceStandings, useRace } from "../../components/Race";
import { initial } from "../../lib/initial";
import { gameTitle } from "../../lib/title";
import { useShell } from "../../lib/shell";
import { useAdminAccess } from "../../lib/admin";

export default function GameScreen() {
  // review: opened from the group's list of past puzzles, to look back at it.
  const { id, review } = useLocalSearchParams<{ id: string; review?: string }>();
  const [game, setGame] = useState<Game | null>(null);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [error, setError] = useState("");
  const off = useOffline();
  const router = useRouter();
  const movedTo = off.store.moved[id];

  // A game started offline has a server id once it's synced.
  useEffect(() => {
    if (movedTo) router.replace(`/game/${movedTo}`);
  }, [movedTo, router]);

  useEffect(() => {
    if (!off.ready || movedTo) return;
    const saved = () => {
      const b = off.boardFor(id);
      if (!b) return false;
      setGame(b.game);
      setPuzzle(b.puzzle);
      return true;
    };
    (async () => {
      if (isLocalGame(id)) return saved() || setError("This puzzle isn't saved on this device.");
      const { data: g, error } = await supabase.from("games").select("*").eq("id", id).maybeSingle();
      if (error && isNetworkError(error)) {
        off.noConnection();
        return saved() || setError("You're offline, and this puzzle isn't saved on this device.");
      }
      if (error || !g) return setError(error ? friendlyError(error) : "This puzzle isn't available to you.");
      // A finished group puzzle, and the group has started another since (opened
      // from a link, a notification, a reload): go straight to the new one.
      if (g.group_id && g.completed_at && !review) {
        const { data: newer } = await supabase
          .from("games")
          .select("id")
          .eq("group_id", g.group_id)
          .gt("started_at", g.started_at)
          .order("started_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (newer) return router.replace(`/game/${newer.id}`);
      }
      const { data: p } = await supabase.from("puzzles").select("*").eq("id", g.puzzle_id).single();
      setGame(g);
      setPuzzle(p);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, off.ready]);

  if (error) return <View style={{ padding: 16 }}><ErrorText>{error}</ErrorText></View>;
  if (!game || !puzzle) return <Loading />;
  return <Board key={game.id} initialGame={game} puzzle={puzzle} />;
}

function Board({ initialGame, puzzle }: { initialGame: Game; puzzle: Puzzle }) {
  const t = useTheme();
  const fs = useTextScale(); // clue text size (Me → Appearance)
  const router = useRouter();
  const { session, profile } = useAuth();
  const me = session!.user.id;
  const { width, height, shell } = useShell();
  const a = useMemo(() => analyze(puzzle), [puzzle]);
  const groupData = useGroup(initialGame.group_id);
  const isGroup = !!initialGame.group_id;
  const wide = width >= 900;
  // On-screen keyboard: phones and narrow windows, and touch-only browsers at
  // any size (tablets), which have no keys to type with.
  const touchOnly =
    Platform.OS === "web" && typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches && !window.matchMedia?.("(any-pointer: fine)").matches;
  const showKeyboard = Platform.OS !== "web" || width < 700 || touchOnly;

  const [game, setGame] = useState(initialGame);
  const [cells, setCells] = useState<Record<number, Cell>>({});
  const [sel, setSel] = useState<{ idx: number; dir: Dir }>(() => {
    const first = puzzle.clues.across[0] ?? puzzle.clues.down[0];
    return { idx: first.cells[0][0] * a.n + first.cells[0][1], dir: puzzle.clues.across.length ? "across" : "down" };
  });
  const [wrong, setWrong] = useState<Set<number>>(new Set());
  // Pencil mode: letters typed as guesses, shown lighter to everyone in the game.
  const [pencilMode, setPencilMode] = useState(false);
  const [clueSheet, setClueSheet] = useState(false);
  const [pencil, setPencil] = useState<Set<number>>(new Set());
  const pencilRef = useRef(pencil);
  pencilRef.current = pencil;
  const [others, setOthers] = useState<Record<string, { idx: number; name: string }>>({});
  const [chatOpen, setChatOpen] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [helpOpen, setHelpOpen] = useState(false);
  // Solo games don't need live updates: nobody else is typing.
  const help = useGameHelp(initialGame.id, !!initialGame.group_id);
  const [myPoints, setMyPoints] = useState<number | null>(null);
  const [scoreboard, setScoreboard] = useState<Score[] | null>(null);
  const [pickNext, setPickNext] = useState(false);
  // The "Solved!" card: confetti only when finished while watching; can be put away.
  const finishedBefore = useRef(!!initialGame.completed_at);
  const [hideCard, setHideCard] = useState(false);
  const { allowance } = useAllowance();
  const [nextGame, setNextGame] = useState<{ id: string; started_by: string } | null>(null);
  const off = useOffline();
  const offRef = useRef(off);
  offRef.current = off;
  const local = isLocalGame(initialGame.id);
  const offline = local || !off.online;
  // Staff who edit clues (with two-factor on, like every staff tool) can flag a clue for a rewrite right from the clue bar.
  const isAdmin = useAdminAccess("clue_editor") === "ok" && !local;
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!isAdmin) return;
    supabase.rpc("admin_flagged_clues", { p: puzzle.id }).then(({ data }) =>
      setFlagged(new Set(((data as { dir: string; number: number }[]) ?? []).map((f) => `${f.dir}${f.number}`))),
    );
  }, [isAdmin, puzzle.id]);
  async function toggleFlag(d: Dir, number: number) {
    const key = `${d}${number}`;
    const on = !flagged.has(key);
    const { error } = await supabase.rpc("admin_flag_clue", { p: puzzle.id, the_dir: d, the_number: number, on_: on });
    if (error) return setError(friendlyError(error));
    setFlagged((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  // Clues I've reported in this game ("across12"), and the report form.
  const [reported, setReported] = useState<Set<string>>(new Set());
  const [reporting, setReporting] = useState(false);
  useEffect(() => {
    if (offline) return;
    supabase.rpc("my_clue_reports", { g: initialGame.id }).then(({ data }) =>
      setReported(new Set(((data as { dir: string; number: number }[]) ?? []).map((f) => `${f.dir}${f.number}`))),
    );
  }, [offline, initialGame.id]);
  // A race: everyone's progress, refreshed every few seconds.
  const { race } = useRace(initialGame.race_id, game.completed_at);
  const unread = useUnread();
  // No bottom menu in a puzzle, so keep the keyboard and chat clear of the phone's home bar.
  const insets = useSafeAreaInsets();
  const unreadChat = unread.counts[initialGame.group_id ?? ""] ?? 0;
  // Group games send each letter as it's typed so everyone sees it live. Solo
  // games keep letters on the device and back them up about once a minute
  // (and when the grid is full, on leaving, and before using help).
  const queued = offline || !isGroup;

  // Solo: your letters use the normal text color, so revealed (blue) letters stand out.
  const colors = isGroup ? groupData.colors : {};
  const done = !!game.completed_at;

  const cellsLoaded = useRef(false);
  // A full reload is needed after the live connection comes back (letters may
  // have been missed) or when a backup finds letters typed elsewhere (say, the
  // same player on another device).
  const [reconnects, setReconnects] = useState(0);
  const othersAt = off.store.othersAt[initialGame.id] ?? 0;
  const lastReload = useRef({ reconnects: 0, othersAt });
  // ---- load squares: from the server, with any letters typed offline on top;
  // or from the copy on this device when there's no connection. Reloads after
  // each sync, since a sync can hand words to whoever finished them first.
  useEffect(() => {
    const o = offRef.current;
    const fromDevice = () => {
      const b = o.boardFor(game.id);
      if (!b) return;
      const map: Record<number, Cell> = {};
      for (const c of b.cells) map[c.idx] = c;
      setCells(map);
    };
    if (local) return fromDevice();
    // Solo: after a backup only the game's status can have changed (finished?).
    const full = reconnects !== lastReload.current.reconnects || othersAt !== lastReload.current.othersAt;
    lastReload.current = { reconnects, othersAt };
    if (!isGroup && cellsLoaded.current && !full) {
      supabase.from("games").select("*").eq("id", game.id).maybeSingle().then(({ data }) => data && setGame(data));
      return;
    }
    cellsLoaded.current = true;
    supabase
      .from("pencil_marks")
      .select("idx")
      .eq("game_id", game.id)
      .then(({ data }) => data && setPencil(new Set(data.map((m) => m.idx as number))));
    // Letters someone marked wrong with Check: shown crossed out for everyone.
    supabase
      .from("cell_marks")
      .select("idx")
      .eq("game_id", game.id)
      .then(({ data }) => data && setWrong(new Set(data.map((m) => m.idx as number))));
    supabase
      .from("game_cells")
      .select("*")
      .eq("game_id", game.id)
      .then(({ data, error }) => {
        if (error) {
          if (isNetworkError(error)) o.noConnection();
          return fromDevice();
        }
        o.remember(game, puzzle, data ?? []);
        fromDevice();
      });
    supabase
      .from("games")
      .select("*")
      .eq("id", game.id)
      .maybeSingle()
      .then(({ data }) => data && setGame(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, local, off.syncedAt, reconnects, othersAt]);

  // Losing the connection mid-game: keep what's on screen on the device.
  useEffect(() => {
    if (offline && !local) offRef.current.remember(game, puzzle, Object.values(cells));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline]);

  // ---- live updates for squares and game status (group games)
  useEffect(() => {
    if (local || !isGroup) return;
    let joined = false;
    const ch = supabase
      .channel(`game-${game.id}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "game_cells", filter: `game_id=eq.${game.id}` }, (p) => {
        // A square that changes (whoever changed it) is no longer the checked mistake: drop its slash.
        const changed = ((p.eventType === "DELETE" ? p.old : p.new) as Cell).idx;
        setWrong((w) => (w.has(changed) ? new Set([...w].filter((x) => x !== changed)) : w));
        if (p.eventType === "DELETE") {
          const idx = (p.old as Cell).idx;
          setCells((prev) => {
            const next = { ...prev };
            delete next[idx];
            return next;
          });
        } else {
          const c = p.new as Cell;
          setCells((prev) => ({ ...prev, [c.idx]: c }));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cell_marks", filter: `game_id=eq.${game.id}` }, (p) => {
        // Someone checked letters (marked) or a marked square changed (cleared).
        if (p.eventType === "INSERT") {
          const idx = (p.new as { idx: number }).idx;
          setWrong((w) => (w.has(idx) ? w : new Set([...w, idx])));
        } else if (p.eventType === "DELETE") {
          const idx = (p.old as { idx: number }).idx;
          setWrong((w) => (w.has(idx) ? new Set([...w].filter((x) => x !== idx)) : w));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "pencil_marks", filter: `game_id=eq.${game.id}` }, (p) => {
        // Someone typed a guess (mark) or inked over, erased or revealed one (unmark).
        if (p.eventType === "INSERT") {
          const idx = (p.new as { idx: number }).idx;
          setPencil((s) => (s.has(idx) ? s : new Set([...s, idx])));
        } else if (p.eventType === "DELETE") {
          const idx = (p.old as { idx: number }).idx;
          setPencil((s) => (s.has(idx) ? new Set([...s].filter((x) => x !== idx)) : s));
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "games", filter: `id=eq.${game.id}` }, (p) => setGame(p.new as Game))
      .subscribe((st) => {
        // Rejoining after a dropped connection: reload, since changes made
        // while disconnected aren't replayed.
        if (st !== "SUBSCRIBED") return;
        if (joined) setReconnects((n) => n + 1);
        joined = true;
      });
    return () => {
      supabase.removeChannel(ch);
    };
  }, [game.id, local, isGroup]);

  // ---- points are hidden while solving (so they can't be used to check
  // answers) and shown once the puzzle is finished.
  useEffect(() => {
    if (!done || local) return;
    supabase.rpc("my_game_points", { gm: game.id }).then(({ data }) => setMyPoints((data as number) ?? 0));
    // Group puzzles: everyone who scored on it.
    if (isGroup) supabase.rpc("game_scoreboard", { gm: game.id }).then(({ data }) => setScoreboard((data as Score[]) ?? []));
  }, [done, game.id]);

  // ---- group games: notice when someone starts the next puzzle
  useEffect(() => {
    if (!initialGame.group_id || local) return;
    const ch = supabase
      .channel(`next-${initialGame.id}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "games", filter: `group_id=eq.${initialGame.group_id}` }, (p) => {
        const g = p.new as Game;
        if (g.id !== initialGame.id && g.started_at > initialGame.started_at) setNextGame({ id: g.id, started_by: g.started_by });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [initialGame.id, initialGame.group_id, initialGame.started_at]);

  // ---- see where everyone else is (group games)
  const presence = useRef<ReturnType<typeof supabase.channel> | null>(null);
  useEffect(() => {
    if (!isGroup || local) return;
    // The topic has to be shared with the other players, so it can't be made unique per
    // screen. If another copy of this screen left one behind, drop it first: adding
    // listeners to an already-joined channel throws and blanks the page.
    for (const old of supabase.getChannels()) if (old.topic === `realtime:presence-${game.id}`) supabase.removeChannel(old);
    const ch = supabase.channel(`presence-${game.id}`, { config: { presence: { key: me } } });
    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState<{ idx: number; name: string }>();
      const next: Record<string, { idx: number; name: string }> = {};
      for (const [uid, metas] of Object.entries(state)) if (uid !== me && metas[0]) next[uid] = metas[0];
      setOthers(next);
    }).subscribe((s) => {
      if (s === "SUBSCRIBED") ch.track({ idx: sel.idx, name: profile?.display_name ?? "" });
    });
    presence.current = ch;
    return () => {
      presence.current = null;
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, isGroup, me]);
  useEffect(() => {
    presence.current?.track({ idx: sel.idx, name: profile?.display_name ?? "" });
  }, [sel.idx, profile]);

  // ---- timer
  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [done]);
  const elapsed = ((done ? new Date(game.completed_at!).getTime() : now) - new Date(game.started_at).getTime()) / 1000;

  // ---- selection helpers
  const clue: Clue | undefined = a.clueAt[sel.dir][sel.idx] ?? a.clueAt[sel.dir === "across" ? "down" : "across"][sel.idx];
  const dir: Dir = a.clueAt[sel.dir][sel.idx] ? sel.dir : sel.dir === "across" ? "down" : "across";
  const word = useMemo(() => new Set(clue ? a.cellsOf(clue) : []), [clue, a]);
  // Read out with the selected square by screen readers.
  const selectedClue = clue ? `${clue.number} ${dir === "across" ? "Across" : "Down"}, ${clue.cells.length} letters: ${clueText(clue)}` : undefined;

  const select = useCallback(
    (idx: number) => {
      if (a.black.has(idx)) return;
      setSel((s) => {
        if (s.idx === idx) {
          const flip: Dir = s.dir === "across" ? "down" : "across";
          return { idx, dir: a.clueAt[flip][idx] ? flip : s.dir };
        }
        return { idx, dir: a.clueAt[s.dir][idx] ? s.dir : s.dir === "across" ? "down" : "across" };
      });
    },
    [a],
  );

  const goToClue = useCallback(
    (d: Dir, c: Clue) => {
      const idxs = a.cellsOf(c);
      const empty = idxs.find((i) => !cells[i]);
      setSel({ idx: empty ?? idxs[0], dir: d });
    },
    [a, cells],
  );

  // ---- typing
  // Mark or unmark a square as a guess: on screen now, and for everyone in the
  // game when online (a puzzle started offline keeps its marks on this screen).
  const markPencil = useCallback(
    (idx: number, on: boolean) => {
      if (pencilRef.current.has(idx) === on) return;
      setPencil((s) => {
        const next = new Set(s);
        if (on) next.add(idx);
        else next.delete(idx);
        return next;
      });
      if (local || !offRef.current.online) return;
      const req = on
        ? supabase.from("pencil_marks").upsert({ game_id: game.id, idx }, { ignoreDuplicates: true })
        : supabase.from("pencil_marks").delete().eq("game_id", game.id).eq("idx", idx);
      req.then(() => {});
    },
    [game.id, local],
  );

  const setLetter = useCallback(
    async (idx: number, letter: string | null) => {
      const current = cells[idx];
      if (done || current?.revealed) return;
      setWrong((w) => (w.has(idx) ? new Set([...w].filter((x) => x !== idx)) : w));
      // Typed in pencil: a guess. Typed in ink, or erased: not a guess any more.
      markPencil(idx, !!letter && pencilMode);
      setCells((prev) => {
        const next = { ...prev };
        if (letter) next[idx] = { game_id: game.id, idx, letter, filled_by: me, revealed: false };
        else delete next[idx];
        return next;
      });
      // Offline, or solo: keep it on the device with the time it was typed.
      if (queued) return offRef.current.type(game.id, idx, letter);
      const { error } = letter
        ? await supabase.from("game_cells").upsert({ game_id: game.id, idx, letter })
        : await supabase.from("game_cells").delete().eq("game_id", game.id).eq("idx", idx);
      if (error && isNetworkError(error)) {
        offRef.current.noConnection();
        offRef.current.type(game.id, idx, letter);
      } else if (error) setError(friendlyError(error));
    },
    [cells, done, game.id, me, queued, markPencil, pencilMode],
  );

  const typeLetter = useCallback(
    (letter: string) => {
      if (!clue) return;
      setLetter(sel.idx, letter);
      const idxs = a.cellsOf(clue);
      const pos = idxs.indexOf(sel.idx);
      // Next empty square in this word, else the next square, else the next clue.
      const after = idxs.slice(pos + 1).find((i) => !cells[i]);
      if (after !== undefined) setSel({ idx: after, dir });
      else if (pos < idxs.length - 1) setSel({ idx: idxs[pos + 1], dir });
      else {
        const next = stepClue(puzzle, dir, clue.number, 1);
        goToClue(next.dir, next.clue);
      }
    },
    [a, cells, clue, dir, goToClue, puzzle, sel.idx, setLetter],
  );

  const backspace = useCallback(() => {
    if (!clue) return;
    if (cells[sel.idx] && !cells[sel.idx].revealed) return setLetter(sel.idx, null);
    const idxs = a.cellsOf(clue);
    const pos = idxs.indexOf(sel.idx);
    if (pos > 0) {
      setSel({ idx: idxs[pos - 1], dir });
      setLetter(idxs[pos - 1], null);
    }
  }, [a, cells, clue, dir, sel.idx, setLetter]);

  const move = useCallback(
    (dr: number, dc: number) => {
      let r = Math.floor(sel.idx / a.n) + dr;
      let c = (sel.idx % a.n) + dc;
      while (r >= 0 && c >= 0 && r < a.n && c < a.n) {
        const idx = r * a.n + c;
        if (!a.black.has(idx)) return setSel({ idx, dir: dr ? "down" : "across" });
        r += dr;
        c += dc;
      }
    },
    [a, sel.idx],
  );

  // Only the puzzle on screen listens to the keyboard. Puzzles opened earlier
  // stay mounted, hidden, behind it, and would otherwise type at their own cursor.
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // Physical keyboard on the web.
  useEffect(() => {
    if (Platform.OS !== "web" || !focused) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[a-zA-Z]$/.test(e.key)) typeLetter(e.key.toUpperCase());
      else if (e.key === "Backspace" || e.key === "Delete") backspace();
      else if (e.key === "ArrowLeft") move(0, -1);
      else if (e.key === "ArrowRight") move(0, 1);
      else if (e.key === "ArrowUp") move(-1, 0);
      else if (e.key === "ArrowDown") move(1, 0);
      else if (e.key === " ") select(sel.idx);
      else if (e.key === "Tab" || e.key === "Enter") {
        if (!clue) return;
        const next = stepClue(puzzle, dir, clue.number, e.shiftKey ? -1 : 1);
        goToClue(next.dir, next.clue);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [backspace, clue, dir, focused, goToClue, move, puzzle, select, sel.idx, typeLetter]);

  // ---- help: hints, checking, clearing mistakes, revealing (each costs points)
  async function runHelp(action: HelpAction) {
    await runHelpAction(action);
    if (isGroup || offline) return;
    // Solo games have no live updates: fetch what help changed (revealed or cleared squares).
    help.reload();
    const { data } = await supabase.from("game_cells").select("*").eq("game_id", game.id);
    if (!data) return;
    offRef.current.remember(game, puzzle, data);
    const b = offRef.current.boardFor(game.id);
    const map: Record<number, Cell> = {};
    for (const c of b?.cells ?? data) map[c.idx] = c;
    setCells(map);
  }
  async function runHelpAction(action: HelpAction) {
    setError("");
    if (!clue) return;
    if (offline) return setError("Help needs a connection. Your letters are saved and will sync when you're back online.");
    if (!isGroup) await offRef.current.refresh(); // help works on the server's copy, so back up first
    const wordCells = a.cellsOf(clue);
    const scopeCells = (scope: "square" | "word" | "puzzle") => (scope === "square" ? [sel.idx] : scope === "word" ? wordCells : null);
    if (action.kind === "hint") {
      const { error } = await supabase.rpc("get_hint", { gm: game.id, d: dir, num: clue.number });
      if (error) setError(friendlyError(error));
      return;
    }
    if (action.kind === "reveal") {
      const what = action.scope === "puzzle" ? "the whole puzzle" : `this ${action.scope}`;
      if (!(await confirm("Reveal?", `Reveal ${what}${isGroup ? " for everyone" : ""}? Revealed words score no points.`, "Reveal"))) return;
      const { error } = await supabase.rpc("reveal_cells", { gm: game.id, cells: scopeCells(action.scope) });
      if (error) setError(friendlyError(error));
      return;
    }
    if (action.scope === "puzzle" && action.kind === "clear") {
      if (!(await confirm("Clear mistakes?", "Erase every wrong letter in the puzzle? Words that had a mistake score half points.", "Clear"))) return;
    }
    const { data, error } = await supabase.rpc("check_cells", {
      gm: game.id,
      cells: scopeCells(action.scope),
      clear: action.kind === "clear",
    });
    if (error) return setError(friendlyError(error));
    const bad = data as number[];
    // Marks add to what's already crossed out (others' checks stay visible).
    if (action.kind === "check") setWrong((w) => new Set([...w, ...bad]));
    if (!bad.length) setError(action.scope === "puzzle" ? "Everything filled in so far is correct." : "No mistakes there.");
    else if (action.kind === "clear") setError(`Cleared ${bad.length} wrong letter${bad.length > 1 ? "s" : ""}.`);
  }

  // ---- layout
  // Wide screens: chat beside the grid (narrower on smaller laptops), and the
  // clue list only when there's room for it without shrinking the grid.
  const sidePanel = wide && isGroup && !offline ? (width >= 1280 ? 380 : 300) : 0;
  const clueColumns = wide && width - sidePanel >= 1000 ? 300 : 0;
  const availW = Math.min(width - 32 - sidePanel - clueColumns, 760);
  const availH = height - (showKeyboard ? 300 : 200);
  const cellSize = Math.max(24, Math.min(72, Math.floor(Math.min(availW, availH) / a.n)));
  const gridWidth = cellSize * a.n + 2;
  const filled = Object.keys(cells).length;

  // Solo: a full grid is backed up straight away, so a finish shows at once.
  const full = filled === a.squares;
  useEffect(() => {
    if (full && !isGroup && !local && !done) offRef.current.refresh();
  }, [full, isGroup, local, done]);
  // ...and whatever's waiting goes when leaving the puzzle.
  useEffect(() => () => void offRef.current.refresh(), []);
  const cursors: Cursor[] = Object.entries(others).map(([uid, o]) => ({ idx: o.idx, name: o.name, color: colors[uid] ?? t.muted }));

  const header = (
    <Stack.Screen
      options={{
        title: (game.paid_with === "replay" ? "Replay · " : "") + gameTitle(puzzle, game.started_at, game.daily),
        // Phones and narrow windows (no bottom menu in a puzzle): the main menu
        // top left. Wide windows have the sidebar instead.
        headerBackVisible: false,
        headerLeft: shell ? undefined : () => <MainMenuButton currentGroup={game.group_id ?? null} />,
        // Long titles end in "…" rather than running under the chat and settings icons.
        headerTitle: () => (
          <Text numberOfLines={1} style={{ color: t.text, fontSize: 17, fontWeight: "600", maxWidth: Math.max(120, width - (offline ? 110 : isGroup && !wide ? 200 : 160)) }}>
            {(game.paid_with === "replay" ? "Replay · " : "") + gameTitle(puzzle, game.started_at, game.daily)}
          </Text>
        ),
        // Top right: chat, and the group button (this group's page and settings, other groups).
        headerRight: () =>
          offline ? null : (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              {isGroup && !wide && (
                <Pressable onPress={() => setChatOpen((v) => !v)} style={{ paddingHorizontal: 10 }} accessibilityLabel="Chat" testID="toggle-chat">
                  <Ionicons name={chatOpen ? "grid-outline" : "chatbubbles-outline"} size={22} color={t.text} />
                  {!chatOpen && <Badge count={unreadChat} testID="chat-unread" style={{ position: "absolute", top: -6, right: 0 }} />}
                </Pressable>
              )}
              {!shell && <GroupButton groupId={game.group_id ?? null} groupName={groupData.group?.name ?? null} />}
            </View>
          ),
      }}
    />
  );

  const homeBar = insets.bottom > 0 ? <View style={{ height: insets.bottom, backgroundColor: t.bg }} /> : null;

  if (chatOpen && isGroup && !wide && !offline) {
    return (
      <>
        {header}
        <Chat groupId={game.group_id!} gameId={game.id} names={groupData.names} colors={groupData.colors} />
        {homeBar}
      </>
    );
  }

  const offlineNote = offline ? (
    <Text style={{ color: t.muted, fontSize: 13, textAlign: "center" }} testID="offline-note">
      {local
        ? "Started offline. It's saved on this device and syncs when you're back online."
        : "You're offline. Your letters are saved and will sync when you're back online."}
    </Text>
  ) : null;

  const gauge = isGroup && !done && (
    <PotentialGauge puzzle={puzzle} cellsOf={a.cellsOf} cells={cells} valueOf={help.valueOf} names={groupData.names} colors={colors} me={me} />
  );
  const statusRow = (
    <View style={styles.status}>
      <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }} testID="timer">
        {formatTime(elapsed)}
      </Text>
      <Text style={{ color: t.muted }}>
        {filled}/{a.squares}
      </Text>
      {puzzle.difficulty_score ? (
        <Text style={{ color: t.muted }} testID="difficulty">
          {puzzle.size >= 21 ? "Expert · " : ""}Difficulty {puzzle.difficulty_score}/10
        </Text>
      ) : null}
      {isGroup && (
        <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
          {groupData.members.map((m) => (
            <View
              key={m.id}
              style={[styles.dot, { backgroundColor: colors[m.id], opacity: m.id === me || others[m.id] ? 1 : 0.3 }]}
              accessibilityLabel={`${m.id === me ? "You" : m.display_name}${m.id === me || others[m.id] ? ", here" : ""}`}
              testID={`dot-${m.id}`}
            >
              <Text style={styles.dotLetter}>{initial(m.display_name)}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
  // The activity dots, with the potential-points gauge just below.
  const raceStrip = race && <RaceStandings race={race} compact onPress={() => router.push(`/race/${race.id}`)} />;
  const status =
    gauge || raceStrip ? (
      <View style={{ gap: 6 }}>
        {statusRow}
        {raceStrip}
        {gauge}
      </View>
    ) : (
      statusRow
    );

  const wordValue = clue ? help.valueOf(dir, clue.number) : undefined;
  const helpMenu = (
    <>
      <HelpMenu
        visible={helpOpen}
        onClose={() => setHelpOpen(false)}
        onAction={runHelp}
        hintsLeft={wordValue?.hints_left ?? 0}
        isGroup={isGroup}
        onReport={offline || !clue ? undefined : () => setReporting(true)}
        reported={!!clue && reported.has(`${dir}${clue.number}`)}
      />
      {reporting && clue && (
        <ReportClue
          gameId={game.id}
          dir={dir}
          number={clue.number}
          clue={clue.clue}
          onClose={() => setReporting(false)}
          onSent={() => setReported((s) => new Set([...s, `${dir}${clue.number}`]))}
        />
      )}
    </>
  );
  // Help sits right beside the clue it's about.
  const helpTrigger = (
    <Pressable
      onPress={() => setHelpOpen(true)}
      accessibilityRole="button"
      accessibilityLabel="Help with this clue"
      testID="help"
      style={({ pressed }) => ({ alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 12, borderRadius: 8, alignSelf: "stretch", borderWidth: 1, borderColor: t.line, backgroundColor: pressed ? t.selectedWord : t.card })}
    >
      <Ionicons name="help-buoy-outline" size={20} color={t.text} />
      <Text style={{ color: t.text, fontSize: 12, fontWeight: "600" }}>Help</Text>
    </Pressable>
  );

  // Pencil: type guesses (lighter letters), and back to ink.
  const pencilTrigger = (
    <Pressable
      onPress={() => setPencilMode((v) => !v)}
      accessibilityRole="switch"
      accessibilityState={{ checked: pencilMode }}
      accessibilityLabel="Pencil: type guesses"
      testID="pencil-toggle"
      style={({ pressed }) => ({ alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 10, borderRadius: 8, alignSelf: "stretch", borderWidth: 1, borderColor: pencilMode ? t.accent : t.line, backgroundColor: pencilMode ? t.selectedWord : pressed ? t.selectedWord : t.card })}
    >
      <Ionicons name={pencilMode ? "pencil" : "pencil-outline"} size={20} color={pencilMode ? t.accent : t.text} />
      <Text style={{ color: pencilMode ? t.accent : t.text, fontSize: 12, fontWeight: "600" }}>{pencilMode ? "Pencil on" : "Pencil"}</Text>
    </Pressable>
  );

  const clueBar = clue && (
    <View style={[styles.clueBar, { backgroundColor: t.selectedWord }]}>
      <Pressable onPress={() => { const p = stepClue(puzzle, dir, clue.number, -1); goToClue(p.dir, p.clue); }} hitSlop={10} accessibilityLabel="Previous clue">
        <Ionicons name="chevron-back" size={22} color={t.text} />
      </Pressable>
      {/* Phones: tap the clue for the list of all clues (the keyboard's arrow
          key switches direction). Wide screens show the lists beside the grid. */}
      <Pressable
        style={{ flex: 1, gap: 2 }}
        onPress={() => (wide ? select(sel.idx) : setClueSheet(true))}
        accessibilityHint={wide ? undefined : "Shows all the clues"}
        testID="clue-bar-button"
      >
        <Text style={{ color: t.text, fontSize: 16 * fs }} testID="clue-bar">
          <Text style={{ fontWeight: "700" }}>{clue.number}{dir === "across" ? "A" : "D"} </Text>
          {clue.theme ? "★ " : ""}
          {clue.clue || "(clue coming soon)"}
        </Text>
        {help.hintsFor(dir, clue.number).map((h) => (
          <Text key={h.id} style={{ color: t.muted, fontSize: 14 * fs }} testID="hint-text">
            Hint: {h.clue}
          </Text>
        ))}
        {(wordValue || (clue.words ?? 1) > 1 || !wide) && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {!wide && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }} testID="all-clues-hint">
                <Ionicons name="list" size={13 * fs} color={t.muted} />
                <Text style={{ color: t.muted, fontSize: 12 * fs }}>All clues</Text>
              </View>
            )}
            {/* Answers of more than one word say so, left of the points. */}
            {(clue.words ?? 1) > 1 && (
              <View style={{ borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1, borderWidth: 1, borderColor: t.text }} testID="word-count">
                <Text style={{ color: t.text, fontSize: 12 * fs, fontWeight: "700" }}>{clue.words} words</Text>
              </View>
            )}
            {wordValue && (
              <Text style={{ color: wordValue.multiplier < 1 ? t.accent : t.muted, fontSize: 12 * fs, flexShrink: 1 }} testID="word-value">
                {wordValue.multiplier === 0
                    ? "Revealed: no points"
                    : `Worth ${wordValue.points} pts${wordValue.multiplier < 1 ? ` (was ${wordValue.base_points}: ${penaltyNote(wordValue, help.hintsFor(dir, clue.number).length)})` : ""}`}
              </Text>
            )}
          </View>
        )}
      </Pressable>
      {isAdmin && (
        <Pressable
          onPress={() => toggleFlag(dir, clue.number)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={flagged.has(`${dir}${clue.number}`) ? "Unflag this clue" : "Flag this clue for a rewrite"}
          testID="flag-clue"
          style={{ alignItems: "center", paddingHorizontal: 4 }}
        >
          <Ionicons name={flagged.has(`${dir}${clue.number}`) ? "flag" : "flag-outline"} size={20} color={flagged.has(`${dir}${clue.number}`) ? t.accent : t.muted} />
          <Text style={{ color: flagged.has(`${dir}${clue.number}`) ? t.accent : t.muted, fontSize: 10, fontWeight: "600" }}>
            {flagged.has(`${dir}${clue.number}`) ? "Flagged" : "Redo"}
          </Text>
        </Pressable>
      )}
      <Pressable onPress={() => { const n = stepClue(puzzle, dir, clue.number, 1); goToClue(n.dir, n.clue); }} hitSlop={10} accessibilityLabel="Next clue">
        <Ionicons name="chevron-forward" size={22} color={t.text} />
      </Pressable>
    </View>
  );
  const clueRow = clue && (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "stretch" }} testID="clue-row">
      <View style={{ flex: 1 }}>{clueBar}</View>
      {!done && pencilTrigger}
      {!done && helpTrigger}
    </View>
  );



  // ---- finished: a "Solved!" card over the puzzle. It pops in with confetti
  // when the puzzle is finished while you watch; it can be put away to look
  // at the finished grid, and brought back.
  const celebrate = done && !finishedBefore.current;
  const nextControls = (
    <>
      {nextGame ? (
        <>
          <Text style={{ color: t.text, fontSize: 14, textAlign: "center" }}>
            {nextGame.started_by === me ? "You" : groupData.names[nextGame.started_by] ?? "Someone"} started the next puzzle
          </Text>
          <Button title="Join" onPress={() => router.replace(`/game/${nextGame.id}`)} testID="join-next" />
        </>
      ) : (
        <>
          <Button title={isGroup ? "Start the next puzzle" : "Next puzzle"} onPress={() => setPickNext(true)} testID="start-next" />
          <Text style={{ color: t.muted, fontSize: 12, textAlign: "center" }}>
            {isGroup ? "Uses one of your puzzles; others join free. " : ""}
            {describeAllowance(allowance)}
          </Text>
        </>
      )}
      <Button
        kind="secondary"
        title={isGroup ? "Back to the group" : "Back"}
        // Opened from a link, a reload or the menu, there may be nothing to go back to.
        onPress={() => (isGroup ? router.navigate(`/group/${game.group_id}` as never) : router.canGoBack() ? router.back() : router.navigate("/"))}
        testID="solved-back"
      />
    </>
  );
  const nextPicker = done && (
    <Modal visible={pickNext} transparent animationType={Platform.OS === "web" ? "none" : "slide"} onRequestClose={() => setPickNext(false)}>
      <Pressable style={styles.backdrop} onPress={() => setPickNext(false)} accessibilityLabel="Close" />
      <View style={[styles.sheet, { backgroundColor: t.card, borderColor: t.line }]}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
          <Text style={{ color: t.text, fontSize: 18, fontWeight: "700" }}>Pick the next puzzle</Text>
          <PuzzlePicker groupId={game.group_id} size={PUZZLE_SIZE} onStarted={() => setPickNext(false)} />
          <Button kind="secondary" title="Close" onPress={() => setPickNext(false)} />
        </ScrollView>
      </View>
    </Modal>
  );
  const completion = done && !hideCard && (
    <Completion
      time={formatTime(elapsed)}
      points={game.paid_with === "replay" ? null : myPoints}
      scoreboard={isGroup ? scoreboard : null}
      me={me}
      colors={colors}
      celebrate={celebrate}
      onHide={() => setHideCard(true)}
      onShare={() =>
        shareText(
          resultText({
            puzzle,
            time: formatTime(elapsed),
            points: game.paid_with === "replay" ? null : myPoints,
            teammates: isGroup ? (scoreboard ?? []).filter((s) => s.user_id !== me).map((s) => s.display_name) : [],
            grid: resultGrid(puzzle, cells, a.cellsOf, help.valueOf),
          }),
        )
      }
    >
      {puzzle.theme && (
        <View style={{ backgroundColor: t.selectedWord, borderRadius: 10, padding: 12, gap: 4 }} testID="theme-reveal">
          <Text style={{ color: t.text, fontWeight: "800" }}>Theme: {puzzle.theme}</Text>
          {puzzle.theme_note ? <Text style={{ color: t.text, fontSize: 14 }}>{puzzle.theme_note}</Text> : null}
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <FavoriteStar puzzleId={game.puzzle_id} size={22} testID="completion-favorite" />
        <Text style={{ color: t.muted, fontSize: 13 }}>Favorite</Text>
      </View>
      {!isLocalGame(game.id) && (
        <Button kind="secondary" title="Watch the solve" onPress={() => router.push(`/watch/${game.id}`)} testID="completion-watch" />
      )}
      {game.paid_with === "replay" && (
        <Text style={{ color: t.muted, fontSize: 13, textAlign: "center" }} testID="replay-note">
          A replay: just for fun, no points.
        </Text>
      )}
      {game.daily && <Button title="Daily leaderboard" onPress={() => router.push("/daily")} testID="completion-daily" />}
      {race && (
        <Button
          title={(() => {
            const mine = race.racers.find((r) => r.is_me);
            return mine?.place ? `Race: you came #${mine.place} · see standings` : "Race standings";
          })()}
          onPress={() => router.push(`/race/${race.id}`)}
          testID="completion-race"
        />
      )}
      {nextControls}
    </Completion>
  );
  // With the card put away: a slim bar to bring it back.
  const actions = done && hideCard ? (
    <Pressable onPress={() => setHideCard(false)} style={[styles.banner, { backgroundColor: t.success }]} testID="solved-banner">
      <Text style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>Solved in {formatTime(elapsed)}!</Text>
      <Text style={{ color: "#fff", textDecorationLine: "underline" }}>Show results</Text>
    </Pressable>
  ) : null;

  const clueLists = clueColumns > 0 && (
    <ScrollView style={{ width: clueColumns, maxHeight: cellSize * a.n + 120 }} contentContainerStyle={{ gap: 12 }}>
      {(["across", "down"] as Dir[]).map((d) => (
        <View key={d} style={{ gap: 2 }}>
          <Text style={{ color: t.muted, fontWeight: "700", letterSpacing: 0.8, fontSize: 14 * fs }}>{d.toUpperCase()}</Text>
          {puzzle.clues[d].map((c) => {
            const active = clue?.number === c.number && dir === d;
            return (
              <Pressable key={c.number} onPress={() => goToClue(d, c)} style={{ flexDirection: "row", gap: 6, padding: 4, borderRadius: 4, backgroundColor: active ? t.selectedWord : "transparent" }}>
                <Text style={{ color: t.text, fontWeight: "700", width: 22 * fs, textAlign: "right", fontSize: 14 * fs }}>{c.number}</Text>
                <Text style={{ color: t.text, flex: 1, fontSize: 14 * fs }}>{clueText(c)}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );

  if (!wide) {
    // Phones and narrow windows: the grid fills the space between the status
    // line and the clue bar, zoomed in for big puzzles.
    return (
      <>
        {header}
        <View style={{ flex: 1, backgroundColor: t.bg, paddingHorizontal: 8, paddingTop: 6, gap: 6 }}>
          {status}
          {offlineNote}
          <ZoomGrid a={a} cells={cells} selected={sel.idx} word={word} wrong={wrong} pencil={done ? undefined : pencil} cursors={cursors} colors={colors} names={isGroup ? groupData.names : undefined} selectedClue={selectedClue} onPress={select} below={clueRow} />
          {actions}
          {helpMenu}
          {error ? <Body muted>{error}</Body> : null}
          {completion}
          {nextPicker}
        </View>
        {clueSheet && (
          <ClueSheet
            puzzle={puzzle}
            dir={dir}
            current={clue?.number}
            cells={cells}
            cellsOf={a.cellsOf}
            onPick={(d, c) => {
              setClueSheet(false);
              goToClue(d, c);
            }}
            onClose={() => setClueSheet(false)}
          />
        )}
        {showKeyboard && !done && <Keyboard onKey={typeLetter} onBackspace={backspace} dir={dir} onToggleDir={() => select(sel.idx)} pencil={pencilMode} />}
        {homeBar}
      </>
    );
  }

  return (
    <>
      {header}
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: t.bg }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 10, alignItems: "center" }}>
          {status}
          {offlineNote}
          <View style={{ flexDirection: "row", gap: 20, alignItems: "flex-start" }}>
            <View style={{ gap: 10, width: gridWidth }}>
              <Grid a={a} cells={cells} selected={sel.idx} word={word} wrong={wrong} pencil={done ? undefined : pencil} cursors={cursors} colors={colors} names={isGroup ? groupData.names : undefined} selectedClue={selectedClue} cellSize={cellSize} onPress={select} />
              {clueRow}
              {completion}
            </View>
            {clueLists}
          </View>
          {actions}
          {helpMenu}
          {error ? <Body muted>{error}</Body> : null}
          {nextPicker}
        </ScrollView>
        {wide && isGroup && !offline && (
          <View style={{ width: sidePanel, borderLeftWidth: 1, borderColor: t.line }}>
            <Chat groupId={game.group_id!} gameId={game.id} names={groupData.names} colors={groupData.colors} />
          </View>
        )}
      </View>
      {showKeyboard && !done && <Keyboard onKey={typeLetter} onBackspace={backspace} dir={dir} onToggleDir={() => select(sel.idx)} pencil={pencilMode} />}
      {homeBar}
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#0006" },
  sheet: { position: "absolute", left: 12, right: 12, bottom: 12, maxWidth: 520, alignSelf: "center", maxHeight: "85%", borderRadius: 14, borderWidth: 1 },
  status: { flexDirection: "row", gap: 16, alignItems: "center", justifyContent: "center" },
  dot: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  dotLetter: { color: "#fff", fontSize: 11, fontWeight: "800" },
  clueBar: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 8 },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap", justifyContent: "center" },
  banner: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10, maxWidth: 560, alignSelf: "stretch" },
});
