import { storage } from "@/src/utils/storage";

export const BASE = `${process.env.EXPO_PUBLIC_BACKEND_URL}/api`;
export const TOKEN_KEY = "auth_token";

let memToken: string | null = null;

export async function getToken(): Promise<string | null> {
  if (memToken) return memToken;
  memToken = ((await storage.secureGet(TOKEN_KEY, "")) as string) || null;
  return memToken;
}

export async function setToken(t: string | null) {
  memToken = t;
  if (t) await storage.secureSet(TOKEN_KEY, t);
  else await storage.secureRemove(TOKEN_KEY);
}

export async function authHeaders(): Promise<Record<string, string>> {
  const t = await getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = (data as any)?.detail;
    throw new Error(typeof d === "string" ? d : "Algo deu errado. Tente novamente.");
  }
  return data as T;
}

export const money = (v?: number | null) =>
  v == null ? "—" : `R$ ${v.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;

// Preço por kg ou por litro, para comparar tamanhos diferentes com justiça
// (ex.: R$ 18,90 num pacote de 400g -> "R$ 47,25/kg"). Null quando o tamanho
// não é peso/volume (unidades, pacotes sem medida etc.).
export const unitPrice = (price?: number | null, size?: string | null): string | null => {
  if (price == null || !size) return null;
  const m = /([\d.,]+)\s*(kg|g|l|ml)\b/i.exec(size);
  if (!m) return null;
  const qty = parseFloat(m[1].replace(/\.(?=\d{3})/g, "").replace(",", "."));
  if (!qty || qty <= 0) return null;
  const unit = m[2].toLowerCase();
  const base = unit === "kg" || unit === "l" ? qty : qty / 1000;
  if (base <= 0) return null;
  const label = unit === "kg" || unit === "g" ? "kg" : "L";
  return `${money(price / base)}/${label}`;
};

export const shortDate = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// ---- Listas de compras (múltiplas listas nomeadas) ----
export type MarketPrice = { supermarket_id: string; supermarket: string; price: number; product?: string | null; equivalent?: boolean };

export type ShoppingListSummary = {
  id: string;
  name: string;
  items_count: number;
  checked_count: number;
  estimated_total: number;
  created_at: string;
};

// Acrescenta ?list_id= (ou &list_id=) ao path quando há uma lista escolhida.
export const withList = (path: string, listId?: string | null) =>
  listId ? `${path}${path.includes("?") ? "&" : "?"}list_id=${listId}` : path;

// Invalida tudo que depende dos itens das listas (lista, listas, comparador, dashboard).
export const invalidateListQueries = (qc: {
  invalidateQueries: (opts: { predicate: (q: { queryKey: readonly unknown[] }) => boolean }) => unknown;
}) =>
  qc.invalidateQueries({
    predicate: (q) => {
      const k = q.queryKey[0];
      return typeof k === "string" && (k.startsWith("/list") || k.startsWith("/compare") || k === "/dashboard");
    },
  });
