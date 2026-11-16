import { useQuery } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";

import { api } from "@/src/api";

// GET query that refetches whenever the screen regains focus (skips the first focus).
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
      if (enabled) refetch();
    }, [refetch, enabled]),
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
