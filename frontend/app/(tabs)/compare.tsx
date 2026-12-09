import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useActiveListId } from "@/src/active-list";
import { api, money } from "@/src/api";
import { MarketLogo } from "@/src/components/market-logo";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Button, Chips, Empty, Ionicons, Loading } from "@/src/components/ui";
import { useApi, useRegions } from "@/src/hooks";
import { usesNativeTabs } from "@/src/navigation";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

type Result = {
  supermarket_id: string;
  supermarket: string;
  region: string;
  color: string;
  total: number;
  savings_if_chosen: number;
  found: number;
  missing: string[];
  lines: { name: string; quantity: number; unit_price: number; subtotal: number; product?: string; equivalent?: boolean }[];
};
type Comp = {
  items_count: number;
  comparable_count: number;
  unmatched: string[];
  results: Result[];
  best_market: string | null;
  best_total: number;
  worst_total: number;
  savings: number;
  best_mix: { total: number; lines: { name: string; quantity: number; supermarket: string; unit_price: number; product?: string }[] };
};

export default function CompareScreen() {
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const regions = useRegions();
  const activeListId = useActiveListId();
  const [region, setRegion] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const params = new URLSearchParams();
  if (region) params.set("region", region);
  if (activeListId) params.set("list_id", activeListId);
  const qs = params.toString() ? `?${params.toString()}` : "";
  const { data, isLoading, refetch, isRefetching } = useApi<Comp>(`/compare${qs}`);

  const selectedResult = data?.results.find((r) => r.supermarket_id === selected) ?? null;
  const discount = selectedResult ? Math.max(0, selectedResult.savings_if_chosen ?? 0) : 0;

  const confirm = async () => {
    if (!selectedResult) {
      toast("Toque em um mercado da lista para escolher onde você comprou", "error");
      return;
    }
    setSaving(true);
    try {
      const comp = await api<{ savings: number; chosen_market: string | null }>(`/compare/save${qs}`, {
        method: "POST",
        body: { supermarket_id: selectedResult.supermarket_id },
      });
      qc.invalidateQueries({ queryKey: ["/dashboard"] });
      qc.invalidateQueries({ queryKey: ["/comparisons"] });
      toast(
        comp.savings > 0
          ? `Compra confirmada! ${money(comp.savings)} somados ao seu saldo de economia 🎉`
          : "Compra confirmada e registrada no histórico",
      );
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const n = data?.comparable_count ?? 0;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Comparar cesta" subtitle="Onde sua compra sai mais barata" />
      <Chips options={regions} value={region} onChange={setRegion} testIDPrefix="compare-region-chip" />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: bottomChrome + 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} tintColor={colors.brandSecondary} />}
      >
        {isLoading ? (
          <Loading />
        ) : !data || data.items_count === 0 ? (
          <Empty icon="basket-outline" title="Monte sua cesta primeiro" text="Adicione produtos à sua lista para comparar o total em cada supermercado.">
            <Button testID="compare-go-list-button" title="Ir para minha lista" icon="list" onPress={() => router.push("/(tabs)/list")} />
          </Empty>
        ) : data.results.length === 0 ? (
          <Empty icon="search-outline" title="Sem ofertas nesta região" text="Nenhum mercado com ofertas vigentes para os itens da sua lista. Tente outra região." />
        ) : (
          <>
            <Animated.View entering={FadeInDown} style={styles.hero} testID="compare-best-card">
              <Badge text="MENOR PREÇO DA CESTA" tone="accent" />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 }}>
                {data.best_market ? <MarketLogo name={data.best_market} color={data.results[0]?.color} size={48} /> : null}
                <Text testID="compare-best-market" style={styles.heroMarket}>
                  {data.best_market}
                </Text>
              </View>
              <Text testID="compare-best-total" style={styles.heroTotal}>
                {money(data.best_total)}
              </Text>
              {data.savings > 0 && (
                <Text testID="compare-savings" style={styles.heroSave}>
                  Economia de {money(data.savings)} vs. o mercado mais caro
                </Text>
              )}
              <Text style={styles.heroSub}>
                {n} de {data.items_count} itens comparáveis
              </Text>
            </Animated.View>

            {data.unmatched.length > 0 && (
              <View style={styles.warn}>
                <Ionicons name="information-circle" size={18} color={colors.warning} />
                <Text style={styles.warnText}>Sem correspondência no catálogo: {data.unmatched.join(", ")}</Text>
              </View>
            )}

            <Text style={styles.section}>Ranking dos mercados</Text>
            <Text style={styles.hint}>A escolha é sua: toque no mercado onde você comprou — o mais barato ou qualquer outro — e confirme para o desconto cair no seu saldo de economia.</Text>
            {data.results.map((r, i) => {
              const complete = r.found === n;
              const isOpen = open === r.supermarket_id;
              const isSelected = selected === r.supermarket_id;
              return (
                <Animated.View key={r.supermarket_id} entering={FadeInDown.delay(i * 60)} style={[styles.card, i === 0 && styles.cardBest, isSelected && styles.cardSelected]}>
                  <Pressable
                    testID={`compare-market-${i}`}
                    onPress={() => {
                      setSelected(r.supermarket_id);
                      setOpen(isOpen ? null : r.supermarket_id);
                    }}
                    style={styles.cardHead}
                  >
                    <View style={[styles.rank, i === 0 && styles.rankBest, isSelected && styles.rankSelected]}>
                      {isSelected ? (
                        <Ionicons name="checkmark" size={20} color={colors.onBrandSecondary} />
                      ) : (
                        <Text style={[styles.rankText, i === 0 && styles.rankTextBest]}>{i + 1}º</Text>
                      )}
                    </View>
                    <MarketLogo name={r.supermarket} color={r.color} size={42} />
                    <View style={styles.info}>
                      <Text style={styles.market} numberOfLines={2}>
                        {r.supermarket}
                      </Text>
                      <Text style={styles.meta} numberOfLines={1}>
                        {r.region} · {r.found}/{n} itens
                      </Text>
                      <View style={styles.totalRow}>
                        <Text testID={`compare-market-total-${i}`} style={styles.total} numberOfLines={1}>
                          {money(r.total)}
                        </Text>
                        {!complete && <Text style={styles.incomplete}>cesta incompleta</Text>}
                      </View>
                    </View>
                    <Ionicons name={isOpen ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
                  </Pressable>
                  {isOpen && (
                    <View style={styles.lines}>
                      {r.lines.map((l, li) => (
                        <View key={`${l.name}-${li}`} style={styles.line}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.lineName} numberOfLines={1}>
                              {l.quantity}x {l.name}
                            </Text>
                            {l.product && (
                              <Text style={styles.lineProduct} numberOfLines={1}>
                                {l.product}
                                {l.equivalent ? " · tamanho equivalente" : ""}
                              </Text>
                            )}
                          </View>
                          <Text style={styles.lineVal}>{money(l.subtotal)}</Text>
                        </View>
                      ))}
                      {r.missing.length > 0 && <Text style={styles.missing}>Faltando: {r.missing.join(", ")}</Text>}
                    </View>
                  )}
                </Animated.View>
              );
            })}

            {data.best_mix.lines.length > 1 && (
              <View style={styles.mix} testID="best-mix-card">
                <Text style={styles.mixTitle}>Compra dividida (menor preço por item)</Text>
                <Text style={styles.mixTotal}>{money(data.best_mix.total)}</Text>
                {data.best_mix.lines.map((l, li) => (
                  <Text key={`${l.name}-${li}`} style={styles.mixLine} numberOfLines={1}>
                    {l.quantity}x {l.name} — {money(l.unit_price)} no {l.supermarket}
                    {l.product ? ` (${l.product})` : ""}
                  </Text>
                ))}
              </View>
            )}

            {selectedResult && selectedResult.found < n && (
              <Text style={styles.hint}>
                Nesse mercado faltam {n - selectedResult.found} {n - selectedResult.found === 1 ? "item" : "itens"} da lista — a economia conta só os itens que ele tem.
              </Text>
            )}
            <Button
              testID="compare-confirm-button"
              title={
                selectedResult
                  ? discount > 0
                    ? `Confirmar compra no ${selectedResult.supermarket} · +${money(discount)}`
                    : `Confirmar compra no ${selectedResult.supermarket}`
                  : "Escolha um mercado para confirmar a compra"
              }
              icon="checkmark-circle"
              onPress={confirm}
              loading={saving}
            />
          </>
        )}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  hero: { backgroundColor: c.brandPrimary, borderRadius: 24, padding: 20, gap: 4 },
  heroMarket: { color: c.onBrandPrimary, fontSize: 22, fontWeight: "900", marginTop: 8 },
  heroTotal: { color: c.onBrandPrimary, fontSize: 40, fontWeight: "900", letterSpacing: -1 },
  heroSave: { color: c.accent, fontWeight: "800", fontSize: 15 },
  heroSub: { color: c.onBrandPrimary, opacity: 0.8, fontSize: 13 },
  warn: { flexDirection: "row", gap: 8, backgroundColor: c.accentSoft, padding: 12, borderRadius: 12 },
  warnText: { flex: 1, color: c.onAccentSoft, fontSize: 13 },
  section: { fontSize: 18, fontWeight: "900", color: c.onSurface, marginTop: 4 },
  hint: { color: c.muted, fontSize: 13, marginTop: -6 },
  cardSelected: { borderColor: c.brandSecondary, borderWidth: 2 },
  rankSelected: { backgroundColor: c.brandSecondary },
  card: { backgroundColor: c.surfaceSecondary, borderRadius: 16, borderWidth: 1, borderColor: c.border, overflow: "hidden" },
  cardBest: { borderColor: c.brandSecondary, borderWidth: 2 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
  rank: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center" },
  rankBest: { backgroundColor: c.brandSecondary },
  rankText: { fontWeight: "900", color: c.onSurfaceTertiary },
  rankTextBest: { color: c.onBrandSecondary },
  market: { fontSize: 16, fontWeight: "800", color: c.onSurface },
  meta: { fontSize: 12, color: c.muted },
  info: { flex: 1, minWidth: 0, gap: 2 },
  totalRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 2 },
  total: { fontSize: 18, fontWeight: "900", color: c.onSurface },
  incomplete: { fontSize: 11, color: c.warning, fontWeight: "700" },
  lines: { borderTopWidth: 1, borderTopColor: c.divider, padding: 14, gap: 6 },
  lineProduct: { fontSize: 11, color: c.muted, fontWeight: "600" },
  line: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  lineName: { flex: 1, color: c.onSurfaceSecondary },
  lineVal: { fontWeight: "700", color: c.onSurface },
  missing: { color: c.warning, fontSize: 12, marginTop: 4 },
  mix: { backgroundColor: c.brandTertiary, borderRadius: 16, padding: 16, gap: 4 },
  mixTitle: { fontWeight: "800", color: c.onBrandTertiary },
  mixTotal: { fontSize: 24, fontWeight: "900", color: c.onBrandTertiary },
  mixLine: { fontSize: 13, color: c.onSurfaceSecondary },
}));
