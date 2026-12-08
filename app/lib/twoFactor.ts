import { supabase } from "./supabase";

/** Signed in, but still needs the authenticator-app code? */
export async function needsSecondStep() {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return !!data && data.currentLevel === "aal1" && data.nextLevel === "aal2";
}

/** Check an authenticator-app code for the account's app. */
export async function verifyAppCode(code: string) {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  const factor = data.totp.find((f) => f.status === "verified");
  if (!factor) throw new Error("Two-factor isn't on for this account.");
  const { error: e2 } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
  if (e2) throw e2;
}

/** Use a one-time recovery code: turns two-factor off so they can get back in. */
export async function redeemRecoveryCode(code: string) {
  const { data, error } = await supabase.rpc("use_recovery_code", { code });
  if (error) throw error;
  if (!data) throw new Error("That recovery code didn't work. Check it and try again.");
  await supabase.auth.refreshSession(); // the token no longer asks for an app code
}

export type SecurityStatus = { two_factor: boolean; recovery_codes_left: number; is_admin: boolean; staff_role: string | null };
export async function securityStatus() {
  const { data, error } = await supabase.rpc("my_security_status");
  if (error) throw error;
  return data as SecurityStatus;
}
