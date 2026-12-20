import AsyncStorage from "@react-native-async-storage/async-storage";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";
import { SvgXml } from "react-native-svg";

import { ApiStatusError, fetchMe, loginToken, pairKitchenPhone } from "./src/api";
import { chefsideLogoXml } from "./src/assets/chefsideLogoXml";
import { AuthCard } from "./src/components/AuthCard";
import { KitchenPersonGate } from "./src/components/KitchenPersonGate";
import { OilChecks } from "./src/components/OilChecks";
import { clearPerson, currentPerson, setKitchenMode, subscribeKitchen } from "./src/kitchen";
import { LANGUAGE_OPTIONS, I18nProvider, useI18n } from "./src/i18n";
import { CaptureScreen } from "./src/screens/CaptureScreen";
import { CleaningScreen } from "./src/screens/CleaningScreen";
import { LabelsScreen } from "./src/screens/LabelsScreen";
import { ReportsScreen } from "./src/screens/ReportsScreen";
import { TemperatureScreen } from "./src/screens/TemperatureScreen";
import { InventoryScreen } from "./src/screens/InventoryScreen";
import { TodayScreen } from "./src/screens/TodayScreen";
import { appStyles } from "./src/styles";
import { MeMembership, TabKey } from "./src/types";

const SITE_STORAGE_KEY = "traccia.site.code";
// Remembered session: only the CookOps token and the username, never the password.
const SESSION_STORAGE_KEY = "traccia.session.v1";

// kitchen: the token is the shared kitchen phone's (it reads; people sign their changes with a PIN).
type StoredSession = { token: string; username: string; kitchen?: boolean };

async function readStoredSession(): Promise<StoredSession | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    return typeof parsed.token === "string" && parsed.token
      ? { token: parsed.token, username: String(parsed.username ?? ""), kitchen: parsed.kitchen === true }
      : null;
  } catch {
    return null;
  }
}

function forgetStoredSession() {
  void AsyncStorage.removeItem(SESSION_STORAGE_KEY).catch(() => {
    // Nothing else to do: the session will be replaced at the next login.
  });
}

function AppShell() {
  const { language, setLanguage, t } = useI18n();
  // Daily work only; camera and settings live in the top bar.
  const tabs: Array<{ key: TabKey; icon: string; label: string }> = [
    { key: "dashboard", icon: "\u{1F37D}\uFE0F", label: t("tab.dashboard") },
    { key: "temperatures", icon: "\u{1F321}\uFE0F", label: t("tab.temperatures") },
    { key: "cleaning", icon: "\u{1F9FD}", label: t("tab.cleaning") },
    { key: "labels", icon: "\u{1F3F7}\uFE0F", label: t("tab.labels") },
    { key: "inventory", icon: "\u{1F4E6}", label: t("tab.inventory") },
  ];

  const [activeTab, setActiveTab] = useState<TabKey>("dashboard");
  // Label template chosen from the home screen (recent labels); the labels screen opens on it.
  const [labelPreset, setLabelPreset] = useState("");
  const [navHint, setNavHint] = useState("");
  const [siteCode, setSiteCode] = useState("");
  const [siteLoaded, setSiteLoaded] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [remember, setRemember] = useState(true);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [memberships, setMemberships] = useState<MeMembership[]>([]);
  const [kitchen, setKitchen] = useState(false);
  const [pairConfirm, setPairConfirm] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [, setKitchenTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
  }, []);

  // Re-render when the person signing on the kitchen phone changes (chosen, switched or timed out).
  useEffect(() => subscribeKitchen(() => setKitchenTick((value) => value + 1)), []);
  useEffect(() => {
    if (!kitchen) return undefined;
    const timer = setInterval(() => currentPerson(), 15000);
    return () => clearInterval(timer);
  }, [kitchen]);

  useEffect(() => {
    let cancelled = false;
    void AsyncStorage.getItem(SITE_STORAGE_KEY)
      .then((saved) => {
        if (!cancelled && saved) {
          setSiteCode(saved);
        }
      })
      .finally(() => {
        if (!cancelled) setSiteLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!siteLoaded || !siteCode) return;
    void AsyncStorage.setItem(SITE_STORAGE_KEY, siteCode).catch(() => {
      // Ignore persistence errors and keep the selected site in memory.
    });
  }, [siteCode, siteLoaded]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await readStoredSession();
      if (cancelled) return;
      if (!stored) {
        setSessionChecked(true);
        return;
      }
      setUsername(stored.username);
      setKitchen(stored.kitchen === true);
      setKitchenMode(stored.kitchen === true);
      setToken(stored.token);
      setSessionChecked(true);
      try {
        await refreshProfile(stored.token);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiStatusError && e.status === 401) {
          // Expired, or the password changed, or the kitchen phone was removed: sign in again.
          forgetStoredSession();
          setKitchen(false);
          setKitchenMode(false);
          setToken("");
          setMemberships([]);
          setError(t("auth.session_expired"));
        }
        // Network errors keep the session: the device may simply be offline.
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once at start-up.
  }, []);

  async function refreshProfile(nextToken = token) {
    if (!nextToken) return;
    const profile = await fetchMe(nextToken);
    const nextMemberships = Array.isArray(profile.memberships) ? profile.memberships : [];
    setMemberships(nextMemberships);
    const preferredSite = siteCode.trim();
    const hasCurrentSite = preferredSite
      ? nextMemberships.some((membership) => membership.site_code === preferredSite)
      : false;
    if (!hasCurrentSite) {
      const firstMembership = nextMemberships[0];
      if (firstMembership) {
        setSiteCode(firstMembership.site_code);
      }
    }
  }

  async function login() {
    setError("");
    try {
      const nextToken = await loginToken(username, password, remember);
      setToken(nextToken);
      setPassword("");
      if (remember) {
        await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ token: nextToken, username })).catch(() => {
          // If storage fails the session simply lasts until the app is closed.
        });
      } else {
        forgetStoredSession();
      }
      try {
        await refreshProfile(nextToken);
      } catch {
        // Keep current site code if profile loading fails.
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("app.login_error"));
    }
  }

  async function pairAsKitchenPhone() {
    setError("");
    setPairing(true);
    try {
      const site = memberships.find((membership) => membership.site_code === siteCode);
      const paired = await pairKitchenPhone(token, siteCode, t("kitchen.default_label", { site: site?.site_name || siteCode }));
      // The manager's own session is dropped: from now on the phone only reads, people sign with their PIN.
      await AsyncStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ token: paired.token, username: paired.label, kitchen: true }),
      ).catch(() => {
        // Without storage the phone stays paired until the app is closed.
      });
      setUsername(paired.label);
      setKitchen(true);
      setKitchenMode(true);
      setToken(paired.token);
      setPairConfirm(false);
      await refreshProfile(paired.token).catch(() => undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("kitchen.error.pair_failed"));
    } finally {
      setPairing(false);
    }
  }

  function logout() {
    forgetStoredSession();
    setKitchen(false);
    setKitchenMode(false);
    setPairConfirm(false);
    setToken("");
    setError("");
    setMemberships([]);
    setActiveTab("dashboard");
  }

  function showNavHint(label: string) {
    setNavHint(label);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => setNavHint(""), 900);
  }

  return (
    <SafeAreaView style={token ? appStyles.safe : appStyles.authSafe}>
      <StatusBar style={token ? "dark" : "light"} />
      {token ? (
        <View style={appStyles.topBar}>
          <Text style={appStyles.topBarTitle} numberOfLines={1}>
            {memberships.find((membership) => membership.site_code === siteCode)?.site_name || siteCode || "Traccia"}
          </Text>
          {kitchen ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={currentPerson() ? t("kitchen.switch_person") : t("kitchen.phone")}
              style={appStyles.kitchenChip}
              onPress={() => clearPerson()}
            >
              <Text style={appStyles.kitchenChipText} numberOfLines={1}>
                {currentPerson()
                  ? `\u{1F464} ${currentPerson()?.firstName ?? ""}${currentPerson()?.lastName ? ` ${currentPerson()?.lastName.slice(0, 1)}.` : ""}`
                  : `\u{1F37D}\uFE0F ${t("kitchen.phone_short")}`}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel={t("tab.camera")}
            style={[appStyles.topBarButton, activeTab === "camera" ? appStyles.topBarButtonActive : undefined]}
            onPress={() => setActiveTab("camera")}
          >
            <Text style={appStyles.topBarIcon}>{"\u{1F4F7}"}</Text>
          </Pressable>
          <Pressable
            accessibilityLabel={t("tab.settings")}
            style={[appStyles.topBarButton, activeTab === "settings" ? appStyles.topBarButtonActive : undefined]}
            onPress={() => setActiveTab("settings")}
          >
            <Text style={appStyles.topBarIcon}>{"\u2699\uFE0F"}</Text>
          </Pressable>
        </View>
      ) : null}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[appStyles.container, token ? { paddingBottom: 176 } : undefined]}
        // A tap on a suggestion must select it even with the keyboard open (not only close the keyboard).
        keyboardShouldPersistTaps="handled"
      >
        {!token && sessionChecked ? (
          <View style={appStyles.authLanding}>
            <View style={appStyles.authLogoCard}>
              <SvgXml xml={chefsideLogoXml} width={220} height={66} />
            </View>
            <View style={appStyles.tabsRow}>
              {LANGUAGE_OPTIONS.map((option) => (
                <Pressable
                  key={option}
                  style={({ pressed }) => [
                    appStyles.tabButton,
                    option === language ? appStyles.tabButtonActive : undefined,
                    pressed ? appStyles.tabButtonPressed : undefined,
                  ]}
                  onPress={() => setLanguage(option)}
                >
                  <Text style={[appStyles.tabText, option === language ? appStyles.tabTextActive : undefined]}>{t(`lang.${option}`)}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={appStyles.authTitle}>{t("app.title")}</Text>
            <Text style={appStyles.authSubtitle}>{t("app.subtitle")}</Text>
            <AuthCard
              username={username}
              setUsername={setUsername}
              password={password}
              setPassword={setPassword}
              token={token}
              remember={remember}
              setRemember={setRemember}
              onLogin={login}
            />
          </View>
        ) : null}

        {token && siteCode && activeTab === "camera" ? <CaptureScreen token={token} siteCode={siteCode} loading={loading} setLoading={setLoading} setError={setError} /> : null}
        {token && siteCode && activeTab === "dashboard" ? (
          <TodayScreen
            token={token}
            siteCode={siteCode}
            onNavigate={setActiveTab}
            onOpenLabel={(profileId) => {
              setLabelPreset(profileId);
              setActiveTab("labels");
            }}
          />
        ) : null}
        {token && siteCode && activeTab === "dashboard" ? <OilChecks siteCode={siteCode} token={token} /> : null}
        {token && siteCode && activeTab === "dashboard" ? <ReportsScreen siteCode={siteCode} token={token} /> : null}
        {token && siteCode && activeTab === "temperatures" ? <TemperatureScreen token={token} siteCode={siteCode} setError={setError} /> : null}
        {token && siteCode && activeTab === "cleaning" ? <CleaningScreen token={token} siteCode={siteCode} setError={setError} /> : null}
        {token && siteCode && activeTab === "labels" ? <LabelsScreen key={labelPreset || "labels"} token={token} siteCode={siteCode} setError={setError} initialProfileId={labelPreset || undefined} /> : null}
        {token && siteCode && activeTab === "inventory" ? <InventoryScreen token={token} siteCode={siteCode} setError={setError} scrollToTop={() => scrollRef.current?.scrollTo({ y: 0, animated: true })} /> : null}

        {token && activeTab === "settings" ? (
          <View style={appStyles.card}>
            <Text style={appStyles.sectionTitle}>{t("settings.title")}</Text>
            <Text style={appStyles.tokenPreview}>
              {kitchen ? t("kitchen.settings_paired", { value: username }) : t("settings.user", { value: username })}
            </Text>
            <Text style={appStyles.tokenPreview}>{t("settings.site", { value: siteCode })}</Text>
            <Text style={appStyles.tokenPreview}>{t("settings.available_sites")}</Text>
            {memberships.length ? (
              <View style={appStyles.tabsRow}>
                {memberships.map((membership) => (
                  <Pressable
                    key={`${membership.site_code}-${membership.role}`}
                    style={({ pressed }) => [
                      appStyles.tabButton,
                      membership.site_code === siteCode ? appStyles.tabButtonActive : undefined,
                      pressed ? appStyles.tabButtonPressed : undefined,
                    ]}
                    onPress={() => setSiteCode(membership.site_code)}
                  >
                    <Text style={[appStyles.tabText, membership.site_code === siteCode ? appStyles.tabTextActive : undefined]}>{`${membership.site_name} (${membership.site_code})`}</Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <Text style={appStyles.tokenPreview}>{t("settings.no_sites")}</Text>
            )}

            <Text style={appStyles.label}>{t("settings.language")}</Text>
            <View style={appStyles.tabsRow}>
              {LANGUAGE_OPTIONS.map((option) => (
                <Pressable
                  key={`settings-${option}`}
                  style={({ pressed }) => [
                    appStyles.tabButton,
                    option === language ? appStyles.tabButtonActive : undefined,
                    pressed ? appStyles.tabButtonPressed : undefined,
                  ]}
                  onPress={() => setLanguage(option)}
                >
                  <Text style={[appStyles.tabText, option === language ? appStyles.tabTextActive : undefined]}>{t(`lang.${option}`)}</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
              onPress={async () => {
                try {
                  setError("");
                  await refreshProfile();
                } catch (e) {
                  setError(e instanceof Error ? e.message : t("settings.reload_error"));
                }
              }}
            >
              <Text style={appStyles.buttonSecondaryText}>{t("settings.reload_sites")}</Text>
            </Pressable>
            <Text style={appStyles.label}>{t("kitchen.settings_title")}</Text>
            {kitchen ? (
              <Text style={appStyles.muted}>{t("kitchen.settings_on")}</Text>
            ) : (
              <>
                <Text style={appStyles.muted}>{t("kitchen.settings_off")}</Text>
                {pairConfirm ? (
                  <>
                    <Text style={appStyles.muted}>{t("kitchen.pair_confirm", { site: siteCode })}</Text>
                    <Pressable
                      disabled={pairing || !siteCode}
                      style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined]}
                      onPress={() => void pairAsKitchenPhone()}
                    >
                      <Text style={appStyles.buttonText}>{pairing ? "…" : t("kitchen.pair_yes")}</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
                      onPress={() => setPairConfirm(false)}
                    >
                      <Text style={appStyles.buttonSecondaryText}>{t("kitchen.cancel")}</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]}
                    onPress={() => setPairConfirm(true)}
                  >
                    <Text style={appStyles.buttonSecondaryText}>{t("kitchen.pair")}</Text>
                  </Pressable>
                )}
              </>
            )}
            <Pressable style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]} onPress={logout}>
              <Text style={appStyles.buttonSecondaryText}>{kitchen ? t("kitchen.leave") : t("settings.logout")}</Text>
            </Pressable>
          </View>
        ) : null}
        {error ? <Text style={appStyles.error}>{error}</Text> : null}
      </ScrollView>

      {token && kitchen ? <KitchenPersonGate deviceToken={token} /> : null}
      {token ? (
        <View style={appStyles.bottomNavWrap}>
          {navHint ? <Text style={appStyles.bottomNavHint}>{navHint}</Text> : null}
          <View style={appStyles.bottomNav}>
            {tabs.map((tab) => (
              <Pressable
                key={tab.key}
                style={({ pressed }) => [
                  appStyles.bottomNavItem,
                  activeTab === tab.key ? appStyles.bottomNavItemActive : undefined,
                  pressed ? appStyles.tabButtonPressed : undefined,
                ]}
                onPressIn={() => showNavHint(tab.label)}
                onPress={() => {
                  setActiveTab(tab.key);
                  showNavHint(tab.label);
                }}
              >
                <Text maxFontSizeMultiplier={1.2} style={[appStyles.bottomNavIcon, activeTab === tab.key ? appStyles.bottomNavIconActive : undefined]}>{tab.icon}</Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={1.2}
                  style={[appStyles.bottomNavText, activeTab === tab.key ? appStyles.bottomNavTextActive : undefined]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  );
}
