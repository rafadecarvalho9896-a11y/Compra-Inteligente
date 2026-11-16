import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, money } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Button, Empty, Ionicons, Loading } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { usesNativeTabs } from "@/src/navigation";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

export type Item = {
  id: string;
  product_id: string | null;
  name: string;
  brand: string;
  size: string;
  quantity: number;
  checked: boolean;
  best_price: number | null;
  best_market: string | null;
};

export default function ListScreen() {
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading, refetch, isRefetching } = useApi<Item[]>("/list");

  const mutate = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["/list"] });
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const estimate = (data ?? []).reduce((s, i) => s + (i.best_price ?? 0) * i.quantity, 0);

  return (
    <View style={styles.root}>
      <ScreenHeader
        title="Minha lista"
        subtitle={`${data?.length ?? 0} itens · melhor cenário ${money(estimate)}`}
        right={
          <Pressable testID="list-add-button" onPress={() => router.push("/add-item")} style={styles.addBtn}>
            <Ionicons name="add" size={26} color={colors.onBrandPrimary} />
          </Pressable>
        }
      />
      {isLoading ? (
        <Loading />
      ) : (
        <FlatList
          data={data}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomChrome + 24, gap: 8, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} tintColor={colors.brandSecondary} />}
          ListEmptyComponent={
            <Empty icon="cart-outline" title="Sua lista está vazia" text="Adicione produtos com marca e tamanho para comparar preços entre os mercados.">
              <Button testID="empty-add-item-button" title="Adicionar produto" icon="add" onPress={() => router.push("/add-item")} />
            </Empty>
          }
          renderItem={({ item, index }) => (
            <Animated.View entering={FadeInDown.delay(index * 40)} style={[styles.row, item.checked && { opacity: 0.55 }]}>
              <Pressable
                testID={`list-item-check-${index}`}
                hitSlop={8}
                onPress={() => mutate(() => api(`/list/items/${item.id}`, { method: "PATCH", body: { checked: !item.checked } }))}
                style={[styles.check, item.checked && styles.checkOn]}
              >
                {item.checked && <Ionicons name="checkmark" size={18} color={colors.onBrandPrimary} />}
              </Pressable>
              <Pressable
                style={{ flex: 1 }}
                disabled={!item.product_id}
                onPress={() => router.push(`/product/${item.product_id}`)}
                testID={`list-item-open-${index}`}
              >
                <Text style={[styles.name, item.checked && styles.strike]} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[item.brand, item.size].filter(Boolean).join(" · ") || "Sem marca definida"}
                </Text>
                {item.best_price != null ? (
                  <Text style={styles.best} numberOfLines={1}>
                    {money(item.best_price)} no {item.best_market}
                  </Text>
                ) : (
                  <Text style={styles.noPrice}>Sem oferta vigente encontrada</Text>
                )}
              </Pressable>
              <View style={styles.qty}>
                <Pressable
                  testID={`list-item-dec-${index}`}
                  style={styles.qBtn}
                  onPress={() =>
                    item.quantity > 1
                      ? mutate(() => api(`/list/items/${item.id}`, { method: "PATCH", body: { quantity: item.quantity - 1 } }))
                      : mutate(() => api(`/list/items/${item.id}`, { method: "DELETE" }))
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
                  onPress={() => mutate(() => api(`/list/items/${item.id}`, { method: "PATCH", body: { quantity: item.quantity + 1 } }))}
                >
                  <Ionicons name="add" size={18} color={colors.brandPrimary} />
                </Pressable>
              </View>
            </Animated.View>
          )}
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
  check: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  checkOn: { backgroundColor: c.brandSecondary, borderColor: c.brandSecondary },
  name: { fontSize: 15, fontWeight: "800", color: c.onSurface },
  strike: { textDecorationLine: "line-through" },
  meta: { fontSize: 12, color: c.muted, marginTop: 1 },
  best: { fontSize: 12, color: c.brandSecondary, fontWeight: "700", marginTop: 3 },
  noPrice: { fontSize: 12, color: c.warning, marginTop: 3 },
  qty: { flexDirection: "row", alignItems: "center", backgroundColor: c.brandTertiary, borderRadius: 12 },
  qBtn: { width: 36, height: 40, alignItems: "center", justifyContent: "center" },
  qText: { minWidth: 20, textAlign: "center", fontWeight: "900", color: c.onBrandTertiary },
}));
