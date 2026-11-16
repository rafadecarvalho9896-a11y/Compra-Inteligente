import { FlatList, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { money, shortDate } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Empty, Loading } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles } from "@/src/theme";

type C = { id: string; created_at: string; items_count: number; best_market: string; best_total: number; worst_total: number; savings: number };

export default function History() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { data, isLoading } = useApi<C[]>("/comparisons");
  const total = (data ?? []).reduce((s, c) => s + c.savings, 0);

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
          ListEmptyComponent={<Empty icon="time-outline" title="Nenhuma comparação salva" text="Compare sua cesta e toque em “Salvar no histórico” para acompanhar sua economia." />}
          renderItem={({ item, index }) => (
            <View style={styles.row} testID={`history-item-${index}`}>
              <View style={{ flex: 1 }}>
                <Text style={styles.market}>{item.best_market}</Text>
                <Text style={styles.meta}>
                  {shortDate(item.created_at)} · {item.items_count} itens · total {money(item.best_total)}
                </Text>
              </View>
              <Text style={styles.save}>+{money(item.savings)}</Text>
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
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: c.border,
  },
  market: { fontWeight: "800", color: c.onSurface, fontSize: 15 },
  meta: { fontSize: 12, color: c.muted },
  save: { fontWeight: "900", color: c.brandSecondary, fontSize: 16 },
}));
