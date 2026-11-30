// Sends push notifications. Events in the database (chat, new group puzzles,
// friend requests, ...) queue them in notifications_outbox, already filtered
// by each person's settings and throttled; this worker sends what's due to
// their phones through Expo's push service, a few seconds at a time.
//
//   node scripts/notify-worker.mjs           (keeps running; Ctrl-C to stop)
//   node scripts/notify-worker.mjs --once    (send what's due, then exit)
//
// Same connection settings as load-puzzles.mjs. Optional: EXPO_ACCESS_TOKEN
// (if "enhanced push security" is on in your Expo account), and PUSH_URL to
// send somewhere else (tests).

import { serviceClient } from "./load-puzzles.mjs";

const PUSH_URL = process.env.PUSH_URL ?? "https://exp.host/--/api/v2/push/send";
const POLL_MS = Number(process.env.NOTIFY_POLL_MS ?? 5000);
const once = process.argv.includes("--once");
const db = serviceClient();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function sendBatch(messages) {
  const headers = { "content-type": "application/json", accept: "application/json" };
  if (process.env.EXPO_ACCESS_TOKEN) headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  const res = await fetch(PUSH_URL, { method: "POST", headers, body: JSON.stringify(messages) });
  if (!res.ok) throw new Error(`push service said ${res.status}`);
  return (await res.json()).data ?? [];
}

async function tick() {
  const { data: due, error } = await db.rpc("claim_notifications", { max_rows: 100 });
  if (error) return log("claim failed:", error.message);
  if (!due?.length) return 0;
  // One push message per phone; Expo takes up to 100 per request.
  const messages = [];
  for (const n of due) {
    for (const to of n.tokens) {
      messages.push({ nid: n.id, msg: { to, title: n.title, body: n.body, data: n.data, sound: "default", channelId: "default" } });
    }
  }
  const failed = new Map();
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    try {
      const tickets = await sendBatch(chunk.map((m) => m.msg));
      tickets.forEach(async (t, k) => {
        if (t.status === "ok") return;
        const m = chunk[k];
        // The app was uninstalled or notifications turned off: stop using that token.
        if (t.details?.error === "DeviceNotRegistered") await db.rpc("forget_push_token", { t: m.msg.to });
        else failed.set(m.nid, t.message ?? t.details?.error ?? "error");
      });
    } catch (e) {
      for (const m of chunk) failed.set(m.nid, e.message);
    }
  }
  for (const n of due) {
    await db.rpc("finish_notification", { nid: n.id, ok: !failed.has(n.id), err: failed.get(n.id) ?? null });
  }
  log(`sent ${due.length - failed.size} notification(s)${failed.size ? `, ${failed.size} failed` : ""}`);
  return due.length;
}

let stopping = false;
process.on("SIGINT", () => (stopping = true));
process.on("SIGTERM", () => (stopping = true));
log("notify worker ready");
while (!stopping) {
  const n = await tick();
  if (once && !n) break;
  if (!n) await new Promise((r) => setTimeout(r, POLL_MS));
}
log("notify worker stopped");
