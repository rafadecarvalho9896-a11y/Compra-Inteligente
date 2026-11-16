import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { authHeaders, BASE, money } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Badge, Button, Chips, Ionicons } from "@/src/components/ui";
import { useApi } from "@/src/hooks";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";
import { uploadForm } from "@/src/utils/upload";

type Market = { id: string; name: string; region: string };
type Extracted = { product_id: string; name: string; price: number; confidence: number; needs_review: boolean };

export default function FlyerUpload() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const markets = useApi<Market[]>("/supermarkets");
  const [market, setMarket] = useState<string | null>(null);
  const [days, setDays] = useState<string | null>("7");
  const [asset, setAsset] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Extracted[] | null>(null);
  const [camBlocked, setCamBlocked] = useState(false);
  const [camExplain, setCamExplain] = useState(false);

  const pickGallery = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (!r.canceled) {
      setAsset(r.assets[0]);
      setResult(null);
    }
  };

  const openCamera = async () => {
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (!r.canceled) {
      setAsset(r.assets[0]);
      setResult(null);
    }
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.getCameraPermissionsAsync();
    if (perm.granted) return openCamera();
    if (!perm.canAskAgain) return setCamBlocked(true);
    setCamExplain(true);
  };

  const requestCamera = async () => {
    setCamExplain(false);
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (perm.granted) return openCamera();
    if (!perm.canAskAgain) setCamBlocked(true);
    else toast("Sem a câmera, você ainda pode escolher uma foto da galeria.", "error");
  };

  const send = async () => {
    if (!market || !asset) return;
    setBusy(true);
    try {
      const res = await uploadForm(`${BASE}/flyers/upload`, {
        fields: { supermarket_id: market, valid_days: days ?? "7" },
        files: { image: { uri: asset.uri, name: asset.fileName ?? "encarte.jpg", mimeType: asset.mimeType ?? "image/jpeg" } },
        headers: await authHeaders(),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail ?? "Falha ao processar encarte");
      setResult(body.products);
      qc.invalidateQueries();
      toast(`${body.products.length} produtos extraídos pela IA!`);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Enviar encarte" subtitle="A IA lê produtos, marcas, tamanhos e preços" back />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24, gap: 12 }}>
        <Text style={styles.label}>1. Supermercado</Text>
        <Chips
          options={(markets.data ?? []).map((m) => ({ label: m.name, value: m.id as string | null }))}
          value={market}
          onChange={setMarket}
          testIDPrefix="upload-market-chip"
        />
        <Text style={styles.label}>2. Validade das ofertas</Text>
        <Chips
          options={["3", "7", "15"].map((d) => ({ label: `${d} dias`, value: d as string | null }))}
          value={days}
          onChange={setDays}
          testIDPrefix="upload-days-chip"
        />
        <Text style={styles.label}>3. Foto do encarte</Text>
        <View style={styles.pad}>
          {asset ? (
            <Image source={{ uri: asset.uri }} style={styles.preview} contentFit="cover" testID="upload-preview-image" />
          ) : (
            <View style={styles.placeholder}>
              <Ionicons name="image-outline" size={40} color={colors.brandSecondary} />
              <Text style={styles.phText}>Use uma foto nítida, de frente e bem iluminada.</Text>
            </View>
          )}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button testID="upload-pick-gallery-button" title="Galeria" icon="images-outline" variant="secondary" onPress={pickGallery} />
            </View>
            <View style={{ flex: 1 }}>
              <Button testID="upload-take-photo-button" title="Câmera" icon="camera-outline" variant="secondary" onPress={takePhoto} />
            </View>
          </View>
          {camExplain && (
            <View style={styles.permBox} testID="camera-permission-explainer">
              <Text style={styles.permText}>Usamos a câmera só para fotografar encartes e extrair os preços para você.</Text>
              <Button testID="camera-permission-continue-button" title="Permitir câmera" onPress={requestCamera} />
            </View>
          )}
          {camBlocked && (
            <View style={styles.permBox} testID="camera-permission-blocked">
              <Text style={styles.permText}>O acesso à câmera está bloqueado. Ative nas configurações ou use a galeria.</Text>
              <Button testID="open-settings-button" title="Abrir configurações" variant="ghost" onPress={() => Linking.openSettings()} />
            </View>
          )}
          <Button
            testID="upload-submit-button"
            title={busy ? "Lendo encarte com IA..." : "Extrair produtos com IA"}
            icon="sparkles"
            onPress={send}
            loading={busy}
            disabled={!market || !asset}
          />
          {busy && <Text style={styles.phText}>Isso pode levar até 1 minuto.</Text>}
        </View>

        {result && (
          <View style={[styles.pad, { gap: 8 }]} testID="upload-result">
            <Text style={styles.label2}>{result.length} produtos encontrados</Text>
            {result.map((p, i) => (
              <View key={`${p.product_id}-${i}`} style={styles.row}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.name} numberOfLines={2}>
                    {p.name}
                  </Text>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Badge text={`${Math.round(p.confidence * 100)}% CONFIANÇA`} tone={p.needs_review ? "warning" : "brand"} />
                    {p.needs_review && <Badge text="REVISAR" tone="warning" />}
                  </View>
                </View>
                <Text style={styles.price}>{money(p.price)}</Text>
              </View>
            ))}
            <Button testID="upload-done-button" title="Concluir" onPress={() => router.back()} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  label: { fontSize: 16, fontWeight: "900", color: c.onSurface, paddingHorizontal: 16, marginBottom: -8 },
  label2: { fontSize: 18, fontWeight: "900", color: c.onSurface },
  pad: { paddingHorizontal: 16, gap: 12 },
  preview: { width: "100%", height: 260, borderRadius: 20, backgroundColor: c.surfaceTertiary },
  placeholder: {
    height: 180,
    borderRadius: 20,
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 16,
  },
  phText: { color: c.muted, textAlign: "center", fontSize: 13 },
  permBox: { backgroundColor: c.accentSoft, borderRadius: 16, padding: 14, gap: 10 },
  permText: { color: c.onAccentSoft, fontSize: 14 },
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
  name: { fontWeight: "700", color: c.onSurface },
  price: { fontWeight: "900", fontSize: 16, color: c.brandSecondary },
}));
