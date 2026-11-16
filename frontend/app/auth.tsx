import { router } from "expo-router";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, Ionicons } from "@/src/components/ui";
import { useAuth } from "@/src/auth";
import { makeStyles, useTheme } from "@/src/theme";

export default function AuthScreen() {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const { colors } = useTheme();
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    if (!email.trim() || !password || (mode === "register" && !name.trim())) {
      setError("Preencha todos os campos.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") await signIn(email.trim(), password);
      else await signUp(name.trim(), email.trim(), password);
      router.replace("/(tabs)/home");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAwareScrollView
      style={styles.root}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }]}
      keyboardShouldPersistTaps="handled"
      bottomOffset={24}
    >
      <View style={styles.logoRow}>
        <View style={styles.logoIcon}>
          <Ionicons name="cart" size={34} color={colors.onBrandPrimary} />
          <View style={styles.logoPct}>
            <Text style={styles.logoPctText}>%</Text>
          </View>
        </View>
        <View>
          <Text style={styles.logo1}>Compra</Text>
          <Text style={styles.logo2}>Inteligente</Text>
        </View>
      </View>
      <Text style={styles.tagline}>
        Sua lista de compras pelo <Text style={styles.taglineStrong}>menor preço!</Text>
      </Text>
      <View style={styles.underline} />

      <View style={styles.card}>
        <View style={styles.tabs}>
          {(["login", "register"] as const).map((m) => (
            <Pressable
              key={m}
              testID={`auth-tab-${m}`}
              onPress={() => setMode(m)}
              style={[styles.tab, mode === m && styles.tabActive]}
            >
              <Text style={[styles.tabText, mode === m && styles.tabTextActive]}>{m === "login" ? "Entrar" : "Criar conta"}</Text>
            </Pressable>
          ))}
        </View>
        {mode === "register" && (
          <TextInput
            testID="auth-name-input"
            style={styles.input}
            placeholder="Seu nome"
            placeholderTextColor={colors.muted}
            value={name}
            onChangeText={setName}
            autoComplete="name"
          />
        )}
        <TextInput
          testID="auth-email-input"
          style={styles.input}
          placeholder="E-mail"
          placeholderTextColor={colors.muted}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          autoComplete="email"
        />
        <TextInput
          testID="auth-password-input"
          style={styles.input}
          placeholder="Senha (mín. 6 caracteres)"
          placeholderTextColor={colors.muted}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        {error ? (
          <Text testID="auth-error-text" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <Button testID="auth-submit-button" title={mode === "login" ? "Entrar" : "Criar conta"} onPress={submit} loading={busy} />
      </View>

      <View style={styles.pill}>
        <Ionicons name="location" size={18} color={colors.brandPrimary} />
        <Text style={styles.pillText}>Juiz de Fora - MG</Text>
        <View style={styles.sep} />
        <Text style={styles.pillMuted}>Versão MVP</Text>
      </View>
    </KeyboardAwareScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  content: { paddingHorizontal: 24, gap: 16, flexGrow: 1 },
  logoRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  logoIcon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: c.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  logoPct: {
    position: "absolute",
    right: -6,
    bottom: -6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: c.accent,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: c.surface,
  },
  logoPctText: { color: c.onAccent, fontWeight: "900", fontSize: 13 },
  logo1: { fontSize: 32, fontWeight: "900", color: c.brandPrimary, letterSpacing: -1, lineHeight: 34 },
  logo2: { fontSize: 32, fontWeight: "900", color: c.brandSecondary, letterSpacing: -1, lineHeight: 34, fontStyle: "italic" },
  tagline: { fontSize: 20, fontStyle: "italic", color: c.onSurface, marginTop: 8 },
  taglineStrong: { fontWeight: "900", color: c.brandPrimary },
  underline: { width: 140, height: 4, borderRadius: 2, backgroundColor: c.accent, alignSelf: "flex-end", marginTop: -8 },
  card: {
    backgroundColor: c.surfaceSecondary,
    borderRadius: 24,
    padding: 20,
    gap: 12,
    borderWidth: 1,
    borderColor: c.border,
    marginTop: 8,
  },
  tabs: { flexDirection: "row", backgroundColor: c.surfaceTertiary, borderRadius: 14, padding: 4, marginBottom: 4 },
  tab: { flex: 1, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: c.surfaceSecondary },
  tabText: { fontWeight: "700", color: c.muted },
  tabTextActive: { color: c.brandPrimary },
  input: {
    height: 52,
    borderRadius: 14,
    backgroundColor: c.surfaceTertiary,
    paddingHorizontal: 16,
    fontSize: 16,
    color: c.onSurface,
  },
  error: { color: c.error, fontWeight: "600" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    alignSelf: "center",
    backgroundColor: c.surfaceSecondary,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: c.border,
    marginTop: "auto",
  },
  pillText: { fontWeight: "800", color: c.onSurface },
  sep: { width: 1.5, height: 16, backgroundColor: c.borderStrong },
  pillMuted: { fontStyle: "italic", color: c.muted },
}));
