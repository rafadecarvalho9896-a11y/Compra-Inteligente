import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { setActiveListId } from "@/src/active-list";
import { api, invalidateListQueries, money, shortDate } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Empty, Ionicons, Loading } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

type C = { id: string; created_at: string; items_count: number; best_market: string; best_total: number; worst_total: number; savings: number; chosen_market?: string | null; chosen_total?: number };

export default function History() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const { data, isLoading } = useApi<C[]>("/comparisons");
  const total = (data ?? []).reduce((s, c) => s + c.savings, 0);

  const repeat = async (c: C) => {
    setBusyId(c.id);
    try {
      const r = await api<{ list_id: string; name: string; items_count: number }>(`/comparisons/${c.id}/repeat`, { method: "POST" });
      await setActiveListId(r.list_id);
      invalidateListQueries(qc);
      toast(`Lista “${r.name}” criada com ${r.items_count} itens`);
      router.push("/(tabs)/list");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Histórico" subtitle="Compras comparadas e economia acumulada" back />
      {isLoading ? (
        <Loading />
      ) : (
        <FlatList
          data={data}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
          ListHeaderComponent={
            data && data.length > 0 ? (
              <View style={styles.hero}>
                <Text style={styles.heroLabel}>Economia acumulada</Text>
                <Text testID="history-total-savings" style={styles.heroValue}>
                  {money(total)}
                </Text>
              </View>
            ) : undefined
          }
          ListEmptyComponent={<Empty icon="time-outline" title="Nenhuma compra confirmada" text="Compare sua cesta, escolha o mercado onde comprou e confirme — sua economia aparece aqui." />}
          renderItem={({ item, index }) => (
            <View style={styles.row} testID={`history-item-${index}`}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.market}>{item.chosen_market ?? item.best_market}</Text>
                  <Text style={styles.meta}>
                    {shortDate(item.created_at)} · {item.items_count} itens · total {money(item.chosen_total || item.best_total)}
                  </Text>
                </View>
                <Text style={styles.save}>+{money(item.savings)}</Text>
              </View>
              <Pressable testID={`history-repeat-${index}`} onPress={() => repeat(item)} disabled={busyId === item.id} style={styles.repeatBtn}>
                <Ionicons name="refresh" size={15} color={colors.brandPrimary} />
                <Text style={styles.repeatText}>{busyId === item.id ? "Criando lista..." : "Refazer esta compra"}</Text>
              </Pressable>
            </View>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  hero: { backgroundColor: c.brandPrimary, borderRadius: 20, padding: 20, marginBottom: 8 },
  heroLabel: { color: c.onBrandPrimary, opacity: 0.85, fontWeight: "600" },
  heroValue: { color: c.onBrandPrimary, fontSize: 34, fontWeight: "900" },
  row: {
    backgroundColor: c.surfaceSecondary,
    borderRadius: 14,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: c.border,
  },
  repeatBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: c.brandTertiary, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  repeatText: { color: c.brandPrimary, fontWeight: "800", fontSize: 13 },
  market: { fontWeight: "800", color: c.onSurface, fontSize: 15 },
  meta: { fontSize: 12, color: c.muted },
  save: { fontWeight: "900", color: c.brandSecondary, fontSize: 16 },
}));
