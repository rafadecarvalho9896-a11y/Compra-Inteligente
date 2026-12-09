import { useQueryClient } from "@tanstack/react-query";
import { router, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useActiveListId } from "@/src/active-list";
import { api, invalidateListQueries, money } from "@/src/api";
import { ProductVisual } from "@/src/components/product-visual";
import { ScreenHeader } from "@/src/components/screen-header";
import { Button, Chips, Ionicons, Loading } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

type P = { id: string; name: string; brand: string; size: string; category?: string; best_price: number | null; best_market: string | null; offers_count: number };
type Ext = { name: string; brand: string; size: string };

export default function AddItem() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const activeListId = useActiveListId();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  // Debounce de 300ms: sem isso, cada letra digitada disparava uma busca no
  // servidor E outra na base mundial — montar a lista parecia travado.
  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const [cat, setCat] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [brand, setBrand] = useState("");
  const [size, setSize] = useState("");
  const cats = useApi<string[]>("/categories");
  const gens = useApi<{ name: string; size: string; category: string }[]>("/generics");
  const norm = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const genMatches = (gens.data ?? []).filter(
    (g) => (!cat || g.category === cat) && (!dq || norm(g.name).includes(norm(dq))),
  );
  const params = new URLSearchParams();
  if (dq) params.set("q", dq);
  if (cat) params.set("category", cat);
  const { data, isLoading } = useApi<P[]>(`/products?${params.toString()}`);
  const ext = useApi<Ext[]>(`/products/external?q=${encodeURIComponent(dq)}`, dq.length >= 3 && !cat);

  const importExt = async (e: Ext) => {
    try {
      const p = await api<P>("/products", { method: "POST", body: { name: e.name, brand: e.brand, size: e.size } });
      await add({ product_id: p.id, quantity: 1 }, p.name);
    } catch (err: any) {
      toast(err.message, "error");
    }
  };

  const add = async (body: object, label: string) => {
    try {
      await api(activeListId ? `/list/items?list_id=${activeListId}` : "/list/items", { method: "POST", body });
      invalidateListQueries(qc);
      toast(`${label} adicionado à lista`);
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader
        title="Adicionar produto"
        back
        right={
          <Pressable testID="add-item-done-button" onPress={() => router.back()} style={styles.done} hitSlop={6}>
            <Text style={styles.doneText}>Concluir</Text>
          </Pressable>
        }
      />
      <Pressable testID="add-item-barcode-button" onPress={() => router.push("/barcode" as Href)} style={styles.barcodeBtn}>
        <Ionicons name="barcode-outline" size={22} color={colors.onBrandPrimary} />
        <Text style={styles.barcodeText}>Escanear código de barras</Text>
      </Pressable>
      <View style={styles.search}>
        <Ionicons name="search" size={20} color={colors.muted} />
        <TextInput
          testID="add-item-search-input"
          value={q}
          onChangeText={setQ}
          placeholder="Buscar: arroz, leite, café..."
          placeholderTextColor={colors.muted}
          style={styles.searchInput}
          returnKeyType="search"
        />
      </View>
      <Chips
        options={[{ label: "Todas", value: null }, ...(cats.data ?? []).map((c) => ({ label: c, value: c as string | null }))]}
        value={cat}
        onChange={setCat}
        testIDPrefix="add-item-category-chip"
      />
      {isLoading ? (
        <Loading />
      ) : (
        <FlatList
          data={data}
          keyExtractor={(p) => p.id}
          ListHeaderComponent={
            genMatches.length > 0 ? (
              <View style={{ gap: 8, marginBottom: 4 }}>
                <Text style={styles.secTitle}>Itens padrão — sem marca, o app escolhe a mais barata em cada mercado</Text>
                {genMatches.map((g, i) => (
                  <View key={`${g.name}-${g.size}`} style={styles.row}>
                    <ProductVisual name={g.name} category={g.category} size={46} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.name}>{g.name}</Text>
                      <Text style={styles.meta}>{g.size} · qualquer marca</Text>
                      <Text style={styles.best}>a lista fecha em mais mercados assim</Text>
                    </View>
                    <Pressable testID={`add-generic-button-${i}`} onPress={() => add({ generic: true, name: g.name, size: g.size, quantity: 1 }, g.name)} style={styles.plus}>
                      <Ionicons name="add" size={24} color={colors.onBrandPrimary} />
                    </Pressable>
                  </View>
                ))}
                <Text style={styles.secTitle}>Produtos por marca</Text>
              </View>
            ) : undefined
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 140 + insets.bottom, gap: 8 }}
          ListEmptyComponent={<Text style={styles.none}>Nenhum produto no catálogo com esse nome.</Text>}
          ListFooterComponent={
            q.trim().length >= 3 && !cat ? (
              <View style={{ gap: 8, marginTop: 4 }}>
                <Text style={styles.extTitle}>Achou na base mundial de produtos? Importe:</Text>
                {ext.isLoading ? (
                  <Text style={styles.none}>Buscando na base mundial…</Text>
                ) : (ext.data ?? []).length === 0 ? (
                  <Text style={styles.none}>Nada por lá também — cadastre manualmente abaixo.</Text>
                ) : (
                  (ext.data ?? []).map((e, i) => (
                    <View key={`${e.name}-${e.brand}-${e.size}-${i}`} style={styles.row}>
                      <ProductVisual name={e.name} size={46} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.name}>{e.name}</Text>
                        <Text style={styles.meta}>{[e.brand, e.size].filter(Boolean).join(" · ") || "base mundial (Open Food Facts)"}</Text>
                        <Text style={styles.best}>sem preço ainda — depois informe o preço na tela do produto</Text>
                      </View>
                      <Pressable testID={`add-external-button-${i}`} onPress={() => importExt(e)} style={styles.plus}>
                        <Ionicons name="add" size={24} color={colors.onBrandPrimary} />
                      </Pressable>
                    </View>
                  ))
                )}
              </View>
            ) : undefined
          }
          renderItem={({ item, index }) => (
            <View style={styles.row}>
              <ProductVisual name={item.name} category={item.category ?? ""} size={46} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.meta}>{[item.brand, item.size].filter(Boolean).join(" · ")}</Text>
                <Text style={styles.best}>
                  {item.best_price != null ? `a partir de ${money(item.best_price)} · ${item.offers_count} mercados` : "sem oferta vigente"}
                </Text>
              </View>
              <Pressable testID={`add-product-button-${index}`} onPress={() => add({ product_id: item.id, quantity: 1 }, item.name)} style={styles.plus}>
                <Ionicons name="add" size={24} color={colors.onBrandPrimary} />
              </Pressable>
            </View>
          )}
        />
      )}
      <KeyboardStickyView offset={{ opened: insets.bottom }} style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        {manual ? (
          <View style={{ gap: 8 }}>
            <Text style={styles.footTitle}>Item manual: “{q || "digite o nome na busca"}”</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput testID="manual-brand-input" value={brand} onChangeText={setBrand} placeholder="Marca" placeholderTextColor={colors.muted} style={[styles.input, { flex: 1 }]} />
              <TextInput testID="manual-size-input" value={size} onChangeText={setSize} placeholder="Tamanho (ex: 1kg)" placeholderTextColor={colors.muted} style={[styles.input, { flex: 1 }]} />
            </View>
            <Button
              testID="manual-add-submit-button"
              title="Cadastrar e adicionar à lista"
              disabled={!q.trim()}
              onPress={async () => {
                try {
                  const p = await api<P>("/products", { method: "POST", body: { name: q.trim(), brand, size } });
                  await add({ product_id: p.id, quantity: 1 }, q.trim());
                } catch {
                  add({ name: q.trim(), brand, size, quantity: 1 }, q.trim());
                }
                setBrand("");
                setSize("");
                setManual(false);
              }}
            />
          </View>
        ) : (
          <Button testID="manual-add-toggle-button" title="Não encontrou? Adicionar manualmente" variant="secondary" icon="create-outline" onPress={() => setManual(true)} />
        )}
      </KeyboardStickyView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  done: { height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: c.brandPrimary, justifyContent: "center" },
  doneText: { color: c.onBrandPrimary, fontWeight: "800" },
  barcodeBtn: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: c.brandPrimary,
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  barcodeText: { color: c.onBrandPrimary, fontWeight: "800", fontSize: 15 },
  search: {
    marginHorizontal: 16,
    height: 52,
    borderRadius: 16,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 16, color: c.onSurface, height: "100%" },
  none: { textAlign: "center", color: c.muted, padding: 24 },
  extTitle: { fontSize: 13, fontWeight: "800", color: c.muted, marginTop: 8 },
  secTitle: { fontSize: 13, fontWeight: "900", color: c.onSurface, marginTop: 2 },
  row: {
    backgroundColor: c.surfaceSecondary,
    borderRadius: 16,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  name: { fontSize: 15, fontWeight: "800", color: c.onSurface },
  meta: { fontSize: 12, color: c.muted },
  best: { fontSize: 12, color: c.brandSecondary, fontWeight: "700", marginTop: 2 },
  plus: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brandSecondary, alignItems: "center", justifyContent: "center" },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.surfaceSecondary,
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  footTitle: { fontWeight: "700", color: c.onSurface },
  input: { height: 48, borderRadius: 12, backgroundColor: c.surfaceTertiary, paddingHorizontal: 12, color: c.onSurface, fontSize: 15 },
}));
