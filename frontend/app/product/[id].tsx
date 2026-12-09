import { useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useActiveListId } from "@/src/active-list";
import { api, invalidateListQueries, money, shortDate, unitPrice } from "@/src/api";
import { MarketLogo } from "@/src/components/market-logo";
import { ProductVisual } from "@/src/components/product-visual";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Button, Chips, Loading, PressableScale } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

type Detail = {
  id: string;
  name: string;
  brand: string;
  size: string;
  category: string;
  current: { supermarket_id: string; supermarket: string; region: string; price: number; regular_price: number | null; valid_until: string; updated_at: string; source: string; needs_review?: boolean }[];
  history: { date: string; min_price: number }[];
  alternatives: { id: string; name: string; brand: string; size: string; best_price: number; best_market: string }[];
};

export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const activeListId = useActiveListId();
  const { data, isLoading } = useApi<Detail>(`/products/${id}`);
  const markets = useApi<{ id: string; name: string }[]>("/supermarkets");
  const [target, setTarget] = useState("");
  const [marketId, setMarketId] = useState<string | null>(null);
  const [seenPrice, setSeenPrice] = useState("");
  const [reporting, setReporting] = useState(false);

  const reportPrice = async () => {
    const v = parseFloat(seenPrice.replace(",", "."));
    if (!marketId) return toast("Escolha o mercado onde você viu o preço", "error");
    if (!v || v <= 0) return toast("Informe um preço válido", "error");
    setReporting(true);
    try {
      await api(`/products/${id}/prices`, { method: "POST", body: { supermarket_id: marketId, price: v } });
      qc.invalidateQueries({ queryKey: [`/products/${id}`] });
      invalidateListQueries(qc);
      setSeenPrice("");
      toast(`Preço de ${money(v)} registrado — vale por 30 dias`);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setReporting(false);
    }
  };

  const addToList = async () => {
    try {
      await api(activeListId ? `/list/items?list_id=${activeListId}` : "/list/items", {
        method: "POST",
        body: { product_id: id, quantity: 1 },
      });
      invalidateListQueries(qc);
      toast("Adicionado à lista");
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const createAlert = async () => {
    const v = parseFloat(target.replace(",", "."));
    if (!v || v <= 0) return toast("Informe um preço válido", "error");
    try {
      await api("/alerts", { method: "POST", body: { product_id: id, target_price: v } });
      qc.invalidateQueries({ queryKey: ["/alerts"] });
      setTarget("");
      toast(`Alerta criado: avisaremos abaixo de ${money(v)}`);
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const maxH = Math.max(...(data?.history ?? []).map((h) => h.min_price), 1);
  const minH = Math.min(...(data?.history ?? []).map((h) => h.min_price), maxH);

  return (
    <View style={styles.root}>
      <ScreenHeader title={data?.name ?? "Produto"} subtitle={data ? [data.brand, data.size, data.category].filter(Boolean).join(" · ") : undefined} back />
      {isLoading || !data ? (
        <Loading />
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: "center", paddingVertical: 4 }}>
            <ProductVisual name={data.name} category={data.category} size={110} />
          </View>
          <Button testID="product-add-to-list-button" title="Adicionar à lista" icon="add" onPress={addToList} />

          <Text style={styles.section}>Preços agora</Text>
          {data.current.length === 0 && <Text style={styles.muted}>Nenhuma oferta vigente para este produto.</Text>}
          {data.current.map((o, i) => (
            <View key={o.supermarket_id} style={[styles.row, i === 0 && styles.rowBest]} testID={`product-offer-${i}`}>
              <MarketLogo name={o.supermarket} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                {i === 0 && <Badge text="MENOR PREÇO" tone="accent" />}
                {o.needs_review && <Badge text="PREÇO A CONFIRMAR" tone="warning" />}
                <Text style={styles.market}>{o.supermarket}</Text>
                <Text style={styles.meta}>
                  {o.region} · válido até {shortDate(o.valid_until)} · atualizado {shortDate(o.updated_at)}
                  {o.source === "usuario" ? " · preço informado por usuário" : ""}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                {o.regular_price ? <Text style={styles.old}>{money(o.regular_price)}</Text> : null}
                <Text style={[styles.price, i === 0 && { color: colors.brandSecondary }]}>{money(o.price)}</Text>
                {unitPrice(o.price, data.size) ? <Text style={styles.unit}>{unitPrice(o.price, data.size)}</Text> : null}
              </View>
            </View>
          ))}

          <Text style={styles.section}>Viu esse produto em um mercado? Informe o preço</Text>
          <Chips
            options={(markets.data ?? []).map((m) => ({ label: m.name, value: m.id as string | null }))}
            value={marketId}
            onChange={setMarketId}
            testIDPrefix="price-market-chip"
          />
          <View style={styles.alertRow}>
            <TextInput
              testID="report-price-input"
              value={seenPrice}
              onChangeText={setSeenPrice}
              placeholder="Preço que você viu (R$)"
              keyboardType="decimal-pad"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            <Button testID="report-price-button" title="Salvar" icon="pricetag" onPress={reportPrice} loading={reporting} />
          </View>
          <Text style={styles.muted}>O preço informado vale por 30 dias, entra nas comparações e aparece marcado como “informado por usuário”.</Text>

          {data.history.length > 1 && (
            <>
              <Text style={styles.section}>Histórico de preços (menor por semana)</Text>
              <View style={styles.chart} testID="price-history-chart">
                {data.history.map((h) => {
                  const pct = 0.3 + (0.7 * (h.min_price - minH)) / Math.max(maxH - minH, 0.01);
                  const low = h.min_price === minH;
                  return (
                    <View key={h.date} style={styles.barCol}>
                      <Text style={styles.barVal}>{h.min_price.toFixed(2).replace(".", ",")}</Text>
                      <View style={[styles.bar, { height: 110 * pct }, low && { backgroundColor: colors.accent }]} />
                      <Text style={styles.barLbl}>{shortDate(h.date)}</Text>
                    </View>
                  );
                })}
              </View>
            </>
          )}

          <Text style={styles.section}>Alerta de promoção</Text>
          <View style={styles.alertRow}>
            <TextInput
              testID="alert-target-input"
              value={target}
              onChangeText={setTarget}
              placeholder="Preço-alvo (R$)"
              keyboardType="decimal-pad"
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            <Button testID="alert-create-button" title="Criar" icon="notifications" onPress={createAlert} />
          </View>

          {data.alternatives.length > 0 && (
            <>
              <Text style={styles.section}>Outras marcas e tamanhos</Text>
              {data.alternatives.map((a, i) => (
                <PressableScale key={a.id} testID={`product-alternative-${i}`} onPress={() => router.push(`/product/${a.id}`)} style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.market}>{[a.brand, a.size].filter(Boolean).join(" · ") || a.name}</Text>
                    <Text style={styles.meta}>{a.best_market}</Text>
                  </View>
                  <Text style={styles.price}>{money(a.best_price)}</Text>
                </PressableScale>
              ))}
            </>
          )}
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  section: { fontSize: 18, fontWeight: "900", color: c.onSurface, marginTop: 8 },
  muted: { color: c.muted },
  row: {
    backgroundColor: c.surfaceSecondary,
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: c.border,
  },
  rowBest: { borderColor: c.brandSecondary, borderWidth: 2 },
  market: { fontWeight: "800", color: c.onSurface, fontSize: 15 },
  meta: { fontSize: 12, color: c.muted },
  old: { color: c.muted, fontSize: 12, textDecorationLine: "line-through" },
  price: { fontWeight: "900", fontSize: 18, color: c.onSurface },
  unit: { fontSize: 11, color: c.muted, fontWeight: "700" },
  chart: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    backgroundColor: c.surfaceSecondary,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: c.border,
    overflow: "hidden",
  },
  barCol: { flex: 1, alignItems: "center", gap: 4 },
  barVal: { fontSize: 10, color: c.muted, fontWeight: "700" },
  bar: { width: 22, borderRadius: 6, backgroundColor: c.brandSecondary },
  barLbl: { fontSize: 10, color: c.muted },
  alertRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: {
    flex: 1,
    height: 52,
    borderRadius: 14,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 14,
    fontSize: 16,
    color: c.onSurface,
  },
}));
