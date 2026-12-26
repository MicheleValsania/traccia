import React, { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { reportNonConformity } from "../api";
import { readableError } from "../format";
import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";

const REASONS = ["product_missing", "equipment_broken", "no_time", "other"] as const;
type Reason = (typeof REASONS)[number];

type Props = {
  token: string;
  siteCode: string;
  title: string;
  scheduleId?: string;
  onDone: (message: string) => void;
  onCancel: () => void;
};

/**
 * "Something went wrong" on the phone: one tap for the usual reasons, a few words if needed, and what was
 * done on the spot. It becomes a non-conformity the chef closes from CookOps; the task itself stays to do.
 */
export function ReportProblem({ token, siteCode, title, scheduleId, onDone, onCancel }: Props) {
  const { t } = useI18n();
  const [reason, setReason] = useState<Reason | null>(null);
  const [details, setDetails] = useState("");
  const [action, setAction] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const ready = Boolean(reason) && (reason !== "other" || details.trim().length > 0);

  async function send() {
    if (!reason || !ready) return;
    setSaving(true);
    setError("");
    try {
      const description = [t(`problem.reason.${reason}`), details.trim()].filter(Boolean).join(" — ");
      await reportNonConformity(token, {
        siteCode,
        source: "cleaning",
        title,
        description,
        immediateAction: action.trim(),
        scheduleId,
      });
      onDone(t("problem.sent"));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("problem.error"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={{ gap: 10, paddingVertical: 8 }}>
      <Text style={appStyles.listTitle}>{t("problem.title")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {REASONS.map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected: reason === key }}
            style={({ pressed }) => [
              appStyles.tabButton,
              reason === key ? appStyles.tabButtonActive : undefined,
              pressed ? appStyles.tabButtonPressed : undefined,
            ]}
            onPress={() => setReason(key)}
          >
            <Text style={[appStyles.tabText, reason === key ? appStyles.tabTextActive : undefined]}>{t(`problem.reason.${key}`)}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        style={appStyles.input}
        value={details}
        onChangeText={setDetails}
        placeholder={reason === "other" ? t("problem.details_required") : t("problem.details")}
        placeholderTextColor={COLORS.placeholder}
        accessibilityLabel={t("problem.details")}
      />
      <TextInput
        style={appStyles.input}
        value={action}
        onChangeText={setAction}
        placeholder={t("problem.action")}
        placeholderTextColor={COLORS.placeholder}
        accessibilityLabel={t("problem.action")}
      />
      {error ? <Text style={appStyles.critical}>{readableError(error, t)}</Text> : null}
      <Pressable
        disabled={!ready || saving}
        style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined, !ready || saving ? appStyles.disabled : undefined]}
        onPress={() => void send()}
      >
        <Text style={appStyles.buttonText}>{saving ? "…" : t("problem.send")}</Text>
      </Pressable>
      <Pressable style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]} onPress={onCancel}>
        <Text style={appStyles.buttonSecondaryText}>{t("kitchen.cancel")}</Text>
      </Pressable>
    </View>
  );
}
