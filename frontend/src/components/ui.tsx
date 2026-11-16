import Ionicons from "@react-native-vector-icons/ionicons";
import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { makeStyles, useTheme } from "@/src/theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];
export { Ionicons };

export function PressableScale({
  children,
  onPress,
  style,
  testID,
  disabled,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: ViewStyle | ViewStyle[];
  testID?: string;
  disabled?: boolean;
}) {
  const s = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => (s.value = withSpring(0.97))}
      onPressOut={() => (s.value = withSpring(1))}
    >
      <Animated.View style={[style, a, disabled && { opacity: 0.5 }]}>{children}</Animated.View>
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  icon,
  variant = "primary",
  loading,
  disabled,
  testID,
}: {
  title: string;
  onPress: () => void;
  icon?: IconName;
  variant?: "primary" | "secondary" | "ghost";
  loading?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const fg = variant === "primary" ? colors.onBrandPrimary : variant === "secondary" ? colors.onBrandTertiary : colors.brandPrimary;
  return (
    <PressableScale
      testID={testID}
      onPress={onPress}
      disabled={disabled || loading}
      style={[styles.btn, variant === "primary" ? styles.btnPrimary : variant === "secondary" ? styles.btnSecondary : styles.btnGhost]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={20} color={fg} />}
          <Text style={[styles.btnText, { color: fg }]}>{title}</Text>
        </>
      )}
    </PressableScale>
  );
}

export function Chips({
  options,
  value,
  onChange,
  testIDPrefix,
}: {
  options: { label: string; value: string | null }[];
  value: string | null;
  onChange: (v: string | null) => void;
  testIDPrefix: string;
}) {
  const styles = useStyles();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.chipRow}
      contentContainerStyle={styles.chipRowContent}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.label}
            testID={`${testIDPrefix}-${(o.value ?? "all").toLowerCase().replace(/\s+/g, "-")}`}
            onPress={() => onChange(o.value)}
            style={[styles.chip, active && styles.chipActive]}
          >
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function Empty({ icon, title, text, children }: { icon: IconName; title: string; text: string; children?: ReactNode }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={styles.empty} testID="empty-state">
      <View style={styles.emptyIcon}>
        <Ionicons name={icon} size={32} color={colors.brandPrimary} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>{text}</Text>
      {children}
    </View>
  );
}

export function Loading() {
  const { colors } = useTheme();
  return (
    <View style={{ padding: 48, alignItems: "center" }} testID="loading-indicator">
      <ActivityIndicator size="large" color={colors.brandSecondary} />
    </View>
  );
}

export function Badge({ text, tone = "brand" }: { text: string; tone?: "brand" | "accent" | "warning" | "muted" }) {
  const styles = useStyles();
  const map = {
    brand: [styles.bBrand, styles.bBrandT],
    accent: [styles.bAccent, styles.bAccentT],
    warning: [styles.bWarn, styles.bWarnT],
    muted: [styles.bMuted, styles.bMutedT],
  } as const;
  return (
    <View style={[styles.badge, map[tone][0]]}>
      <Text style={[styles.badgeText, map[tone][1]]}>{text}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  btn: {
    minHeight: 52,
    borderRadius: 16,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  btnPrimary: { backgroundColor: c.brandPrimary },
  btnSecondary: { backgroundColor: c.brandTertiary },
  btnGhost: { backgroundColor: "transparent", borderWidth: 1.5, borderColor: c.borderStrong },
  btnText: { fontSize: 16, fontWeight: "700" },
  chipRow: { flexGrow: 0, height: 56 },
  chipRowContent: { gap: 8, paddingHorizontal: 16, alignItems: "center" },
  chip: {
    height: 36,
    flexShrink: 0,
    paddingHorizontal: 16,
    borderRadius: 18,
    justifyContent: "center",
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
  },
  chipActive: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  chipText: { fontSize: 14, fontWeight: "600", color: c.onSurfaceTertiary },
  chipTextActive: { color: c.onBrandPrimary },
  empty: { alignItems: "center", padding: 32, gap: 8 },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: c.brandTertiary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  emptyTitle: { fontSize: 18, fontWeight: "800", color: c.onSurface, textAlign: "center" },
  emptyText: { fontSize: 14, color: c.muted, textAlign: "center", lineHeight: 20, marginBottom: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, alignSelf: "flex-start" },
  badgeText: { fontSize: 11, fontWeight: "800", letterSpacing: 0.3 },
  bBrand: { backgroundColor: c.brandTertiary },
  bBrandT: { color: c.onBrandTertiary },
  bAccent: { backgroundColor: c.accent },
  bAccentT: { color: c.onAccent },
  bWarn: { backgroundColor: c.accentSoft },
  bWarnT: { color: c.warning },
  bMuted: { backgroundColor: c.surfaceTertiary },
  bMutedT: { color: c.muted },
}));
