// Sends the daily puzzle email to players who opted in (a checkbox on the
// "Solved!" card, or Me → Notification settings). At 8 a.m. in each player's
// own time zone, unless they've already started today's daily.
//
//   node scripts/email-worker.mjs           (keeps running; Ctrl-C to stop)
//   node scripts/email-worker.mjs --once    (send what's due, then exit)
//
// Same database settings as load-puzzles.mjs, plus:
//   SMTP_URL   your email provider's SMTP address, e.g.
//              smtps://USER:PASSWORD@smtp.example.com:465
//              (default: the local stack's test mailbox, smtp://127.0.0.1:54325)
//   MAIL_FROM  e.g. "Crossword <daily@yourdomain.com>"
//   APP_URL    where the app lives, for the links, e.g. https://crossword.example.com

import nodemailer from "nodemailer";
import { serviceClient } from "./load-puzzles.mjs";

const SMTP_URL = process.env.SMTP_URL ?? "smtp://127.0.0.1:54325";
const FROM = process.env.MAIL_FROM ?? "Crossword <daily@example.com>";
const APP_URL = (process.env.APP_URL ?? "http://localhost:8081").replace(/\/$/, "");
const POLL_MS = Number(process.env.EMAIL_POLL_MS ?? 60000);
const once = process.argv.includes("--once");
const db = serviceClient();
const mail = nodemailer.createTransport(SMTP_URL);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The email for one player. Exported for tests. */
export function dailyEmail(r) {
  const play = `${APP_URL}/daily`;
  const stop = `${APP_URL}/unsubscribe?t=${r.token}`;
  const first = (r.display_name ?? "").split(/\s+/)[0] || "there";
  const streak =
    r.current_streak > 1
      ? `You're on a ${r.current_streak}-day streak. Solve today's to keep it going!`
      : r.current_streak === 1
        ? "You solved one yesterday. Make it two days in a row!"
        : "A fresh puzzle, the same one everyone's solving today.";
  const subject = r.current_streak > 1 ? `Today's daily puzzle is ready (${r.current_streak}-day streak!)` : "Today's daily puzzle is ready";
  const text = `Hi ${first},\n\n${streak}\n\nPlay today's puzzle: ${play}\n\n--\nYou asked for this email when you solved a puzzle. Stop these emails: ${stop}\n`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1d1d1b">
  <p style="font-size:16px">Hi ${esc(first)},</p>
  <p style="font-size:16px">${esc(streak)}</p>
  <p style="margin:28px 0"><a href="${play}" style="background:#b4441c;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600;font-size:16px">Play today's puzzle</a></p>
  <p style="font-size:12px;color:#6b6a66;margin-top:40px">You asked for this email when you solved a puzzle. <a href="${stop}" style="color:#6b6a66">Stop these emails</a>.</p>
</div>`;
  return {
    from: FROM,
    to: r.email,
    subject,
    text,
    html,
    headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

async function tick() {
  const { data: due, error } = await db.rpc("claim_daily_emails", { max_rows: 100 });
  if (error) return log("claim failed:", error.message), 0;
  if (!due?.length) return 0;
  let failed = 0;
  for (const r of due) {
    try {
      await mail.sendMail(dailyEmail(r));
    } catch (e) {
      failed++;
      log(`couldn't email ${r.user_id}: ${e.message}`);
    }
  }
  log(`sent ${due.length - failed} daily email(s)${failed ? `, ${failed} failed` : ""}`);
  return due.length;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (once) {
    while ((await tick()) === 100);
    process.exit(0);
  }
  log(`email worker running (every ${POLL_MS / 1000}s)`);
  for (;;) {
    await tick();
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
