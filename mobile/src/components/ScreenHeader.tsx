import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, Path, Pattern, Rect } from "react-native-svg";

import { useI18n } from "../i18n";
import { appStyles, COLORS } from "../styles";
import { Icon } from "./Icon";

/** The tiled wall of a professional kitchen, barely visible on the navy. */
export function TileWall() {
  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: "none" }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="tiles" width={64} height={64} patternUnits="userSpaceOnUse">
            <Path d="M0 .5h64M0 32.5h64M.5 0v32M32.5 32v32" stroke="#ffffff" strokeOpacity={0.09} strokeWidth={1.5} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#tiles)" />
      </Svg>
    </View>
  );
}

type Props = {
  title: string;
  subtitle?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Shown on the band, under the title. */
  children?: React.ReactNode;
};

/** Top of every screen: what it is, a word on how to use it, and the reload always in the same place. */
export function ScreenHeader({ title, subtitle, onRefresh, refreshing = false, children }: Props) {
  const { t } = useI18n();
  return (
    <View style={appStyles.header}>
      <TileWall />
      <View style={appStyles.headerRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={appStyles.headerTitle}>
            {title}
          </Text>
          {subtitle ? <Text style={appStyles.headerSubtitle}>{subtitle}</Text> : null}
        </View>
        {onRefresh ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={refreshing ? t("today.refreshing") : t("today.refresh")}
            style={({ pressed }) => [appStyles.topBarButton, pressed ? appStyles.tabButtonPressed : undefined]}
            onPress={onRefresh}
            disabled={refreshing}
          >
            {refreshing ? <ActivityIndicator color={COLORS.onPrimary} /> : <Icon name="refresh" color={COLORS.onPrimary} />}
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}
