// Reads codes from the local stack's test mailbox (Mailpit), for tests only.
const MAIL = "http://127.0.0.1:54324";

/** Wait for the newest email to `to`, return its 6-digit code and subject, and clear that mailbox. */
export async function latestCode(to, { timeout = 10000 } = {}) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const r = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
    if (r.messages?.length) {
      const m = await (await fetch(`${MAIL}/api/v1/message/${r.messages[0].ID}`)).json();
      await clearMail(to);
      return { code: m.Text.match(/\b\d{6}\b/)?.[0], subject: m.Subject };
    }
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error(`no email to ${to} within ${timeout}ms`);
}

export async function clearMail(to) {
  const r = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
  if (r.messages?.length) {
    await fetch(`${MAIL}/api/v1/messages`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ IDs: r.messages.map((x) => x.ID) }) });
  }
}

export async function subjectsTo(to) {
  const r = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
  return (r.messages ?? []).map((m) => m.Subject);
}
