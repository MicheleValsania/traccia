import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { appStyles, COLORS } from "../styles";
import { Icon } from "./Icon";

/** ``group``: options with the same group are listed under one heading (in the order given). */
type Option = { value: string; label: string; group?: string };

type Props = {
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  /** Title of the list that opens (e.g. "Zone"). */
  title: string;
  placeholder?: string;
  cancelLabel: string;
};

/**
 * Compact drop-down: one field showing the current choice; a tap opens the list from the bottom of the
 * screen. Takes one line instead of a button per option (a site can have many zones).
 */
export function ChoiceSelect({ value, options, onChange, title, placeholder, cancelLabel }: Props) {
  const [open, setOpen] = React.useState(false);
  const current = options.find((option) => option.value === value);

  return (
    <>
      <Pressable
        style={({ pressed }) => [appStyles.input, styles.field, pressed ? styles.pressed : undefined]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={title}
      >
        <Text style={[styles.fieldText, current ? undefined : styles.placeholder]} numberOfLines={1}>
          {current?.label ?? placeholder ?? ""}
        </Text>
        <Icon name="down" size={20} />
      </Pressable>
      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View style={styles.sheet}>
            <Text style={styles.title}>{title}</Text>
            <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
              {options.map((option, index) => (
                <React.Fragment key={option.value}>
                  {option.group && option.group !== options[index - 1]?.group ? <Text style={styles.group}>{option.group}</Text> : null}
                  <Pressable
                    style={({ pressed }) => [styles.option, option.value === value ? styles.optionActive : undefined, pressed ? styles.pressed : undefined]}
                    onPress={() => {
                      setOpen(false);
                      onChange(option.value);
                    }}
                  >
                    <Text style={[styles.optionText, option.value === value ? styles.optionTextActive : undefined]}>{option.label}</Text>
                  </Pressable>
                </React.Fragment>
              ))}
            </ScrollView>
            <Pressable style={styles.cancel} onPress={() => setOpen(false)}>
              <Text style={styles.cancelText}>{cancelLabel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  fieldText: { flex: 1, fontSize: 17, fontWeight: "600", color: COLORS.text },
  placeholder: { color: COLORS.placeholder, fontWeight: "400" },
  backdrop: { flex: 1, backgroundColor: "rgba(9, 22, 41, 0.6)", justifyContent: "flex-end" },
  sheet: { backgroundColor: COLORS.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 12, maxHeight: "80%" },
  title: { fontSize: 20, fontWeight: "700", color: COLORS.text, textAlign: "center" },
  list: { maxHeight: 460 },
  listContent: { gap: 8 },
  option: { borderWidth: 1.5, borderColor: COLORS.borderSoft, borderRadius: 14, paddingVertical: 16, paddingHorizontal: 16, backgroundColor: COLORS.surface },
  optionActive: { borderColor: COLORS.primary, backgroundColor: COLORS.primarySoft },
  optionText: { fontSize: 18, color: COLORS.text },
  optionTextActive: { fontWeight: "700" },
  group: { fontSize: 15, fontWeight: "700", color: COLORS.textMuted, marginTop: 8 },
  pressed: { backgroundColor: COLORS.primarySoft },
  cancel: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 24 },
  cancelText: { color: COLORS.textMuted, fontSize: 16 },
});
