import * as ImagePicker from "expo-image-picker";
import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { ScreenHeader } from "@/src/components/screen-header";
import { Button, Ionicons } from "@/src/components/ui";
import { makeStyles, useTheme } from "@/src/theme";
import { useToast } from "@/src/toast";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export default function Profile() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const toast = useToast();
  const { user, signOut, refreshUser } = useAuth();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);

  useEffect(() => {
    if (user) {
      setName(user.name ?? "");
      setPhone(user.phone ?? "");
      setCity(user.city ?? "");
    }
  }, [user]);

  const savePhoto = async (avatar: string) => {
    setPhotoBusy(true);
    try {
      await api("/auth/me", { method: "PATCH", body: { avatar } });
      await refreshUser();
      toast(avatar ? "Foto de perfil atualizada" : "Foto removida");
    } catch (e: any) {
      toast(e.message ?? "Não foi possível salvar a foto", "error");
    } finally {
      setPhotoBusy(false);
    }
  };

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      toast("Permita o acesso às fotos para trocar a foto de perfil", "error");
      return;
    }
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
    });
    if (r.canceled || !r.assets?.[0]) return;
    const asset = r.assets[0];
    if (!asset.base64) {
      toast("Não foi possível ler a imagem escolhida", "error");
      return;
    }
    const mime = asset.mimeType ?? "image/jpeg";
    await savePhoto(`data:${mime};base64,${asset.base64}`);
  };

  const save = async () => {
    if (!name.trim()) return toast("Informe seu nome", "error");
    setSaving(true);
    try {
      await api("/auth/me", {
        method: "PATCH",
        body: { name: name.trim(), phone: phone.trim(), city: city.trim() },
      });
      await refreshUser();
      toast("Perfil atualizado");
    } catch (e: any) {
      toast(e.message ?? "Não foi possível salvar", "error");
    } finally {
      setSaving(false);
    }
  };

  if (!user) return null;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Meu perfil" subtitle="Suas informações e foto" back />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 32, gap: 14 }}>
        <View style={styles.avatarWrap}>
          {user.avatar ? (
            <Image source={{ uri: user.avatar }} style={styles.avatar} testID="profile-avatar-image" />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]} testID="profile-avatar-initials">
              <Text style={styles.avatarText}>{initials(user.name)}</Text>
            </View>
          )}
          <Pressable testID="profile-photo-button" onPress={pickPhoto} disabled={photoBusy} style={styles.cameraBtn} hitSlop={6}>
            <Ionicons name="camera" size={18} color={colors.onBrandPrimary} />
          </Pressable>
        </View>
        <View style={styles.photoActions}>
          <Pressable testID="profile-photo-change" onPress={pickPhoto} disabled={photoBusy}>
            <Text style={styles.linkText}>{user.avatar ? "Trocar foto" : "Adicionar foto"}</Text>
          </Pressable>
          {user.avatar ? (
            <Pressable testID="profile-photo-remove" onPress={() => savePhoto("")} disabled={photoBusy}>
              <Text style={[styles.linkText, { color: colors.warning }]}>Remover foto</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>Nome</Text>
          <TextInput
            testID="profile-name-input"
            value={name}
            onChangeText={setName}
            placeholder="Seu nome"
            placeholderTextColor={colors.muted}
            style={styles.input}
            autoCapitalize="words"
            returnKeyType="next"
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>E-mail</Text>
          <TextInput value={user.email} editable={false} style={[styles.input, styles.inputDisabled]} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Telefone</Text>
          <TextInput
            testID="profile-phone-input"
            value={phone}
            onChangeText={setPhone}
            placeholder="(32) 99999-9999"
            placeholderTextColor={colors.muted}
            style={styles.input}
            keyboardType="phone-pad"
            returnKeyType="next"
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Cidade</Text>
          <TextInput
            testID="profile-city-input"
            value={city}
            onChangeText={setCity}
            placeholder="Juiz de Fora - MG"
            placeholderTextColor={colors.muted}
            style={styles.input}
            autoCapitalize="words"
            returnKeyType="done"
            onSubmitEditing={save}
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>Bairro de referência</Text>
          <TextInput value={user.region} editable={false} style={[styles.input, styles.inputDisabled]} />
          <Text style={styles.hint}>Usado como filtro inicial na comparação de preços. Você pode trocar o bairro na aba Comparar.</Text>
        </View>

        <Button testID="profile-save-button" title="Salvar alterações" icon="checkmark" onPress={save} loading={saving} />
        <Button testID="profile-logout-button" title="Sair da conta" icon="log-out-outline" variant="ghost" onPress={signOut} />
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  avatarWrap: { alignSelf: "center", marginTop: 8 },
  avatar: { width: 112, height: 112, borderRadius: 56 },
  avatarFallback: { backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
  avatarText: { color: c.onBrandPrimary, fontSize: 40, fontWeight: "800" },
  cameraBtn: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.brandSecondary,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: c.surface,
  },
  photoActions: { flexDirection: "row", justifyContent: "center", gap: 24 },
  linkText: { fontSize: 14, fontWeight: "700", color: c.brandPrimary },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: "700", color: c.onSurfaceSecondary },
  input: {
    height: 48,
    borderRadius: 12,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 12,
    color: c.onSurface,
    fontSize: 15,
  },
  inputDisabled: { color: c.muted, backgroundColor: c.surfaceTertiary },
  hint: { fontSize: 12, color: c.muted },
}));
