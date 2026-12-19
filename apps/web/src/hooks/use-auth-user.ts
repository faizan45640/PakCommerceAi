"use client";

import * as React from "react";

import { createClient } from "@/lib/supabase/client";

export interface AuthUserSummary {
  name: string;
  email: string;
  avatar: string;
}

export function useAuthUser(): { user: AuthUserSummary | null; isLoading: boolean } {
  const [user, setUser] = React.useState<AuthUserSummary | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);

  React.useEffect(() => {
    let ignore = false;

    async function load() {
      try {
        const { data } = await createClient().auth.getUser();
        if (ignore) return;
        const authUser = data.user;
        if (!authUser) {
          setUser(null);
          return;
        }
        const metadata = authUser.user_metadata ?? {};
        const fullName =
          typeof metadata.full_name === "string" && metadata.full_name.trim()
            ? metadata.full_name.trim()
            : typeof metadata.name === "string" && metadata.name.trim()
              ? metadata.name.trim()
              : authUser.email?.split("@")[0] || "Account";
        const avatar = typeof metadata.avatar_url === "string" ? metadata.avatar_url : "";
        setUser({ name: fullName, email: authUser.email ?? "", avatar });
      } catch {
        if (!ignore) setUser(null);
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    void load();
    return () => {
      ignore = true;
    };
  }, []);

  return { user, isLoading };
}
