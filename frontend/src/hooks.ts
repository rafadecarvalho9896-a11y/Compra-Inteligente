import { useQuery } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";

import { api } from "@/src/api";
import { queryClient } from "@/src/query-client";

const STALE_MS = 30_000;

// GET query that refetches when the screen regains focus, but only when the
// cached data is older than 30s (skips the first focus) — navegar entre abas
// fica instantâneo com o cache e os dados seguem frescos o bastante.
export function useApi<T = any>(path: string, enabled = true) {
  const q = useQuery<T>({ queryKey: [path], queryFn: () => api<T>(path), enabled });
  const first = useRef(true);
  const { refetch } = q;
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      if (!enabled) return;
      const updatedAt = queryClient.getQueryState([path])?.dataUpdatedAt ?? 0;
      if (Date.now() - updatedAt > STALE_MS) refetch();
    }, [refetch, enabled, path]),
  );
  return q;
}

export function useRegions() {
  const q = useApi<{ city: string; regions: string[] }>("/regions");
  return [
    { label: "Toda a cidade", value: null as string | null },
    ...(q.data?.regions ?? []).map((r) => ({ label: r, value: r as string | null })),
  ];
}
