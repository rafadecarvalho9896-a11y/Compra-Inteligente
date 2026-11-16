import { router, useLocalSearchParams } from "expo-router";
import { FlatList, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { money, shortDate } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Loading, PressableScale } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles } from "@/src/theme";

type Detail = {
  supermarket_name: string;
  valid_from: string;
  valid_until: string;
  source: string;
  items: { product_id: string; name: string; brand: string; size: string; price: number; regular_price: number | null; needs_review: boolean; confidence: number }[];
};

export default function FlyerDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { data, isLoading } = useApi<Detail>(`/flyers/${id}`);

  return (
    <View style={styles.root}>
      <ScreenHeader
        title={data?.supermarket_name ?? "Encarte"}
        subtitle={data ? `Válido de ${shortDate(data.valid_from)} a ${shortDate(data.valid_until)} · fonte: ${data.source === "upload_ia" ? "IA" : "exemplo"}` : undefined}
        back
      />
      {isLoading ? (
        <Loading />
      ) : (
        <FlatList
          data={data?.items}
          keyExtractor={(i, idx) => `${i.product_id}-${idx}`}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}
          renderItem={({ item, index }) => (
            <PressableScale testID={`flyer-item-${index}`} onPress={() => router.push(`/product/${item.product_id}`)} style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.meta}>{[item.brand, item.size].filter(Boolean).join(" · ")}</Text>
                {item.needs_review && <Badge text="BAIXA CONFIANÇA · REVISAR" tone="warning" />}
              </View>
              <View style={{ alignItems: "flex-end" }}>
                {item.regular_price ? <Text style={styles.old}>{money(item.regular_price)}</Text> : null}
                <Text style={styles.price}>{money(item.price)}</Text>
              </View>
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
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: c.border,
  },
  name: { fontWeight: "800", color: c.onSurface },
  meta: { fontSize: 12, color: c.muted },
  old: { color: c.muted, fontSize: 12, textDecorationLine: "line-through" },
  price: { fontWeight: "900", fontSize: 16, color: c.brandSecondary },
}));
