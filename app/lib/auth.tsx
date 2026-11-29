import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { getCalendars } from "expo-localization";
import { supabase } from "./supabase";
import { needsSecondStep } from "./twoFactor";
import type { Profile } from "./types";

type AuthState = {
  session: Session | null;
  /** Signed in but still needs the authenticator-app code. */
  secondStep: boolean;
  profile: Profile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
};

/** Set when an account turns out to be suspended, so sign-in can say why. */
export let suspended = false;
export const clearSuspended = () => (suspended = false);

const AuthContext = createContext<AuthState>({ session: null, secondStep: false, profile: null, loading: true, refreshProfile: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [secondStep, setSecondStep] = useState(false);

  async function loadProfile(s: Session | null) {
    if (!s) return setProfile(null);
    const pending = await needsSecondStep();
    setSecondStep(pending);
    if (pending) return setProfile(null); // nothing loads until the app code is entered
    const { data, error } = await supabase.from("profiles").select("*").eq("id", s.user.id).single();
    if (error?.message.includes("account_suspended")) {
      suspended = true;
      await supabase.auth.signOut();
      return setProfile(null);
    }
    // Keep the server's copy of this device's time zone current. It decides the
    // player's region (leaderboard and prize), when their week ends, and when
    // their daily free puzzles reset.
    const tz = getCalendars()[0]?.timeZone;
    if (data && tz && data.time_zone !== tz) {
      const { data: updated } = await supabase.from("profiles").update({ time_zone: tz }).eq("id", s.user.id).select().single();
      setProfile(updated ?? data);
      return;
    }
    setProfile(data);
  }

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadProfile(data.session);
      setLoading(false);

    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      // Don't await inside this callback (the auth client can deadlock); load after.
      setTimeout(() => loadProfile(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <AuthContext.Provider value={{ session, secondStep, profile, loading, refreshProfile: () => loadProfile(session) }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
