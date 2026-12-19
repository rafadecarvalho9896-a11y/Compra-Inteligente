import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useActiveListId } from "@/src/active-list";
import { api, invalidateListQueries } from "@/src/api";
import { ScreenHeader } from "@/src/components/screen-header";
import { Button } from "@/src/components/ui";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

type Ext = { name: string; brand: string; size: string; barcode: string };
type P = { id: string; name: string };

export default function BarcodeScreen() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const activeListId = useActiveListId();
  const [permission, requestPermission] = useCameraPermissions();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanned, setScanned] = useState(false);

  const lookup = async (ean: string) => {
    const digits = ean.replace(/\D/g, "");
    if (digits.length < 8) {
      toast("Código muito curto — confira os números", "error");
      setScanned(false);
      return;
    }
    setBusy(true);
    try {
      const ext = await api<Ext>(`/products/by-barcode/${digits}`);
      const p = await api<P>("/products", { method: "POST", body: { name: ext.name, brand: ext.brand, size: ext.size } });
      await api(activeListId ? `/list/items?list_id=${activeListId}` : "/list/items", {
        method: "POST",
        body: { product_id: p.id, quantity: 1 },
      });
      invalidateListQueries(qc);
      toast(`${p.name} adicionado à lista`);
      router.back();
    } catch (e: any) {
      toast(e.message ?? "Produto não encontrado para este código", "error");
      setScanned(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader title="Código de barras" subtitle="Aponte para o código ou digite os números" back />
      <View style={{ paddingHorizontal: 16, gap: 14, paddingBottom: insets.bottom + 16 }}>
        {permission?.granted ? (
          <View style={styles.cameraBox}>
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"] }}
              onBarcodeScanned={
                scanned || busy
                  ? undefined
                  : ({ data }) => {
                      setScanned(true);
                      lookup(data);
                    }
              }
            />
            <View style={styles.frame} pointerEvents="none" />
          </View>
        ) : (
          <View style={styles.permBox}>
            <Text style={styles.permText}>Para escanear com a câmera, preciso da sua permissão. Sem ela, dá para digitar os números do código logo abaixo.</Text>
            <Button testID="barcode-permission-button" title="Permitir câmera" icon="camera" onPress={requestPermission} />
          </View>
        )}

        <Text style={styles.label}>Digitar o código (números embaixo das barrinhas)</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TextInput
            testID="barcode-manual-input"
            value={code}
            onChangeText={setCode}
            placeholder="Ex.: 7891000100103"
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            style={styles.input}
            returnKeyType="search"
            onSubmitEditing={() => lookup(code)}
          />
          <Button testID="barcode-manual-button" title="Buscar" icon="search" onPress={() => lookup(code)} loading={busy} />
        </View>
        <Text style={styles.hint}>Achando o produto na base mundial, ele entra direto na sua lista.</Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  cameraBox: {
    height: 300,
    borderRadius: 20,
    overflow: "hidden",
    backgroundColor: "#000",
    position: "relative",
  },
  frame: {
    position: "absolute",
    left: "12%",
    right: "12%",
    top: "28%",
    bottom: "28%",
    borderWidth: 3,
    borderColor: c.accent,
    borderRadius: 16,
  },
  permBox: { backgroundColor: c.surfaceSecondary, borderRadius: 16, padding: 16, gap: 12, borderWidth: 1, borderColor: c.border },
  permText: { color: c.onSurface, fontSize: 14, lineHeight: 20 },
  label: { fontSize: 13, fontWeight: "800", color: c.onSurface },
  input: {
    flex: 1,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: c.onSurface,
  },
  hint: { color: c.muted, fontSize: 12 },
}));
