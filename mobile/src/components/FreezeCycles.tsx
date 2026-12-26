import React, { useCallback, useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { endFreezeCycle, fetchOpenFreezeCycles } from "../api";
import { useI18n } from "../i18n";
import { KitchenCancelled } from "../kitchen";
import { appStyles, COLORS } from "../styles";
import { FreezeCycle, FreezeLimits } from "../types";

type Props = {
  token: string;
  siteCode: string;
  setError: (value: string) => void;
  /** Changes when a label was printed: a new FREEZE label opens a cycle. */
  refreshKey: number;
};

const pad = (n: number) => String(n).padStart(2, "0");
function momentText(iso: string) {
  const date = new Date(iso);
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Freezing cycles still open (blast chiller): the cook ends each one with the core temperature read by hand.
 * Out of the limits of the food safety plan, the server opens a non-conformity.
 */
export function FreezeCycles({ token, siteCode, setError, refreshKey }: Props) {
  const { t } = useI18n();
  const [cycles, setCycles] = useState<FreezeCycle[]>([]);
  const [limits, setLimits] = useState<FreezeLimits | null>(null);
  const [temperatures, setTemperatures] = useState<Record<string, string>>({});
  const [actions, setActions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const body = await fetchOpenFreezeCycles(token, siteCode);
      setCycles(body.results);
      setLimits(body.limits);
    } catch {
      // offline: nothing to show, the cycles stay open on the server
    }
  }, [token, siteCode]);

  useEffect(() => {
    if (token) void load();
  }, [token, load, refreshKey]);

  async function end(cycle: FreezeCycle) {
    setBusy(cycle.id);
    setError("");
    try {
      const result = await endFreezeCycle({ token, siteCode, jobId: cycle.id, coreTempC: temperatures[cycle.id] ?? "", immediateAction: actions[cycle.id] });
      setMessage(
        result.freeze?.status === "ok"
          ? t("freeze.ended_ok", { name: cycle.label_name, minutes: result.freeze?.minutes ?? 0 })
          : t("freeze.ended_out", { name: cycle.label_name }),
      );
      await load();
    } catch (e) {
      if (e instanceof KitchenCancelled) return;
      setError(e instanceof Error ? e.message : t("freeze.save_error"));
    } finally {
      setBusy("");
    }
  }

  if (!cycles.length && !message) return null;
  return (
    <View style={appStyles.card}>
      <Text style={appStyles.sectionTitle}>{t("freeze.title")}</Text>
      {limits ? <Text style={appStyles.listMeta}>{t("freeze.limits", { temp: limits.core_temp_max_c ?? "—" })}</Text> : null}
      {message ? <Text style={appStyles.success}>{message}</Text> : null}
      {cycles.map((cycle) => {
        const value = temperatures[cycle.id] ?? "";
        const above = limits?.core_temp_max_c != null && value !== "" && Number(value.replace(",", ".")) > limits.core_temp_max_c;
        return (
          <View key={cycle.id} style={[appStyles.draftRow, { gap: 8 }]}>
            <Text style={appStyles.listTitle}>{cycle.label_name}</Text>
            <Text style={appStyles.listMeta}>
              {[cycle.lot_code, t("freeze.started", { when: momentText(cycle.freeze?.cycle_start ?? cycle.produced_at) })].filter(Boolean).join(" · ")}
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput
                style={[appStyles.input, { flex: 1, minWidth: 0 }]}
                value={value}
                onChangeText={(text) => setTemperatures({ ...temperatures, [cycle.id]: text })}
                placeholder={t("freeze.core_temp")}
                placeholderTextColor={COLORS.placeholder}
                keyboardType="numbers-and-punctuation"
              />
              <Pressable
                style={({ pressed }) => [appStyles.tabButton, pressed ? appStyles.tabButtonPressed : undefined, busy === cycle.id || !value ? appStyles.disabled : undefined]}
                onPress={() => void end(cycle)}
                disabled={busy === cycle.id || !value}
              >
                <Text style={appStyles.tabText}>{t("freeze.end")}</Text>
              </Pressable>
            </View>
            {above ? (
              <TextInput
                style={appStyles.input}
                value={actions[cycle.id] ?? ""}
                onChangeText={(text) => setActions({ ...actions, [cycle.id]: text })}
                placeholder={t("freeze.immediate_action")}
                placeholderTextColor={COLORS.placeholder}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
