import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { storage } from "@/src/utils/storage";

export const ACTIVE_LIST_KEY = "active_list_id";

export async function getActiveListId(): Promise<string | null> {
  const v = (await storage.getItem(ACTIVE_LIST_KEY, "")) as string;
  return v || null;
}

export async function setActiveListId(id: string | null): Promise<void> {
  if (id) await storage.setItem(ACTIVE_LIST_KEY, id);
  else await storage.removeItem(ACTIVE_LIST_KEY);
}

// Lê a lista ativa salva sempre que a tela ganha foco, para todas as telas
// (Lista, Adicionar, Produto, Comparar) trabalharem na mesma lista.
export function useActiveListId() {
  const [listId, setListId] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let on = true;
      getActiveListId().then((v) => {
        if (on) setListId(v);
      });
      return () => {
        on = false;
      };
    }, []),
  );
  return listId;
}
