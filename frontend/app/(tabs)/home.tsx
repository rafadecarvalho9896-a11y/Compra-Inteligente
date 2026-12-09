import { router } from "expo-router";
import { Image, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { money } from "@/src/api";
import { ProductVisual } from "@/src/components/product-visual";
import { useAuth } from "@/src/auth";
import { Badge, Ionicons, Loading, PressableScale, type IconName } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { usesNativeTabs } from "@/src/navigation";
import { makeStyles, useTheme } from "@/src/theme";

type Deal = {
  product_id: string;
  name: string;
  brand: string;
  size: string;
  price: number;
  regular_price: number;
  discount: number;
  category?: string;
  supermarket: string;
  region: string;
};
type Dash = {
  city: string;
  total_savings: number;
  comparisons_count: number;
  active_flyers: number;
  markets_count: number;
  list_count: number;
  alerts_triggered: number;
  savings_by_month: { month: string; total: number }[];
  top_deals: Deal[];
};

const MONTH_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const ACTIONS: { id: string; label: string; icon: IconName; to: string }[] = [
  { id: "list", label: "Minha lista", icon: "list", to: "/(tabs)/list" },
  { id: "upload", label: "Enviar encarte", icon: "scan", to: "/flyer-upload" },
  { id: "compare", label: "Comparar cesta", icon: "stats-chart", to: "/(tabs)/compare" },
  { id: "history", label: "Histórico", icon: "time", to: "/history" },
  { id: "alerts", label: "Alertas", icon: "notifications", to: "/alerts" },
];

export default function Home() {
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const styles = useStyles();
  const { colors } = useTheme();
  const { user } = useAuth();
  const { data, isLoading, refetch, isRefetching } = useApi<Dash>("/dashboard");

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.hello}>Olá, {user?.name?.split(" ")[0]}</Text>
          <View style={styles.locRow}>
            <Ionicons name="location" size={14} color={colors.accent} />
            <Text style={styles.loc}>{data?.city ?? "Juiz de Fora - MG"}</Text>
          </View>
        </View>
        <Pressable testID="profile-button" onPress={() => router.push("/profile")} style={styles.avatarBtn} hitSlop={6}>
          {user?.avatar ? (
            <Image source={{ uri: user.avatar }} style={styles.avatarImg} />
          ) : (
            <Text style={styles.avatarTxt}>
              {((user?.name?.trim().split(/\s+/)[0]?.[0] ?? "?") + (user?.name?.trim().split(/\s+/)[1]?.[0] ?? "")).toUpperCase()}
            </Text>
          )}
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingBottom: bottomChrome + 24 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} tintColor={colors.brandSecondary} />}
      >
        <View style={styles.heroBg} />
        <Animated.View entering={FadeInDown.duration(400)} style={styles.savings} testID="savings-card">
          <View style={{ flex: 1 }}>
            <Text style={styles.savLabel}>Você já economizou</Text>
            <Text testID="total-savings-text" style={styles.savValue}>
              {money(data?.total_savings ?? 0)}
            </Text>
            <Text style={styles.savSub}>em {data?.comparisons_count ?? 0} comparações salvas</Text>
          </View>
          <View style={styles.piggy}>
            <Ionicons name="wallet" size={30} color={colors.brandPrimary} />
          </View>
        </Animated.View>

        {isLoading ? (
          <Loading />
        ) : (
          <>
            <View style={styles.stats}>
              <Stat testID="stat-active-flyers" value={data?.active_flyers} label="encartes ativos" />
              <Stat testID="stat-markets" value={data?.markets_count} label="mercados" />
              <Stat testID="stat-list-items" value={data?.list_count} label="itens na lista" />
            </View>

            {!!data?.savings_by_month?.some((m) => m.total > 0) && (
              <View style={styles.chartCard} testID="savings-chart">
                <Text style={styles.chartTitle}>Economia por mês</Text>
                <View style={styles.chartRow}>
                  {data.savings_by_month.map((m) => {
                    const max = Math.max(...data.savings_by_month.map((x) => x.total), 1);
                    return (
                      <View key={m.month} style={styles.barWrap}>
                        <Text style={styles.barVal}>{m.total > 0 ? money(m.total) : ""}</Text>
                        <View style={[styles.bar, { height: 6 + (m.total / max) * 52 }]} />
                        <Text style={styles.barLabel}>{MONTH_PT[Number(m.month.slice(5, 7)) - 1] ?? ""}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {!!data?.alerts_triggered && (
              <PressableScale testID="alerts-triggered-banner" onPress={() => router.push("/alerts")} style={styles.alertBanner}>
                <Ionicons name="notifications" size={20} color={colors.onAccent} />
                <Text style={styles.alertText}>
                  {data.alerts_triggered} produto(s) atingiram seu preço-alvo!
                </Text>
                <Ionicons name="chevron-forward" size={18} color={colors.onAccent} />
              </PressableScale>
            )}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions}>
              {ACTIONS.map((a) => (
                <PressableScale key={a.id} testID={`quick-action-${a.id}`} onPress={() => router.push(a.to as any)} style={styles.action}>
                  <View style={styles.actionIcon}>
                    <Ionicons name={a.icon} size={24} color={colors.brandPrimary} />
                  </View>
                  <Text style={styles.actionText}>{a.label}</Text>
                </PressableScale>
              ))}
            </ScrollView>

            <View style={styles.sectionRow}>
              <Text style={styles.section}>Ofertas em destaque</Text>
              <Badge text="ESTA SEMANA" tone="accent" />
            </View>
            {data?.top_deals.map((d, i) => (
              <Animated.View key={`${d.product_id}-${d.supermarket}`} entering={FadeInDown.delay(i * 60)}>
                <PressableScale testID={`deal-card-${i}`} onPress={() => router.push(`/product/${d.product_id}`)} style={styles.deal}>
                  <View style={styles.visualWrap}>
                    <ProductVisual name={d.name} category={d.category ?? ""} size={52} />
                    <View style={styles.pill}>
                      <Text style={styles.pillText}>-{d.discount}%</Text>
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dealName} numberOfLines={1}>
                      {d.name}
                    </Text>
                    <Text style={styles.dealMeta} numberOfLines={1}>
                      {[d.brand, d.size].filter(Boolean).join(" · ")} — {d.supermarket}
                    </Text>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={styles.old}>{money(d.regular_price)}</Text>
                    <Text style={styles.price}>{money(d.price)}</Text>
                  </View>
                </PressableScale>
              </Animated.View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Stat({ value, label, testID }: { value?: number; label: string; testID: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text testID={testID} style={styles.statValue}>
        {value ?? 0}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: {
    backgroundColor: c.brandPrimary,
    paddingHorizontal: 20,
    paddingBottom: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  hello: { color: c.onBrandPrimary, fontSize: 24, fontWeight: "900", letterSpacing: -0.5 },
  locRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  loc: { color: c.onBrandPrimary, opacity: 0.85, fontSize: 13, fontWeight: "600" },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  avatarBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.55)",
    overflow: "hidden",
  },
  avatarImg: { width: 44, height: 44, borderRadius: 22 },
  avatarTxt: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  heroBg: { position: "absolute", top: 0, left: 0, right: 0, height: 70, backgroundColor: c.brandPrimary },
  savings: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: c.surfaceSecondary,
    borderRadius: 24,
    padding: 20,
    flexDirection: "row",
    alignItems: "center",
    shadowColor: c.brandPrimary,
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  savLabel: { color: c.muted, fontWeight: "600" },
  savValue: { fontSize: 36, fontWeight: "900", color: c.brandSecondary, letterSpacing: -1 },
  savSub: { color: c.muted, fontSize: 13 },
  piggy: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: c.brandTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  stats: { flexDirection: "row", gap: 8, paddingHorizontal: 16, marginTop: 16 },
  stat: {
    flex: 1,
    backgroundColor: c.surfaceSecondary,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  statValue: { fontSize: 22, fontWeight: "900", color: c.onSurface },
  statLabel: { fontSize: 12, color: c.muted },
  chartCard: { marginHorizontal: 16, marginTop: 12, backgroundColor: c.surfaceSecondary, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: c.border },
  chartTitle: { fontSize: 15, fontWeight: "900", color: c.onSurface, marginBottom: 10 },
  chartRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  barWrap: { flex: 1, alignItems: "center", gap: 4 },
  barVal: { fontSize: 9, fontWeight: "800", color: c.brandSecondary, height: 12 },
  bar: { width: "70%", borderRadius: 6, backgroundColor: c.brandSecondary, minHeight: 6 },
  barLabel: { fontSize: 11, color: c.muted, fontWeight: "700" },
  alertBanner: {
    marginHorizontal: 16,
    marginTop: 16,
    backgroundColor: c.accent,
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  alertText: { flex: 1, fontWeight: "800", color: c.onAccent },
  actions: { gap: 12, paddingHorizontal: 16, paddingVertical: 16 },
  action: { width: 92, alignItems: "center", gap: 8 },
  actionIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: c.brandTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  actionText: { fontSize: 12, fontWeight: "700", color: c.onSurface, textAlign: "center" },
  sectionRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, marginBottom: 8 },
  section: { fontSize: 20, fontWeight: "900", color: c.onSurface, flex: 1 },
  deal: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: c.surfaceSecondary,
    borderRadius: 16,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderColor: c.border,
  },
  visualWrap: { position: "relative" },
  pill: {
    position: "absolute",
    right: -7,
    bottom: -7,
    backgroundColor: c.error,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 2,
    borderColor: c.surfaceSecondary,
  },
  pillText: { color: "#FFFFFF", fontWeight: "900", fontSize: 11 },
  dealName: { fontWeight: "800", color: c.onSurface, fontSize: 15 },
  dealMeta: { color: c.muted, fontSize: 12, marginTop: 2 },
  old: { color: c.muted, fontSize: 12, textDecorationLine: "line-through" },
  price: { color: c.brandSecondary, fontSize: 17, fontWeight: "900" },
}));
