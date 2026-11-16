import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, money } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Empty, Ionicons, Loading, PressableScale } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles, useTheme } from "@/src/theme";

type A = { id: string; product_id: string; product_name: string; target_price: number; current_price: number | null; supermarket: string | null; triggered: boolean };

export default function Alerts() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const { data, isLoading } = useApi<A[]>("/alerts");

  const remove = async (id: string) => {
    await api(`/alerts/${id}`, { method: "DELETE" });
    qc.invalidateQueries({ queryKey: ["/alerts"] });
    qc.invalidateQueries({ queryKey: ["/dashboard"] });
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Alertas de promoção" subtitle="Avisamos quando o preço cair" back />
      {isLoading ? (
        <Loading />
      ) : (
        <FlatList
          data={data}
          keyExtractor={(a) => a.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
          ListEmptyComponent={<Empty icon="notifications-outline" title="Nenhum alerta" text="Abra um produto e defina um preço-alvo para ser avisado quando entrar em promoção." />}
          renderItem={({ item, index }) => (
            <PressableScale testID={`alert-item-${index}`} onPress={() => router.push(`/product/${item.product_id}`)} style={[styles.row, item.triggered && styles.rowHit]}>
              <View style={{ flex: 1, gap: 4 }}>
                {item.triggered && <Badge text="PREÇO-ALVO ATINGIDO" tone="accent" />}
                <Text style={styles.name}>{item.product_name}</Text>
                <Text style={styles.meta}>
                  Alvo {money(item.target_price)} · agora {money(item.current_price)}
                  {item.supermarket ? ` no ${item.supermarket}` : ""}
                </Text>
              </View>
              <Pressable testID={`alert-delete-${index}`} onPress={() => remove(item.id)} style={styles.del} hitSlop={6}>
                <Ionicons name="trash-outline" size={20} color={colors.error} />
              </Pressable>
            </PressableScale>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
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
  rowHit: { borderColor: c.accent, borderWidth: 2 },
  name: { fontWeight: "800", color: c.onSurface, fontSize: 15 },
  meta: { fontSize: 12, color: c.muted },
  del: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
}));
