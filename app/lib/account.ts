import { supabase } from "./supabase";

/** Email a 6-digit code to an existing account's address. */
export async function sendCode(email: string) {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) throw error;
}

/** Check the code. Afterwards the server allows account changes for 10 minutes. */
export async function confirmCode(email: string, code: string) {
  const { error } = await supabase.auth.verifyOtp({ email, token: code.trim(), type: "email" });
  if (error) throw error;
}

/** Ask the server for a one-time permission to change the password or email (needs a confirmed code). */
export async function allowChange(what: "password" | "email") {
  const { error } = await supabase.rpc("allow_account_change", { what });
  if (error) throw error;
}

export const MIN_PASSWORD = 8;
export const passwordProblem = (pw: string, again: string) =>
  pw.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters.` : pw !== again ? "The two passwords don't match." : "";
