# Crossword

Solve crosswords together or alone, on iPhone, Android and the web.

```
app/          Expo (React Native) app: one codebase for iOS, Android and web
supabase/     Backend: database, security rules, live updates (Supabase)
generator/    Puzzle generator (grids, word list, clue bank or AI clues; writes .puz and .ipuz)
scripts/      load-puzzles.mjs: puts generated puzzles into the database (skips ones already there)
              puzzle-worker.mjs: makes new puzzles when players run out
              make-admin.mjs: gives an account admin access
              feature-requests.mjs: prints the feature request list, ranked (for picking what to build next)
              email-worker.mjs: sends the daily puzzle email to players who opted in
tests/        Backend tests (run against a local Supabase)
```

## What works today

- **Accounts:** email and password sign-up and sign-in.
- **Friend links:** everyone has a personal link (`/f/CODE`). Opening it makes you friends.
- **Friend suggestions and requests:** the Friends tab lists "People from your groups": members of groups you're in right now who aren't your friends, with the groups you share and puzzles you've solved together. Never friends of friends. "Add" sends a request, which the server only allows when you share a group. The other person can accept or decline; a decline is never shown to the sender and can't be resent. Two people asking each other become friends. Suggestions can be hidden.
- **Phrase answers** show how many words they are after the clue ("Very much, informally (2 words)"). Word counts come from the dictionary's phrase list when a puzzle is loaded (`generator/src/enumeration.js`); `node scripts/add-word-counts.mjs` adds them to puzzles loaded earlier (`npm run local` does this itself).
- **Puzzle names:** generated puzzles show as their level and size plus when that game was started, in the player's own time ("Medium 15×15 · Today 3:42 PM", "Yesterday 9:05 AM", "Sat, Nov 29, 3:42 PM"), instead of the generator's "15x15 Medium #359856284". Puzzles with a real title (a theme) keep it, with the start time after it. See `app/lib/title.ts`.
- **Groups:** create one from your friends, or share an invite link (`/join/CODE`). Tapping a group (Groups tab or the desktop sidebar) goes straight into its puzzle in progress, with the chat beside it on wide screens; with no puzzle going, it opens the group page to start one. A group's settings (your letter color, members and ownership, invite link, name, leaving) are behind a cog: on the desktop layout, in the corner of the group's row in the sidebar (shown on the group you're in, and on any group you point at); on phones and narrow windows, in the puzzle and group headers, next to the chat bubble. The Groups tab shows each group's puzzle in progress (level, size, and how much is filled in, not how much is right, so it gives nothing away) with a Join button straight into it.
- **Group ownership:**
  - The creator owns the group.
  - The owner can hand the group to any member, add or remove members, rename the group, and turn the invite link on or off.
  - If the owner leaves, the most active member becomes owner: points for letters entered and messages sent in that group over the last 30 days, with ties going to whoever joined first.
  - When the last member leaves, the group and its chat are deleted.
- **Solving:**
  - **Picking a puzzle:** pick one of four cards: an Easy (1–3), a Medium (4–6) and a Hard (7–10) 15×15, or an **Expert**, a Sunday-size 21×21 with the hardest words and clues (every 21×21 is Expert, whatever its 1–10 score; it scores points normally, so roughly twice a 15×15). Each card shows its 1–10 difficulty and estimated time; each with its 1–10 difficulty and estimated time; "Show others" swaps them. The levels differ mainly in their words: Easy uses the most familiar everyday words, Hard rarer ones. The score is half the words (US-usage familiarity, scaled to what 15×15 grids span) and half the clues (how tricky), and also shows on the puzzle screen and in puzzle lists. **Nobody is ever offered a puzzle they've seen:** for a group, no current member may have started it, worked on it (in any group, even one they left) or had it played in a group they're in. If a level runs out, its card offers **"Make a new one"** instead of a repeat: the request goes in a queue, everyone in the group sees "Making your puzzle…", and the puzzle worker generates a fresh 15×15 (about 1–2 minutes; Hard up to 3) that appears on the card for everyone. Making one is free; starting it uses the starter's puzzle as usual. Duplicate asks (same group, size and level) are merged, and each person can ask for 10 a day (`puzzle_requests_per_day` in `app_config`). If a fresh grid scores outside the level asked for, the worker tries again, and keeps the near miss in the library for its own level. **Puzzles are also made ahead of demand:** every 5 minutes the worker checks that each level has at least 20 puzzles the busiest player hasn't seen (`pool_min_unseen` in `app_config`; 10 for Expert, `pool_min_unseen_expert`, since a 21×21 takes about 30 seconds to 4 minutes to make), and queues more (5 at a time per level, `pool_max_queued`) if not; players' own requests always go first. The admin dashboard shows each level's count. Deleting a group deletes its chat but keeps its game history, so seen puzzles stay seen.
  - Start a puzzle solo or with a group. Full-size 15x15 is the default, so a group has plenty to work on together (a hard 15x15 typically takes 30–60 minutes); 9x9, 7x7 and 5x5 are there for quick games.
  - On phones, big grids zoom in to finger-sized squares and scroll to follow your cursor; a button shows the whole grid.
  - Everyone in the group sees letters appear live, colored by who typed them, and sees each other's cursors.
  - **Each member picks their own color per group** (Members tab) from 12 distinct colors; no two members share one, new members get a free color automatically, and changes show live. Blue is reserved for revealed letters. The palette is `player_colors` in `app_config`.
  - The timer and the "solved" banner work. From the banner, anyone in a group can **start the next puzzle** (same size and difficulty; it uses one of *their* puzzles), and everyone else sees "Alice started the next puzzle" with a Join button (free). Solo puzzles get a "Next puzzle" button.
  - **Help menu**, with what each option costs the words it touches (in group games, for everyone):

    | Help | Points |
    |---|---|
    | Hint: another clue for the word | −25% each |
    | Check for mistakes (square, word, puzzle) | ½ for words that had a mistake |
    | Clear mistakes (word, puzzle) | ½ for words that had a mistake |
    | Reveal (square, word, puzzle) | none for revealed words |

    Penalties stack (a hint and a mistake = 37.5%). Help is charged whether or not the word was already right, and reveal only counts for squares it actually changes, so using help never gives away which answers are correct.
  - **Points stay hidden while solving,** so they can't be used to check answers: no running total, no "+N" when a word is right, and leaderboards don't move mid-puzzle. Points settle (help penalties applied) when the puzzle is finished, shown as "You earned N points", or when the player's week ends if it isn't finished. The clue bar shows what the current word is worth and any hints shown. The amounts are `hint_penalty` and `check_multiplier` in `app_config`.
  - The answers stay on the server, so players can't peek.
- **Wide web layout** (browser windows 1024px and wider, signed in): a top bar with Play / Leaders / Friends and an account menu (account & settings, notifications, help & support, admin, appearance, sign out), and a left sidebar with your solo puzzle in progress ("Continue your puzzle", or "New solo puzzle") and your groups, each with its unread badge and how full its puzzle is. Narrower windows and the phone apps keep the bottom tabs. See `components/WebShell.tsx` and `lib/shell.ts`.
- **Help and zoom on the puzzle:** the Help button sits right beside the current clue. On phones (and narrow windows), pinch the grid with two fingers to zoom anywhere from the whole grid to big squares (a trackpad pinch or Ctrl + scroll does the same on a computer); the zoom button still jumps between the whole grid and a comfortable tapping size.
- **Screen sizes (web):** checked by `tests/e2e-sizes.cjs` from a 320px phone to a 1920px screen, plus an iPad in both orientations. Nothing scrolls sideways. Touch-only browsers (tablets) get the on-screen keyboard at any size. On wide screens the chat sits beside the grid (narrower below 1280px), the clue list shows only when there's room for it, and the grid grows up to 760px.
- **Chat safety:** chat is text only. No images or files can be sent, messages are never shown as clickable links, and the server refuses any message containing a link (web addresses, bare domains like example.com or bit.ly/…, mailto:/data:/javascript: links, and "example dot com" spellings). Emojis are fine. The same rule covers display names and group names. The check is `contains_link()` in the database, mirrored in `app/lib/safety.ts` so people see why before sending.
- **Push notifications** (phone app; Me → Notification settings). Each kind can be switched off: group chat, friends solving your group's puzzle, new group puzzles, a group puzzle finished (with your points), friend requests and new friends, being added to a group, winning the weekly prize, and a puzzle you asked for being ready. Never for your own actions. To keep it quiet: chat is bundled per group ("3 new messages…"), held 30 seconds, sent at most every 5 minutes, and dropped if you read it meanwhile; "friend solving" only fires after they've typed 5 letters in 10 minutes, at most once per friend per group every 3 hours, and not while you're solving it yourself. Events queue in `notifications_outbox` (already filtered by settings); `node scripts/notify-worker.mjs` sends them through Expo's push service and forgets phones that uninstalled. The phone asks for permission from the settings screen; signing out stops notifications to that phone. The web app shows the settings but gets no pushes.
- **Unread chat badges:** a count on a puzzle's chat button (phones), on each group card and the Groups tab, and on a group's Chat tab. The server keeps what each person has read in each group (`group_reads`), so every device agrees; an open chat marks itself read, and history from before you joined doesn't count as new.
- **Group chat:** one ongoing chat per group that lasts as long as the group exists. Each message records which puzzle was going on. On wide screens the chat sits beside the puzzle; on phones it opens from the chat icon.
- **Free limit:**
  - 3 puzzle starts per person per day, resetting at their local midnight.
  - Joining someone else's group puzzle is free.
  - After the free 3, puzzle credits are used, then the paywall appears.
  - Subscribers are unlimited.
  - The limit lives in `app_config` (`free_daily_starts`).

- **Leaderboards:** weekly Global, Region and Friends boards. Each region's week ends Saturday at midnight on that region's clock.
  - **Points:** each solved word scores its letters × a rarity bonus (×1 for very common up to ×2 for rare, using US usage frequency) × a clue bonus (×1 for a direct clue up to ×2 for a tricky one, as rated when the clue is written).
  - **Who scores:** a word's points go to whoever typed most of its letters; ties go to whoever finished it.
  - **No shortcuts:** revealed words don't score, and replaying a puzzle earns nothing.
  - **In the puzzle:** you see "+9 pts" the moment you solve a word.
- **Weekly prize:** the top player in each region gets 7 days of unlimited puzzles, starting as soon as that region's Saturday midnight passes.
  - It's awarded by an hourly scheduled job (`award_weekly_prizes`) that only pays out finished weeks, once each.
  - **Region comes from the device's time zone.** No location permission is needed. Time zones that keep the same clock all year share a region: New York, Detroit and Toronto are all "Eastern Time (US & Canada)", while Arizona (no daylight saving) is its own. Common clocks have friendly names (`time_zone_names`); any other zone gets one like "UTC+5:45", created the first time someone uses it. The region follows the phone when it changes time zones.
  - **Home region per week:** all of a player's points for the week count in the region where they scored most of them (an even split goes to the region they scored in most recently). Each player appears on one regional board with their full total, and travelers aren't split. A player's week follows their home region's clock: when that region's week ends and its prizes go out, their score resets, and anything they score afterwards starts their new week (even if their phone is in a time zone where it's still Saturday). Until then, their points keep counting in the current week, even if their phone's clock has passed midnight.
  - **Tied first place:** everyone tied wins, and tied players share a rank on the board (1, 1, 3).
  - **One prize per account per calendar month.** Players who already won this month are skipped. The prize goes to the top score among everyone else, ties included.
  - The app sends the device's time zone to the server, so the 3 free puzzles a day also reset at each person's own midnight.
  - Each region's time zone is in the `regions` table, the prize length is a setting in `app_config`, and the point formula is `word_points()`.
- **Offline play:** while online, the app keeps up to 5 unplayed puzzles per level on the device (about 10 KB each) plus your games in progress. With no connection, the Play tab lists them: continue a saved game or start a downloaded puzzle, solo or for one of your groups. Letters are saved with the time they were typed and sent when the connection returns (`sync_offline`). The server then replays each game's letters in typing order, so whoever finished a word first gets its squares and points, even if someone else finished it online in the meantime. Games started offline are charged when they sync, against the day they were started; with no starts left that day, the game isn't saved. Hard cutoff: letters typed before your current week began still go on the board but earn nothing, and closed weeks never change. Times that can't be trusted (before the last download, in the future, out of order, or impossibly fast) count as typed at sync and score nothing. Check, hints and reveal need a connection.
- **Low network use:** group games send each letter as it's typed so everyone sees it live. Solo games keep letters on the device and back them up about once a minute (and straight away when the grid is full, when leaving the puzzle, when the app goes to the background, and before using help), so progress carries over to the web or another device; they open no live connection. The app only checks for a connection while it's offline (every 15 seconds); online, it relies on requests failing and the browser's online/offline events. Refreshing the download re-sends only games that changed. An idle app makes no requests.
- **Several devices:** each install sends a random device id (`x-device-id`, see `app/lib/device.ts`). Offline letters are checked against that device's own last download, so a tab left open at home doesn't spoil a phone's flight. Each device is given different puzzles to keep, so the same one isn't started offline twice. Devices correct their clocks from the server's time on every sync. In group games, offline letters typed after the account was active online on another device get no head start (they count from sync, but can still score), so answers seen on a second device can't be backdated. A backup that finds letters typed elsewhere reloads the board; group boards and chat reload after the live connection drops and comes back; browser tabs share one saved copy and only one of them backs up at a time. On the web, `npm run export:web` (in `app/`) builds a version whose service worker keeps the app's own files, so a closed tab reopens offline.
- **Appearance:** System, Light or Dark, under Me. Saved on each device.
- **Puzzle files:** the generator writes `.puz` (Across Lite, the format almost every crossword app opens) and `.ipuz` (the open JSON standard).
- **Your account** (Me → Account). People sign in with their email; display names don't have to be unique.
  - **Change name, email or password:** each one is confirmed with a 6-digit code emailed to your current address. The database itself refuses a change without a code confirmed in the last 10 minutes, so a stolen sign-in can't change them. A new email gets its own code too, and you sign in with it from then on.
  - **Display names** can change any time (each change still needs a code). To add a waiting period, set `name_change_days` in `app_config`.
  - **Forgot password?** on the sign-in screen: a code to your email, then a new password. Passwords need 8+ characters.
  - **Email me a code instead:** sign in with a code sent to your email, no password needed.
- **Continue with Apple / Google** on the sign-in screen (shown only once those are switched on). On iPhones Apple uses its own Face ID sheet; elsewhere a secure browser window or page opens and comes back to `/auth-callback`. Signing in with Google or Apple on an email that already has an account goes into that same account. Apple may give a hidden forwarding address; codes still arrive through it. Accounts made this way have no password until they "Set a password" (with an emailed code), and two-factor still applies.
- **Connecting Google or Apple:** Me → Account lists the ways to sign in. "Connect Google" / "Connect Apple" add one to the current account, so it opens this account even if Google or Apple shares a different email (or Apple's hidden relay address). Either can be disconnected as long as another way in remains (email codes always work). If that Google or Apple account already has its own Crossword account, the app says so and points to support.
- **Signing out:** Me → Sign out signs out this device only (it backs up first, and warns if letters still haven't synced, which then stay saved on the device). Me → Account → Sign out of all other devices ends every other session and keeps this one; the others are signed out within the hour, when their sign-in next refreshes.
- **Two-factor authentication** (Me → Two-factor authentication): scan a QR code (or paste the key) into any authenticator app, enter the first code, and save 10 one-time recovery codes. After that every sign-in (password or emailed code), password reset and account change also needs the app code. The server enforces it: until the app code is entered, the API refuses everything except using a recovery code. A recovery code turns two-factor off so someone who lost their phone can get in and set it up again (10 tries an hour). **Admins must have it on** to use any admin tool or see support conversations; admins can reset a player's two-factor after checking it's really them.
  - Emails use the templates in `supabase/templates/`. "Your password/email was changed" heads-up emails are set up in `config.toml` for the hosted service (the local one is too old to send them). Locally, all emails land in the test mailbox at http://127.0.0.1:54324.
  - To change someone's email or password by hand for support, run SQL with `set local app.trusted_account_change = 'on'` first.
- **Clue ratings learn from play.** Every finished puzzle records, for each clue, whether players needed a hint, check or reveal. Once a clue has 20 plays (`clue_min_plays`), a nightly job (pg_cron, 4:17 UTC) rates it by its help rate: up to 15% easy, up to 35% medium, more hard (`clue_easy_max_help`, `clue_medium_max_help`). Harder clues are worth more points from then on (points already earned don't change), and puzzles' 1–10 scores update too. Clues more than 60% of players need help with (`clue_rewrite_help`) appear in **Admin → Clues to review**, where an admin rewrites the clue everywhere it's used or keeps it as hard; every change is listed there. `node scripts/export-clue-feedback.mjs` then feeds the new ratings and rewrites back to the generator's clue bank.
- **Excluded words** (Admin → Excluded words): words that never appear in new puzzles. Search the list, add a word with an optional reason (it shows how many live puzzles use it, with an option to hide those; the worker makes replacements), or allow a word again. The puzzle worker reads the list before every puzzle (`generate.mjs --exclude-file`). It started with the words from `generator/data/exclude.txt`; the generator's adult-words list and blocklist still apply too.
- **Feature requests:** Me → Feature requests. Players suggest an idea (title up to 80 characters, details up to 500, no links, 5 a day) and back other ideas with ▲ (tap again to take the vote back). New ideas are seen only by their author until a moderator or admin approves them in **Staff tools → Feature requests**, where staff can also edit wording, merge duplicates (votes move over), hide ideas, set the status (Suggested, Planned, In progress, Done, Not planned) and add a note players see. The list is ranked by money donated toward each idea, then votes; only moderators and admins see the amounts. Donations aren't switched on yet: the `feature_donations` table is ready for the payment webhook (App Store, Google Play, Stripe). `node scripts/feature-requests.mjs` prints the ranked list (`--all` for finished and hidden ones, `--json`, `--out file.md`); it uses the same connection settings as load-puzzles.mjs.
- **Letter Set (second game):** seven letter tiles; find every common word of 4 to 7 letters you can make from them, each tile used once per word (a used tile greys out until deleted). Found words show A to Z per length with blanks for the missing ones, as a hint. Plurals and other regular forms count (-s, -es, -ed, -ing, -er, -est): a form of a common word is required if it's in the frequency data. Words with an apostrophe count too, typed and shown without it (dont, youre, mens; list in `generator/data/letter-game-contractions.txt`). Stuck players can tap a blank for a letter of that word, and again for the next (`letter_hint`; stops one letter short; shared in a group game). Streak: a day counts when you find `letter_streak_goal` words (app_config, default 10) yourself in that day's letters, solo or with a group. Pick it with the game tiles on the Play tab, or the Crossword / Letter Set switch on a group's page. Today's letters are free for everyone (one solo game a day from the smaller puzzles, about 20 to 30 words; and a shared game per group from the bigger ones, 30 to 70 words, same puzzle for every group that day) and don't count toward the daily limit; extra Letter Sets use one puzzle from the same allowance as crosswords. Words are checked on the server (`letter_submit`); the answer lists (`letter_answers`) can't be read by players. Puzzles come from `generator/letter-game.mjs`, which has its own word rules: real dictionary words above a frequency bar (a word only counts as a name if every meaning the dictionary stores is a specific person, place, currency or brand), minus the crossword blocklists and `generator/data/letter-game-exclude.txt`. Each puzzle is built from a 7-letter word (so one word uses every tile) and has 20 to 70 words. `scripts/letter-puzzles-sql.mjs` writes a batch into a migration with a daily schedule, fullest puzzles (28+ words) as dailies; the current 785 cover dailies through 2027, and past dailies can be replayed as extras.
- **Letter colors:** each member picks a color per group (group settings): the palette, their recent picks, or a big set of more colors. A color has to be clearly different from every other member's (CIE76 distance of 20 or more, so no near-twin purples), readable on a white square, and not mistaken for the grid's blue (revealed) or red (wrong) letters; ones that don't qualify are hidden. The extra colors sit in a "More colors" dropdown. The database enforces the same rules in `set_my_color` (limits in `app_config`: `color_min_distance`, `color_min_contrast`, `color_reserved`) and remembers each player's last six custom colors.
- **No draft clues for players:** the generator marks words it has no written clue for with "(clue needed)" or a dictionary definition ending "(form of ___)". The loader swaps those for a written clue from `generator/data/claude-clues.tsv` / `curated-clues.tsv` (and drops draft hints); a word with no written clue at all stops that puzzle from loading (the puzzle worker just makes another). To clean puzzles already in a database: `node scripts/fix-draft-clues.mjs` (shows the changes), then `--go`.
- **Sunday puzzle (themed):** each Sunday a themed 15×15 opens on the Play tab and stays open all week (Sunday to Saturday, by each player's date). It's free, and can be played solo or with a group (one shared game per group). Theme answers are starred (★) in the clues, and the Solved! card reveals the theme. Earlier Sundays stay playable under "Past Sunday puzzles". Weekly puzzles are kept out of regular play and can't be read before their Sunday. A themed daily (for a holiday) works the same way: schedule it with `"daily": "YYYY-MM-DD"`.
  - **Making one:** `node generator/generate.mjs --size 15 --difficulty medium --bank-clues --title "Winter Fun" --theme "Winter Fun" --theme-entry "SNOW ANGEL" --theme-entry "ICE SKATES" --theme-entry "SKI LIFT"`. Theme answers go in mirrored across rows: pairs must match in length (e.g. two 9s), and a third, middle one needs an odd length of 7 or less (or exactly 15). Three answers fill reliably (a minute or two); four rarely do yet. Then write the theme clues, any clue fixes and the reveal in a small edits file (see `data/themed/edits/`) and run `node scripts/finish-themed.mjs <generated puzzle.ipuz> <edits.json>`, which refuses to finish while a theme answer or any clue still lacks a written clue. Load with `node scripts/load-puzzles.mjs data/themed`. The schedule so far is in `data/themed/sundays.json`.
- **Daily puzzle email (opt-in):** a checkbox at the bottom of the Solved! card, "Email me each morning when the daily puzzle is ready" (also in Me → Notification settings → Email). It's off unless ticked. `scripts/email-worker.mjs` sends it at 8 a.m. in each player's time zone (the `daily_email_hour` setting), once a day, with their streak, and skips anyone who's already started today's daily. Every email has a one-click unsubscribe link (works signed out). Set `SMTP_URL` (e.g. `smtps://user:password@smtp.yourprovider.com:465`), `MAIL_FROM` and `APP_URL`; locally the emails land in the test mailbox at http://127.0.0.1:54324.
- **Puzzle archive and favorites:** Me → Puzzle archive lists every puzzle you've finished (solo, daily, races, and group puzzles you typed in), newest first, with your time and points. Tap the star (in the archive or on the Solved! card) to keep a puzzle in Favorites. "Play again" starts a fresh solo copy for free: replays never earn points, don't use a free puzzle, and don't count toward streaks or stats.
- **Watch the solve:** once a puzzle is finished, "Watch the solve" (on the Solved! card, or Watch in the archive) plays the grid filling in again, letter by letter, in each player's color, including fixes. Long pauses are cut down so a replay lasts about 6 to 20 seconds; there's pause, start over, skip to the end, and 1×/2×/4× speed, plus how many letters each person typed. Only people who played the puzzle (or are in its group) can watch it. Breaks longer than 2 minutes are left out of the replay clock.
- **Accessibility:** grid squares tell screen readers their row and column, clue numbers, letter, who typed it, and whether it's revealed, a pencil guess or marked wrong; the selected square also reads its clue, and black squares are skipped. Revealed squares get a corner mark, so they don't rely on color alone. Me → Appearance has **High contrast** (black and white, strong outlines) and **Color-blind-safe letter colors** (an Okabe-Ito-based set that stays distinct with color blindness; only changes what you see). Both are saved on the device. Test: `node tests/e2e-accessibility.cjs <screenshot folder>`.
- **Support:** Me → Contact support. Players write in (no links, like chat) and see replies in the app; writing again reopens a closed conversation.
- **Admin** (Me → Admin, only for admin accounts). Admins are added only from the command line: `node scripts/make-admin.mjs you@example.com` (`--remove` to take it away). Every admin action is checked on the server and logged on the account.
  - **Dashboard:** accounts, subscribers, free access given, bans, open support conversations; and for today / this week / month / year: puzzles started and solved, active players, new accounts, starts that didn't use a free puzzle, and new puzzles made.
  - **Accounts:** search by name, email or friend code; listed busiest first for the chosen period. Each account shows email, sign-in times, plan, credits, groups and friends, and **puzzles per day (last 14), week (12), month (12) or year (5)**, split into started (free or paid) and joined, plus solved and all-time totals. Times follow the admin's device clock.
  - **Free unlimited puzzles:** 1 week, 30 days, 1 year, any number of days, or no end. Extra days go after any they already have; it can be ended any time. Puzzle credits can be given too.
  - **Ban** (with a reason): signs them out everywhere at once, blocks signing in, takes them out of their groups (ownership passes on as if they'd left) and off the leaderboards and prizes. **Unban** lets them sign in again; they rejoin groups by invite. Admins can't be banned.
  - **Support inbox:** open / closed / all, newest first, flagged when waiting for a reply. Admins reply as "Support" (and can include links), close or reopen, and jump to the account.

## Not done yet

- **Payments:** the paywall screen is a placeholder. The plan is to use RevenueCat for the App Store and Google Play (both require their own in-app purchases for digital goods) and Stripe for the web. Webhooks would write to the `subscriptions` and `puzzle_credits` tables, which players can't change.
- **Sign in with Apple and Google.** If the iPhone app offers Google sign-in, Apple requires Sign in with Apple as well.
- **https links that open the app** ("universal links"). For now, the phone apps share `crossword://` links.
- **Livelier clues:** puzzles are clued from the clue bank (about 190,000 clues: about 830 hand-written, the rest from WordNet; see `generator/README.md`). They're plain but proper crossword clues. Claude-written clues need an Anthropic API key.
- **An app name, icon and store listings.**

## Running it locally

Needs Node 20+ and Docker.

```bash
npm install
npx supabase start                      # local backend (database, auth, live updates)
npm test                                # backend tests

# Puzzles
cd generator && npm install
node generate.mjs --size 5 --difficulty easy --count 10 --out puzzles/batch   # clues from the clue bank
cd .. && node scripts/load-puzzles.mjs generator/puzzles/batch
node scripts/puzzle-worker.mjs          # keeps running: makes new puzzles on request

# App
cd app && npm install
cp .env.example .env.local              # put in the URL and publishable key from `npx supabase status`
npx expo start                          # press w for web, or scan the QR code with Expo Go on a phone
```

## Testing on your home network

Run the whole thing on your own computer and use it from any phone, tablet or laptop on the same Wi-Fi.

**One-time setup:**
1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it. (On Windows it asks to set up WSL 2; say yes and restart if it asks.)
2. Install [Node.js](https://nodejs.org) 20 or newer (the "LTS" download).
3. Download the project (`git clone …`, or GitHub's "Download ZIP") and open a terminal in its folder.

**Then, each time:**

```
npm run local
```

The first run takes a while (it downloads the database images and installs packages). When it's ready it prints a link like `http://192.168.1.20:8080`: open that on any device on your Wi-Fi. It also prints where to read emails (sign-in codes and password resets don't really get sent; they land in a mail viewer on your computer).

What it does: starts the database and sign-in server in Docker, points the app at your computer's network address (so phones can reach the database, not just the computer itself), loads the starter puzzles from `data/starter-puzzles/` (5 each of Easy, Medium and Hard, 3 Expert), keeps the puzzle worker making more in the background, and serves the web app.

- Wrong address (say you're on a VPN)? `npm run local -- --ip 192.168.1.20`
- Working on the app? `npm run local -- --dev` serves a live-reloading version instead (slower to load on phones).
- Phones can't connect? Allow incoming connections for Node and Docker when your computer asks, or in its firewall settings. Both devices must be on the same network (guest Wi-Fi often isolates devices).
- Make yourself an admin: `node scripts/make-admin.mjs you@example.com`
- Stop: Ctrl-C stops the app and the worker; `npx supabase stop` stops the database. Your accounts and games are kept for next time.

Not available this way: Google/Apple sign-in, push notifications and payments (they need real accounts and a public address), offline reopening of a closed tab (browsers only allow that on https or localhost), and the installed phone app (phones use the web app in their browser).

## Going live (what you'll need)

| What | Why | Cost |
|---|---|---|
| Supabase project | Hosted database, accounts, live updates | Free to start, $25/mo Pro |
| Apple Developer account | iPhone app | $99/yr |
| Google Play developer account | Android app | $25 once |
| Expo (EAS) account | Builds the phone apps in the cloud | Free tier to start |
| RevenueCat | Subscriptions and purchases across stores | Free until $2.5k/mo revenue |
| A domain | Website, and links that open the app | ~$12/yr |
| Email sending (e.g. Resend) | Sign-in codes; Supabase's built-in sender only allows a few emails an hour | Free for 3,000/mo |
| Anthropic API key | Writing clues | Cents per puzzle |
| Small always-on server (e.g. Fly.io, Railway, a $5 VPS) | Runs the puzzle worker and the notify worker (`scripts/notify-worker.mjs`), with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `ANTHROPIC_API_KEY` set | ~$5/mo |

Push notifications need the app linked to an Expo project (`npx eas init` in `app/`, which adds the project ID to `app.json`), Apple push credentials (EAS sets these up on the first `eas build`) and a Firebase project for Android (its `google-services.json`). Expo's push service is free. If you turn on "enhanced push security" in Expo, give the notify worker `EXPO_ACCESS_TOKEN`.

Web version: every push to `main` that touches `app/` builds the web app and publishes it to GitHub Pages at https://meisjoe.github.io/Collaborative-Crossword/ (`.github/workflows/pages.yml`; also runnable by hand from the Actions tab). One-time setup: in the repository's Settings → Pages, set Source to "GitHub Actions". The build uses the live database's URL and publishable key (public by design) and `EXPO_PUBLIC_BASE_URL=/Collaborative-Crossword`, because Pages serves the site under the repository name; links, sign-in return addresses and the offline cache all follow that base. The Supabase auth settings allow `https://meisjoe.github.io/Collaborative-Crossword/**` as a return address. To serve it from your own domain instead, add the domain in Settings → Pages, drop `EXPO_PUBLIC_BASE_URL` from the workflow and add the domain to the auth allow list.

To deploy the backend: `npx supabase link --project-ref <ref>` then `npx supabase db push`.

## Turning on Apple and Google sign-in

The buttons appear by themselves once a provider is switched on in Supabase (Authentication → Sign In / Providers). Your Supabase callback address is `https://<project-ref>.supabase.co/auth/v1/callback`. Add `https://<your-domain>/auth-callback**` and `crossword://auth-callback**` under Authentication → URL Configuration → Redirect URLs (the `**` lets the "connect" flow add `?linked=google`).

**Connecting Google or Apple to an existing account** (Me → Account → Connect Google / Connect Apple) also needs Authentication → Sign In / Providers → *Allow manual linking* switched on (`enable_manual_linking` in `supabase/config.toml` for local).

**Google** (free): in Google Cloud Console → APIs & Services → Credentials, create an OAuth client ID of type *Web application*, with the Supabase callback address above as an authorized redirect URI. Put its client ID and secret into Supabase's Google provider. (Set the consent screen's app name and logo, too.)

**Apple** (included in the $99/yr developer account): in developer.apple.com → Certificates, IDs & Profiles:
1. On the app's App ID (`com.example.crossword`, change it to yours in `app/app.json`), turn on *Sign in with Apple*.
2. Create a *Services ID* (e.g. `com.yourname.crossword.web`) for the web, with your domain and the Supabase callback address.
3. Create a *Key* with Sign in with Apple enabled and download the `.p8` file.
4. In Supabase's Apple provider, enter the Services ID and App ID as client IDs, and the secret made from the key (Supabase's Apple page links a generator; the secret has to be renewed every 6 months).

Phone builds: the iPhone app needs a development or store build (`eas build`), not Expo Go, for the Apple sheet. Never paste keys into chat or commit them.

## Local development note

In this development container, Supabase's images were pulled from Docker Hub
(`SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`), and the realtime image was
rebuilt locally to listen on IPv4 because the container has no IPv6. Neither
is needed on a normal machine.
