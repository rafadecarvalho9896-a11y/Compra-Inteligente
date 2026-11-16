import { router } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { shortDate } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Chips, Empty, Ionicons, Loading, PressableScale } from "@/src/components/ui";
import { useApi, useRegions } from "@/src/hooks";
import { usesNativeTabs } from "@/src/navigation";
import { makeStyles, useTheme } from "@/src/theme";

type Flyer = {
  id: string;
  supermarket_name: string;
  title: string;
  source: string;
  valid_from: string;
  valid_until: string;
  products_count: number;
  review_count: number;
  region: string;
  active: boolean;
};

export default function FlyersScreen() {
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const styles = useStyles();
  const { colors } = useTheme();
  const regions = useRegions();
  const [region, setRegion] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const path = `/flyers${region ? `?region=${encodeURIComponent(region)}` : ""}`;
  const { data, isLoading, refetch, isRefetching } = useApi<Flyer[]>(path);
  const list = (data ?? []).filter((f) => showAll || f.active);

  return (
    <View style={styles.root}>
      <ScreenHeader title="Central de encartes" subtitle="Ofertas por região em Juiz de Fora" />
      <Chips options={regions} value={region} onChange={setRegion} testIDPrefix="flyers-region-chip" />
      <FlatList
        data={isLoading ? [] : list}
        keyExtractor={(f) => f.id}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: bottomChrome + 24, gap: 8 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} tintColor={colors.brandSecondary} />}
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 4 }}>
            <PressableScale testID="upload-flyer-button" onPress={() => router.push("/flyer-upload")} style={styles.cta}>
              <View style={styles.ctaIcon}>
                <Ionicons name="sparkles" size={26} color={colors.onAccent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.ctaTitle}>Enviar encarte com IA</Text>
                <Text style={styles.ctaText}>Fotografe um encarte e a IA extrai produtos e preços automaticamente.</Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color={colors.onBrandPrimary} />
            </PressableScale>
            <View style={styles.toggleRow}>
              <Text style={styles.section}>{showAll ? "Todos os encartes" : "Encartes vigentes"}</Text>
              <Text testID="flyers-toggle-all" onPress={() => setShowAll((s) => !s)} style={styles.link}>
                {showAll ? "Só vigentes" : "Ver anteriores"}
              </Text>
            </View>
            {isLoading && <Loading />}
          </View>
        }
        ListEmptyComponent={
          isLoading ? <View /> : (
            <Empty icon="newspaper-outline" title="Nenhum encarte por aqui" text="Envie a foto de um encarte desta região para começar." />
          )
        }
        renderItem={({ item, index }) => (
          <Animated.View entering={FadeInDown.delay(index * 40)}>
            <PressableScale testID={`flyer-card-${index}`} onPress={() => router.push(`/flyer/${item.id}`)} style={styles.card}>
              <View style={styles.cardIcon}>
                <Ionicons name="newspaper" size={22} color={colors.brandPrimary} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.market} numberOfLines={1}>
                  {item.supermarket_name}
                </Text>
                <Text style={styles.meta}>
                  {item.region} · {shortDate(item.valid_from)} a {shortDate(item.valid_until)} · {item.products_count} produtos
                </Text>
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                  <Badge text={item.active ? "VIGENTE" : "EXPIRADO"} tone={item.active ? "brand" : "muted"} />
                  <Badge text={item.source === "upload_ia" ? "LIDO POR IA" : "EXEMPLO"} tone={item.source === "upload_ia" ? "accent" : "muted"} />
                  {item.review_count > 0 && <Badge text={`${item.review_count} P/ REVISAR`} tone="warning" />}
                </View>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.muted} />
            </PressableScale>
          </Animated.View>
        )}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  cta: {
    backgroundColor: c.brandPrimary,
    borderRadius: 20,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  ctaIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaTitle: { color: c.onBrandPrimary, fontWeight: "900", fontSize: 17 },
  ctaText: { color: c.onBrandPrimary, opacity: 0.85, fontSize: 13, marginTop: 2 },
  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  section: { fontSize: 18, fontWeight: "900", color: c.onSurface },
  link: { color: c.brandSecondary, fontWeight: "800", padding: 8 },
  card: {
    backgroundColor: c.surfaceSecondary,
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  cardIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: c.brandTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  market: { fontSize: 16, fontWeight: "800", color: c.onSurface },
  meta: { fontSize: 12, color: c.muted },
}));
