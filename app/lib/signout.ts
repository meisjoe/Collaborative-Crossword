import { useCallback } from "react";
import { supabase } from "./supabase";
import { useOffline } from "./offline";
import { confirm } from "./confirm";
import { forgetThisPhone } from "./push";

/** Sign out of this device only: back up first, and warn if letters still haven't synced. */
export function useSignOutHere() {
  const off = useOffline();
  return useCallback(async () => {
    await off.refresh();
    if (off.unsynced() > 0) {
      const ok = await confirm(
        "Some progress hasn't synced",
        "This device has letters that haven't reached the server yet (are you offline?). They'll stay saved here and sync the next time you sign in on this device.",
        "Sign out anyway",
      );
      if (!ok) return;
    }
    await forgetThisPhone().catch(() => {}); // no more notifications here
    // "local" signs out this device even with no connection.
    await supabase.auth.signOut({ scope: "local" });
  }, [off]);
}
