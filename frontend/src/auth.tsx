import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { api, getToken, setToken } from "@/src/api";
import { queryClient } from "@/src/query-client";

export type User = { id: string; name: string; email: string; region: string; phone: string; city: string; avatar: string };

type AuthCtx = {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        if (await getToken()) setUser(await api<User>("/auth/me"));
      } catch {
        await setToken(null);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await api<{ access_token: string; user: User }>("/auth/login", { method: "POST", body: { email, password } });
    await setToken(r.access_token);
    setUser(r.user);
  }, []);

  const signUp = useCallback(async (name: string, email: string, password: string) => {
    const r = await api<{ access_token: string; user: User }>("/auth/register", {
      method: "POST",
      body: { name, email, password },
    });
    await setToken(r.access_token);
    setUser(r.user);
  }, []);

  const signOut = useCallback(async () => {
    await setToken(null);
    queryClient.clear();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      setUser(await api<User>("/auth/me"));
    } catch {
      // mantém o usuário atual se a atualização falhar
    }
  }, []);

  return <Ctx.Provider value={{ user, loading, signIn, signUp, signOut, refreshUser }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
