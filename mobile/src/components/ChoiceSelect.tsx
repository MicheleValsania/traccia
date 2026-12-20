import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { appStyles } from "../styles";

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
        <Text style={styles.caret}>▾</Text>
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
  fieldText: { flex: 1, fontSize: 17, fontWeight: "600", color: "#1a3f3b" },
  placeholder: { color: "#8aa29e", fontWeight: "400" },
  caret: { fontSize: 18, color: "#1b8f89", marginLeft: 8 },
  backdrop: { flex: 1, backgroundColor: "rgba(15, 22, 24, 0.55)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#ffffff", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 12, maxHeight: "80%" },
  title: { fontSize: 20, fontWeight: "700", color: "#1a3f3b", textAlign: "center" },
  list: { maxHeight: 460 },
  listContent: { gap: 8 },
  option: { borderWidth: 1.5, borderColor: "#d4dfd8", borderRadius: 14, paddingVertical: 16, paddingHorizontal: 16, backgroundColor: "#f5f7f5" },
  optionActive: { borderColor: "#1b8f89", backgroundColor: "#e6f2f0" },
  optionText: { fontSize: 18, color: "#1a3f3b" },
  optionTextActive: { fontWeight: "700" },
  group: { fontSize: 13, fontWeight: "700", color: "#5a7370", textTransform: "uppercase", marginTop: 8 },
  pressed: { backgroundColor: "#e6f2f0" },
  cancel: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 24 },
  cancelText: { color: "#5a7370", fontSize: 16 },
});
