import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, Share, Text, TextInput, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getActiveListId, setActiveListId } from "@/src/active-list";
import { api, invalidateListQueries, money, withList, type MarketPrice, type ShoppingListSummary } from "@/src/api";
import { MarketLogo } from "@/src/components/market-logo";
import { ProductVisual } from "@/src/components/product-visual";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Button, Chips, Empty, Ionicons, Loading } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { usesNativeTabs } from "@/src/navigation";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

export type Item = {
  id: string;
  list_id: string | null;
  product_id: string | null;
  name: string;
  brand: string;
  size: string;
  quantity: number;
  checked: boolean;
  best_price: number | null;
  best_market: string | null;
  best_product?: string | null;
  generic?: boolean;
  category?: string;
  prices: MarketPrice[];
};

export default function ListScreen() {
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();

  const listsQ = useApi<ShoppingListSummary[]>("/lists");
  const lists = listsQ.data ?? [];
  const [activeId, setActiveId] = useState<string | null>(null);
  const [storedLoaded, setStoredLoaded] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<"create" | "rename" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  useEffect(() => {
    getActiveListId().then((v) => {
      setActiveId(v);
      setStoredLoaded(true);
    });
  }, []);

  const activeList = lists.find((l) => l.id === activeId) ?? lists[0] ?? null;

  // Se a lista salva não existe mais (foi excluída), volta para a primeira da conta.
  useEffect(() => {
    if (storedLoaded && activeList && activeList.id !== activeId) {
      setActiveId(activeList.id);
      setActiveListId(activeList.id);
    }
  }, [storedLoaded, activeList, activeId]);

  const listPath = withList("/list", activeList?.id);
  const { data, isLoading, refetch, isRefetching } = useApi<Item[]>(listPath, !!activeList);

  // Mutações otimistas: a tela muda NA HORA (cache) e o servidor confirma por
  // trás; se falhar, volta ao estado anterior. Marcar item e mexer na
  // quantidade não esperam mais a ida e volta ao servidor.
  const mutate = async (fn: () => Promise<unknown>, optimistic?: (items: Item[]) => Item[]) => {
    let prev: Item[] | undefined;
    if (optimistic) {
      prev = qc.getQueryData<Item[]>([listPath]);
      if (prev) qc.setQueryData<Item[]>([listPath], optimistic(prev));
    }
    try {
      await fn();
      invalidateListQueries(qc);
    } catch (e: any) {
      if (prev) qc.setQueryData([listPath], prev);
      toast(e.message, "error");
    }
  };

  const switchList = (id: string | null) => {
    setActiveId(id);
    setActiveListId(id);
    setExpandedId(null);
    setEditing(null);
  };

  const saveListName = async () => {
    const name = nameDraft.trim();
    if (!name) return toast("Informe o nome da lista", "error");
    try {
      if (editing === "create") {
        const created = await api<ShoppingListSummary>("/lists", { method: "POST", body: { name } });
        toast(`Lista “${name}” criada`);
        await listsQ.refetch();
        switchList(created.id);
      } else if (editing === "rename" && activeList) {
        await api(`/lists/${activeList.id}`, { method: "PATCH", body: { name } });
        toast("Lista renomeada");
        invalidateListQueries(qc);
      }
      setEditing(null);
      setNameDraft("");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const removeList = async () => {
    if (!activeList) return;
    setConfirmDelete(false);
    try {
      await api(`/lists/${activeList.id}`, { method: "DELETE" });
      toast(`Lista “${activeList.name}” excluída`);
      setActiveId(null);
      setActiveListId(null);
      invalidateListQueries(qc);
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const estimate = (data ?? []).reduce((s, i) => s + (i.best_price ?? 0) * i.quantity, 0);

  const shareList = async () => {
    const items = data ?? [];
    if (!activeList || items.length === 0) return;
    const lines = items.map((i) => {
      const nome = [i.name, i.brand, i.size].filter(Boolean).join(" ");
      const best = i.best_price != null ? ` — ${money(i.best_price)}${i.best_market ? ` no ${i.best_market}` : ""}` : "";
      return `• ${i.quantity}x ${nome}${best}`;
    });
    const message =
      `🛒 *${activeList.name}* — Compra Inteligente\n\n${lines.join("\n")}\n\n` +
      `💰 Melhor cenário: ${money(estimate)} comprando cada item no mercado mais barato.`;
    try {
      if (Platform.OS === "web") {
        const nav = navigator as any;
        if (nav.share) {
          await nav.share({ title: activeList.name, text: message });
        } else if (nav.clipboard?.writeText) {
          await nav.clipboard.writeText(message);
          toast("Lista copiada — é só colar onde quiser");
        } else {
          toast("Compartilhamento não disponível neste navegador", "error");
        }
        return;
      }
      await Share.share({ message, title: activeList.name });
    } catch {
      // usuário cancelou o compartilhamento
    }
  };
  const pct = activeList && activeList.items_count > 0 ? (activeList.checked_count / activeList.items_count) * 100 : 0;

  // Modo compras por corredores: pendentes agrupados por categoria (na ordem
  // em que se anda no mercado) e os já pegos no fim, na seção própria.
  const AISLE_ORDER = ["Hortifruti", "Padaria", "Carnes", "Laticínios", "Congelados", "Mercearia", "Bebidas", "Higiene", "Limpeza", "Bebê", "Pet", "Outros"];
  type Row = { header: string } | Item;
  const rows: Row[] = (() => {
    if (!data) return [];
    const pending = data.filter((i) => !i.checked);
    const done = data.filter((i) => i.checked);
    const byCat = new Map<string, Item[]>();
    pending.forEach((i) => {
      const c = i.category ?? "Outros";
      byCat.set(c, [...(byCat.get(c) ?? []), i]);
    });
    const cats = [...AISLE_ORDER.filter((c) => byCat.has(c)), ...[...byCat.keys()].filter((c) => !AISLE_ORDER.includes(c))];
    const out: Row[] = [];
    cats.forEach((c) => {
      out.push({ header: c });
      out.push(...(byCat.get(c) ?? []));
    });
    if (done.length) {
      out.push({ header: `Já pegos (${done.length})` });
      out.push(...done);
    }
    return out;
  })();

  return (
    <View style={styles.root}>
      <ScreenHeader
        title={activeList?.name ?? "Minha lista"}
        subtitle={`${data?.length ?? 0} itens · melhor cenário ${money(estimate)}`}
        right={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable testID="list-share-button" onPress={shareList} style={styles.shareBtn}>
              <Ionicons name="share-social-outline" size={22} color={colors.brandPrimary} />
            </Pressable>
            <Pressable testID="list-add-button" onPress={() => router.push("/add-item")} style={styles.addBtn}>
              <Ionicons name="add" size={26} color={colors.onBrandPrimary} />
            </Pressable>
          </View>
        }
      />
      {lists.length > 0 && (
        <Chips
          options={lists.map((l) => ({ label: l.name, value: l.id as string | null }))}
          value={activeList?.id ?? null}
          onChange={switchList}
          testIDPrefix="list-selector-chip"
        />
      )}
      <View style={styles.listActions}>
        <Pressable
          testID="list-create-button"
          onPress={() => {
            setEditing("create");
            setNameDraft("");
          }}
        >
          <Text style={styles.actionText}>+ Nova lista</Text>
        </Pressable>
        {activeList && (
          <Pressable
            testID="list-rename-button"
            onPress={() => {
              setEditing("rename");
              setNameDraft(activeList.name);
            }}
          >
            <Text style={styles.actionText}>Renomear</Text>
          </Pressable>
        )}
        {activeList && !confirmDelete && (
          <Pressable testID="list-delete-button" onPress={() => setConfirmDelete(true)}>
            <Text style={[styles.actionText, { color: colors.warning }]}>Excluir</Text>
          </Pressable>
        )}
        {activeList && confirmDelete && (
          <>
            <Text style={[styles.actionText, { color: colors.warning }]}>Excluir “{activeList.name}”?</Text>
            <Pressable testID="list-delete-confirm-button" onPress={removeList}>
              <Text style={[styles.actionText, { color: colors.error, fontWeight: "900" }]}>Sim, excluir</Text>
            </Pressable>
            <Pressable testID="list-delete-cancel-button" onPress={() => setConfirmDelete(false)}>
              <Text style={styles.actionText}>Cancelar</Text>
            </Pressable>
          </>
        )}
      </View>
      {editing && (
        <View style={styles.editRow}>
          <TextInput
            testID="list-name-input"
            value={nameDraft}
            onChangeText={setNameDraft}
            placeholder={editing === "create" ? "Nome da nova lista" : "Novo nome da lista"}
            placeholderTextColor={colors.muted}
            style={styles.editInput}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={saveListName}
          />
          <Pressable testID="list-name-save-button" onPress={saveListName} style={styles.editSave}>
            <Text style={styles.editSaveText}>Salvar</Text>
          </Pressable>
          <Pressable
            testID="list-name-cancel-button"
            onPress={() => {
              setEditing(null);
              setNameDraft("");
            }}
            style={styles.editCancel}
          >
            <Text style={styles.actionText}>Cancelar</Text>
          </Pressable>
        </View>
      )}
      {activeList && activeList.items_count > 0 && (
        <View style={styles.progressWrap} testID="list-progress">
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${pct}%` }]} />
          </View>
          <Text style={styles.progressText}>
            {activeList.checked_count} de {activeList.items_count} comprados
          </Text>
        </View>
      )}
      {isLoading || listsQ.isLoading ? (
        <Loading />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => ("header" in r ? `h-${r.header}` : r.id)}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomChrome + 24, gap: 8, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); listsQ.refetch(); }} tintColor={colors.brandSecondary} />}
          ListEmptyComponent={
            <Empty icon="cart-outline" title="Sua lista está vazia" text="Adicione itens padrão (sem marca) ou produtos com marca para comparar preços entre os mercados.">
              <Button testID="empty-add-item-button" title="Adicionar produto" icon="add" onPress={() => router.push("/add-item")} />
            </Empty>
          }
          renderItem={({ item, index }) => {
            if ("header" in item) {
              return <Text style={styles.doneHeader}>{item.header}</Text>;
            }
            const expanded = expandedId === item.id;
            return (
              <Animated.View entering={FadeInDown.delay(index * 40)} style={[styles.row, item.checked && { opacity: 0.55 }]}>
                <View style={styles.rowMain}>
                  <Pressable
                    testID={`list-item-check-${index}`}
                    hitSlop={12}
                    onPress={() =>
                      mutate(
                        () => api(`/list/items/${item.id}`, { method: "PATCH", body: { checked: !item.checked } }),
                        (items) => items.map((i) => (i.id === item.id ? { ...i, checked: !i.checked } : i)),
                      )
                    }
                    style={[styles.check, item.checked && styles.checkOn]}
                  >
                    {item.checked && <Ionicons name="checkmark" size={22} color={colors.onBrandPrimary} />}
                  </Pressable>
                  <ProductVisual name={item.name} category={item.category ?? ""} size={46} />
                  <View style={{ flex: 1 }}>
                    <Pressable
                      disabled={!item.product_id}
                      onPress={() => router.push(`/product/${item.product_id}`)}
                      testID={`list-item-open-${index}`}
                    >
                      <Text style={[styles.name, item.checked && styles.strike]} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.meta} numberOfLines={1}>
                        {item.generic
                          ? [item.size, "qualquer marca"].filter(Boolean).join(" · ")
                          : [item.brand, item.size].filter(Boolean).join(" · ") || "Sem marca definida"}
                      </Text>
                      {item.generic && (
                        <View style={{ marginTop: 3, alignSelf: "flex-start" }}>
                          <Badge text="SEM MARCA" tone="muted" />
                        </View>
                      )}
                    </Pressable>
                    {item.best_price != null ? (
                      item.prices && item.prices.length > 1 ? (
                        <Pressable testID={`list-item-prices-${index}`} onPress={() => setExpandedId(expanded ? null : item.id)} hitSlop={4}>
                          <Text style={styles.best} numberOfLines={2}>
                            {money(item.best_price)} no {item.best_market} · ver preços em {item.prices.length} mercados
                          </Text>
                        </Pressable>
                      ) : (
                        <Text style={styles.best} numberOfLines={2}>
                          {money(item.best_price)} no {item.best_market}
                        </Text>
                      )
                    ) : (
                      <Text style={styles.noPrice}>Sem oferta vigente encontrada</Text>
                    )}
                    {item.generic && item.best_product && (
                      <Text style={styles.bestProduct} numberOfLines={1}>
                        marca mais barata: {item.best_product}
                        {item.prices?.[0]?.equivalent ? " · tamanho equivalente" : ""}
                      </Text>
                    )}
                  </View>
                  <View style={styles.qty}>
                    <Pressable
                      testID={`list-item-dec-${index}`}
                      style={styles.qBtn}
                      onPress={() =>
                        item.quantity > 1
                          ? mutate(
                              () => api(`/list/items/${item.id}`, { method: "PATCH", body: { quantity: item.quantity - 1 } }),
                              (items) => items.map((i) => (i.id === item.id ? { ...i, quantity: i.quantity - 1 } : i)),
                            )
                          : mutate(
                              () => api(`/list/items/${item.id}`, { method: "DELETE" }),
                              (items) => items.filter((i) => i.id !== item.id),
                            )
                      }
                    >
                      <Ionicons name={item.quantity > 1 ? "remove" : "trash-outline"} size={18} color={colors.brandPrimary} />
                    </Pressable>
                    <Text testID={`list-item-qty-${index}`} style={styles.qText}>
                      {item.quantity}
                    </Text>
                    <Pressable
                      testID={`list-item-inc-${index}`}
                      style={styles.qBtn}
                      onPress={() =>
                        mutate(
                          () => api(`/list/items/${item.id}`, { method: "PATCH", body: { quantity: item.quantity + 1 } }),
                          (items) => items.map((i) => (i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i)),
                        )
                      }
                    >
                      <Ionicons name="add" size={18} color={colors.brandPrimary} />
                    </Pressable>
                  </View>
                </View>
                {expanded && item.prices && item.prices.length > 0 && (
                  <View style={styles.prices} testID={`list-item-prices-detail-${index}`}>
                    {item.prices.map((p, pi) => (
                      <View key={p.supermarket_id} style={styles.priceLine}>
                        <MarketLogo name={p.supermarket} size={24} />
                        <Text style={[styles.priceMarket, pi === 0 && styles.priceBest]} numberOfLines={2}>
                          {p.supermarket}
                          {pi === 0 ? " · menor preço" : ""}
                          {p.product ? `\n${p.product}${p.equivalent ? " · tamanho equivalente" : ""}` : ""}
                        </Text>
                        <Text style={[styles.priceVal, pi === 0 && styles.priceBest]}>{money(p.price)}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </Animated.View>
            );
          }}
          ListFooterComponent={
            data && data.length > 0 ? (
              <View style={{ marginTop: 8 }}>
                <Button testID="list-compare-button" title="Comparar cesta nos mercados" icon="stats-chart" onPress={() => router.push("/(tabs)/compare")} />
              </View>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  addBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: c.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  shareBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: "center",
    justifyContent: "center",
  },
  listActions: { flexDirection: "row", gap: 16, paddingHorizontal: 16, paddingBottom: 8, alignItems: "center" },
  actionText: { fontSize: 13, fontWeight: "700", color: c.brandPrimary },
  editRow: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 10, alignItems: "center" },
  editInput: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 12,
    color: c.onSurface,
    fontSize: 15,
  },
  editSave: { height: 44, paddingHorizontal: 16, borderRadius: 12, backgroundColor: c.brandPrimary, justifyContent: "center" },
  editSaveText: { color: c.onBrandPrimary, fontWeight: "800" },
  editCancel: { height: 44, paddingHorizontal: 8, justifyContent: "center" },
  progressWrap: { paddingHorizontal: 16, paddingBottom: 10, gap: 6 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: c.surfaceTertiary, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 4, backgroundColor: c.brandSecondary },
  progressText: { fontSize: 12, fontWeight: "700", color: c.muted },
  row: {
    backgroundColor: c.surfaceSecondary,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 12 },
  check: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  checkOn: { backgroundColor: c.brandSecondary, borderColor: c.brandSecondary },
  doneHeader: { fontSize: 13, fontWeight: "800", color: c.muted, marginTop: 10, marginBottom: 2, textTransform: "uppercase", letterSpacing: 0.5 },
  name: { fontSize: 15, fontWeight: "800", color: c.onSurface },
  strike: { textDecorationLine: "line-through" },
  meta: { fontSize: 12, color: c.muted, marginTop: 1 },
  best: { fontSize: 12, color: c.brandSecondary, fontWeight: "700", marginTop: 3 },
  bestProduct: { fontSize: 11, color: c.muted, fontWeight: "600" },
  noPrice: { fontSize: 12, color: c.warning, marginTop: 3 },
  qty: { flexDirection: "row", alignItems: "center", backgroundColor: c.brandTertiary, borderRadius: 12 },
  qBtn: { width: 36, height: 40, alignItems: "center", justifyContent: "center" },
  qText: { minWidth: 20, textAlign: "center", fontWeight: "900", color: c.onBrandTertiary },
  prices: { marginTop: 10, borderTopWidth: 1, borderTopColor: c.divider, paddingTop: 8, gap: 4 },
  priceLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  priceMarket: { flex: 1, fontSize: 13, color: c.onSurfaceSecondary },
  priceVal: { fontSize: 13, fontWeight: "700", color: c.onSurface },
  priceBest: { color: c.brandSecondary, fontWeight: "800" },
}));
