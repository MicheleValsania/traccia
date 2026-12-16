import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { fetchKitchenPeople, identifyKitchenPerson, KitchenPeopleResponse } from "../api";
import { useI18n } from "../i18n";
import { KitchenPerson, registerPersonPrompt } from "../kitchen";

type Person = KitchenPeopleResponse["people"][number];
type Resolver = (person: KitchenPerson | null) => void;

const PIN_LENGTH = 4;
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];

/**
 * "Who are you?" screen of the shared kitchen phone: shown when a change needs a signature and nobody is
 * selected. Big names and a big keypad, usable with wet or gloved hands.
 */
export function KitchenPersonGate({ deviceToken }: { deviceToken: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(false);
  const [chosen, setChosen] = useState<Person | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resolverRef = useRef<Resolver | null>(null);
  const tokenRef = useRef(deviceToken);
  tokenRef.current = deviceToken;

  useEffect(() => {
    registerPersonPrompt(
      () =>
        new Promise<KitchenPerson | null>((resolve) => {
          resolverRef.current = resolve;
          setChosen(null);
          setPin("");
          setError("");
          setOpen(true);
          setLoading(true);
          fetchKitchenPeople(tokenRef.current)
            .then((body) => setPeople(body.people))
            .catch((e: unknown) => setError(e instanceof Error ? e.message : t("kitchen.error.people_failed")))
            .finally(() => setLoading(false));
        }),
    );
    return () => registerPersonPrompt(null);
  }, [t]);

  const finish = (person: KitchenPerson | null) => {
    setOpen(false);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(person);
  };

  const submit = async (fullPin: string) => {
    if (!chosen) return;
    setBusy(true);
    setError("");
    try {
      const result = await identifyKitchenPerson(tokenRef.current, chosen.id, fullPin);
      finish({
        id: result.person.id,
        firstName: result.person.first_name,
        lastName: result.person.last_name,
        token: result.token,
        expiresAt: Date.now() + result.expiresIn * 1000,
      });
    } catch (e) {
      setPin("");
      setError(e instanceof Error ? e.message : t("kitchen.error.pin_invalid"));
    } finally {
      setBusy(false);
    }
  };

  const press = (key: string) => {
    if (busy || !key) return;
    if (key === "⌫") {
      setPin((value) => value.slice(0, -1));
      return;
    }
    const next = `${pin}${key}`.slice(0, PIN_LENGTH);
    setPin(next);
    if (next.length === PIN_LENGTH) void submit(next);
  };

  return (
    <Modal visible={open} animationType="slide" transparent onRequestClose={() => finish(null)}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {!chosen ? (
            <>
              <Text style={styles.title}>{t("kitchen.who")}</Text>
              <Text style={styles.hint}>{t("kitchen.who_hint")}</Text>
              {loading ? <ActivityIndicator color="#1b8f89" /> : null}
              {!loading && !people.length && !error ? <Text style={styles.hint}>{t("kitchen.no_people")}</Text> : null}
              <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
                {people.map((person) => (
                  <Pressable
                    key={person.id}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.person, pressed ? styles.pressed : undefined]}
                    onPress={() => {
                      setChosen(person);
                      setPin("");
                      setError("");
                    }}
                  >
                    <Text style={styles.personName}>{`${person.first_name} ${person.last_name}`.trim()}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          ) : (
            <>
              <Text style={styles.title}>{`${chosen.first_name} ${chosen.last_name}`.trim()}</Text>
              <Text style={styles.hint}>{t("kitchen.pin_hint")}</Text>
              <View style={styles.dots} accessibilityLabel={t("kitchen.pin_progress", { count: pin.length, total: PIN_LENGTH })}>
                {Array.from({ length: PIN_LENGTH }, (_, index) => (
                  <View key={index} style={[styles.dot, index < pin.length ? styles.dotFilled : undefined]} />
                ))}
              </View>
              <View style={styles.keypad}>
                {KEYS.map((key, index) => (
                  <Pressable
                    key={`${key}-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={key === "⌫" ? t("kitchen.erase") : key || undefined}
                    disabled={!key || busy}
                    style={({ pressed }) => [styles.key, !key ? styles.keyEmpty : undefined, pressed && key ? styles.pressed : undefined]}
                    onPress={() => press(key)}
                  >
                    <Text style={styles.keyText}>{key}</Text>
                  </Pressable>
                ))}
              </View>
              {busy ? <ActivityIndicator color="#1b8f89" /> : null}
              <Pressable style={styles.link} onPress={() => setChosen(null)}>
                <Text style={styles.linkText}>{t("kitchen.not_me")}</Text>
              </Pressable>
            </>
          )}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable style={styles.cancel} onPress={() => finish(null)}>
            <Text style={styles.cancelText}>{t("kitchen.cancel")}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15, 22, 24, 0.55)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 12,
    maxHeight: "92%",
  },
  title: { fontSize: 24, fontWeight: "700", color: "#1a3f3b", textAlign: "center" },
  hint: { fontSize: 15, color: "#5a7370", textAlign: "center" },
  list: { maxHeight: 420 },
  listContent: { gap: 10 },
  person: {
    borderWidth: 1.5,
    borderColor: "#d4dfd8",
    borderRadius: 14,
    paddingVertical: 18,
    paddingHorizontal: 16,
    backgroundColor: "#f5f7f5",
  },
  personName: { fontSize: 20, fontWeight: "600", color: "#1a3f3b", textAlign: "center" },
  pressed: { backgroundColor: "#e6f2f0" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 16, marginVertical: 6 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: "#1b8f89" },
  dotFilled: { backgroundColor: "#1b8f89" },
  keypad: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 12, alignSelf: "center", width: 300 },
  key: {
    width: 88,
    height: 68,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "#d4dfd8",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f5f7f5",
  },
  keyEmpty: { borderColor: "transparent", backgroundColor: "transparent" },
  keyText: { fontSize: 28, fontWeight: "600", color: "#1a3f3b" },
  link: { alignSelf: "center", padding: 8 },
  linkText: { color: "#1d6bb3", fontSize: 16, textDecorationLine: "underline" },
  error: { color: "#c72e42", fontSize: 15, textAlign: "center" },
  cancel: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 24 },
  cancelText: { color: "#5a7370", fontSize: 16 },
});
