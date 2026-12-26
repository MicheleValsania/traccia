import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";
import { Icon } from "./Icon";

type Props = {
  username: string;
  setUsername: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  token: string;
  remember: boolean;
  setRemember: (value: boolean) => void;
  onLogin: () => void;
  error?: string;
};

export function AuthCard(props: Props) {
  const { t } = useI18n();
  return (
    <View style={appStyles.authCard}>
      <Text style={appStyles.sectionTitle}>{t("auth.title")}</Text>
      <TextInput
        style={appStyles.input}
        value={props.username}
        onChangeText={props.setUsername}
        autoCapitalize="none"
        placeholder={t("auth.username")}
        placeholderTextColor={COLORS.placeholder}
      />
      <TextInput
        style={appStyles.input}
        value={props.password}
        onChangeText={props.setPassword}
        secureTextEntry
        placeholder={t("auth.password")}
        placeholderTextColor={COLORS.placeholder}
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: props.remember }}
        style={appStyles.authRememberRow}
        onPress={() => props.setRemember(!props.remember)}
      >
        <View style={[appStyles.checkbox, props.remember ? appStyles.checkboxChecked : undefined]}>
          {props.remember ? <Icon name="check" size={22} color={COLORS.onPrimary} weight={3} /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={appStyles.listTitle}>{t("auth.remember")}</Text>
          <Text style={appStyles.listMeta}>{t("auth.remember_hint")}</Text>
        </View>
      </Pressable>
      {props.error ? (
        <View accessibilityRole="alert" style={appStyles.boxLate}>
          <Text style={appStyles.error}>{props.error}</Text>
        </View>
      ) : null}
      <Pressable style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined]} onPress={props.onLogin}>
        <Text style={appStyles.buttonText}>{props.token ? t("auth.refresh_token") : t("auth.login_token")}</Text>
      </Pressable>
    </View>
  );
}
