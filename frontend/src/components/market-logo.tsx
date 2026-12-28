import { Image, Text, View } from "react-native";

import { MARKET_LOGOS } from "@/src/market-logos-data";

// Logotipos reais das redes (data URIs em market-logos-data.ts, gerados dos
// arquivos oficiais; Assaí, Bahamas e Mineirão enviados pelo Rafael).

// Cores da marca: usadas no selo de iniciais quando um mercado novo ainda
// não tem logotipo empacotado.
const BRAND: Record<string, { initials: string; color: string }> = {
  "Bahamas Supermercados": { initials: "Ba", color: "#E3262E" },
  Bretas: { initials: "Br", color: "#F28C00" },
  "Supermercados BH": { initials: "BH", color: "#0057B8" },
  "Mineirão Atacarejo": { initials: "M", color: "#0B7A3B" },
  "Assaí Atacadista": { initials: "A", color: "#1F3A93" },
  "Carrefour Hipermercado": { initials: "C", color: "#0E5AA7" },
  "Pais & Filhos Supermercados": { initials: "P&F", color: "#D62E2E" },
  "Mart Minas": { initials: "MM", color: "#E86A10" },
  "Bramil Supermercados": { initials: "Br", color: "#1B2A6B" },
  "Royal Supermercados": { initials: "R", color: "#E30613" },
};

function fallbackBrand(name: string): { initials: string; color: string } {
  const words = name.replace(/[^A-Za-zÀ-ÿ ]/g, "").split(/\s+/).filter(Boolean);
  const initials = (words[0]?.[0] ?? "?") + (words[1]?.[0] ?? "");
  return { initials: initials.toUpperCase(), color: "#607D6B" };
}

export function MarketLogo({
  name,
  color,
  size = 36,
}: {
  name: string;
  color?: string | null;
  size?: number;
}) {
  const logo = MARKET_LOGOS[name];
  if (logo) {
    return (
      <View
        testID={`market-logo-${name}`}
        style={{
          height: size,
          width: size * 1.55,
          borderRadius: Math.max(6, size * 0.22),
          backgroundColor: "#FFFFFF",
          borderWidth: 1,
          borderColor: "rgba(0,0,0,0.08)",
          alignItems: "center",
          justifyContent: "center",
          padding: 3,
          overflow: "hidden",
        }}
      >
        <Image source={{ uri: logo }} style={{ width: "100%", height: "100%" }} resizeMode="contain" />
      </View>
    );
  }
  const brand = BRAND[name] ?? fallbackBrand(name);
  const fontSize = size * (brand.initials.length > 2 ? 0.28 : 0.36);
  return (
    <View
      testID={`market-logo-${name}`}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        backgroundColor: color ?? brand.color,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize }}>{brand.initials}</Text>
    </View>
  );
}
