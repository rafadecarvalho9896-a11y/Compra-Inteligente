// Design tokens for Compra Inteligente (light theme), derived from the brand poster:
// deep supermarket green, fresh bright green, warm promo yellow on airy mint-white.

import { useMemo } from "react";
import { Appearance, StyleSheet, useColorScheme } from "react-native";

export type ColorScheme = "light" | "dark";

const light = {
  surface: "#F4F8F2",
  onSurface: "#10291A",
  surfaceSecondary: "#FFFFFF",
  onSurfaceSecondary: "#1C3626",
  surfaceTertiary: "#E8F1E5",
  onSurfaceTertiary: "#3D5446",
  surfaceInverse: "#0B3D1F",
  onSurfaceInverse: "#FFFFFF",
  muted: "#6B7D70",

  brand: "#0B5E2A",
  onBrand: "#FFFFFF",
  brandPrimary: "#0B5E2A",
  onBrandPrimary: "#FFFFFF",
  brandSecondary: "#1FA34A",
  onBrandSecondary: "#FFFFFF",
  brandTertiary: "#DDF2D8",
  onBrandTertiary: "#0B5E2A",

  accent: "#F5B800", // promo yellow: discounts, highlights
  onAccent: "#2A2100",
  accentSoft: "#FFF4CC",
  onAccentSoft: "#6B5000",

  success: "#15803D",
  onSuccess: "#FFFFFF",
  warning: "#B45309",
  onWarning: "#FFFFFF",
  error: "#B91C1C",
  onError: "#FFFFFF",
  info: "#1D4ED8",
  onInfo: "#FFFFFF",

  border: "#DCE7D8",
  borderStrong: "#B9CFB2",
  divider: "#E6EEE3",
};

export type ThemeColors = typeof light;

export const defaultScheme = "light" satisfies ColorScheme;

export const themes: { light: ThemeColors; dark?: ThemeColors } = { light };

export const colors = light;

export function setColorScheme(scheme: ColorScheme | null) {
  Appearance.setColorScheme?.(scheme ?? "unspecified");
}

setColorScheme?.(themes.dark ? null : defaultScheme);

export function useTheme(): { scheme: ColorScheme; colors: ThemeColors } {
  const system = useColorScheme();
  const scheme: ColorScheme = (system === "light" || system === "dark") && themes[system] ? system : defaultScheme;
  return { scheme, colors: themes[scheme] ?? themes.light };
}

export function makeStyles<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(
  factory: (colors: ThemeColors) => T & StyleSheet.NamedStyles<any>,
): () => T {
  return function useStyles(): T {
    const { colors } = useTheme();
    return useMemo(() => StyleSheet.create(factory(colors)), [colors]);
  };
}
