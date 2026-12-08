import { Image, View } from "react-native";

import { Ionicons } from "@/src/components/ui";

// Visual do produto estilo Listonic: foto real quando o produto tem
// (importado da Open Food Facts) e, na falta, um selo genérico colorido
// por categoria — com ajustes finos por palavra-chave (cerveja, vinho, café).

type Visual = { icon: string; bg: string; fg: string };

const BY_CATEGORY: Record<string, Visual> = {
  Mercearia: { icon: "basket", bg: "#FDEBD0", fg: "#B96A00" },
  "Laticínios": { icon: "egg", bg: "#FEF3C7", fg: "#A16207" },
  Carnes: { icon: "restaurant", bg: "#FDE2E2", fg: "#B91C1C" },
  Hortifruti: { icon: "leaf", bg: "#DCFCE7", fg: "#15803D" },
  Padaria: { icon: "cafe", bg: "#F5E6CC", fg: "#92600A" },
  Bebidas: { icon: "beer", bg: "#E0E7FF", fg: "#3730A3" },
  Congelados: { icon: "snow", bg: "#E0F2FE", fg: "#0369A1" },
  Limpeza: { icon: "sparkles", bg: "#FCE7F3", fg: "#BE185D" },
  Higiene: { icon: "water", bg: "#CFFAFE", fg: "#0E7490" },
  "Bebê": { icon: "happy", bg: "#FEF9C3", fg: "#A16207" },
  Pet: { icon: "paw", bg: "#FFEDD5", fg: "#C2410C" },
};

const FALLBACK: Visual = { icon: "cart", bg: "#E5E7EB", fg: "#4B5563" };

const BY_KEYWORD: [string, Partial<Visual>][] = [
  ["cerveja", { icon: "beer" }],
  ["vinho", { icon: "wine" }],
  ["whisky", { icon: "wine" }],
  ["vodka", { icon: "wine" }],
  ["café", { icon: "cafe" }],
  ["cafe", { icon: "cafe" }],
  ["peixe", { icon: "fish" }],
  ["tilápia", { icon: "fish" }],
  ["salmão", { icon: "fish" }],
  ["pizza", { icon: "pizza" }],
  ["sorvete", { icon: "ice-cream" }],
  ["picolé", { icon: "ice-cream" }],
];

export function visualFor(name: string, category: string): Visual {
  const base = BY_CATEGORY[category] ?? FALLBACK;
  const n = (name || "").toLowerCase();
  for (const [kw, patch] of BY_KEYWORD) {
    if (n.includes(kw)) return { ...base, ...patch };
  }
  return base;
}

export function ProductVisual({
  name = "",
  category = "",
  imageUrl = "",
  size = 46,
}: {
  name?: string;
  category?: string;
  imageUrl?: string;
  size?: number;
}) {
  if (imageUrl) {
    return (
      <Image
        source={{ uri: imageUrl }}
        style={{ width: size, height: size, borderRadius: 12, backgroundColor: "#FFFFFF" }}
        resizeMode="contain"
      />
    );
  }
  const v = visualFor(name, category);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        backgroundColor: v.bg,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons name={v.icon as any} size={Math.round(size * 0.55)} color={v.fg} />
    </View>
  );
}
