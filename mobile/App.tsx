import AsyncStorage from "@react-native-async-storage/async-storage";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";
import { SvgXml } from "react-native-svg";

import { ApiStatusError, fetchMe, loginToken, pairKitchenPhone } from "./src/api";
import { chefsideLogoXml } from "./src/assets/chefsideLogoXml";
import { AuthCard } from "./src/components/AuthCard";
import { Icon, IconName } from "./src/components/Icon";
import { KitchenPersonGate } from "./src/components/KitchenPersonGate";
import { OilChecks } from "./src/components/OilChecks";
import { ScreenHeader, TileWall } from "./src/components/ScreenHeader";
import { clearPerson, currentPerson, setKitchenMode, subscribeKitchen } from "./src/kitchen";
import { readableError } from "./src/format";
import { LANGUAGE_OPTIONS, I18nProvider, useI18n } from "./src/i18n";
import { CleaningScreen } from "./src/screens/CleaningScreen";
import { LabelsScreen } from "./src/screens/LabelsScreen";
import { ReceptionScreen } from "./src/screens/ReceptionScreen";
import { ReportsScreen } from "./src/screens/ReportsScreen";
import { TemperatureScreen } from "./src/screens/TemperatureScreen";
import { InventoryScreen } from "./src/screens/InventoryScreen";
import { TodayScreen } from "./src/screens/TodayScreen";
import { appStyles, COLORS } from "./src/styles";
import { MeMembership, ScreenAction, TabKey } from "./src/types";

const SITE_STORAGE_KEY = "traccia.site.code";
// Remembered session: only the CookOps token and the username, never the password.
const SESSION_STORAGE_KEY = "traccia.session.v1";
const NOTICE_MS = 5000;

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
  const tabs: Array<{ key: TabKey; icon: IconName; label: string }> = [
    { key: "dashboard", icon: "home", label: t("tab.dashboard") },
    { key: "temperatures", icon: "temperature", label: t("tab.temperatures") },
    { key: "cleaning", icon: "cleaning", label: t("tab.cleaning") },
    { key: "labels", icon: "label", label: t("tab.labels") },
    { key: "inventory", icon: "inventory", label: t("tab.inventory") },
  ];

  const [activeTab, setActiveTab] = useState<TabKey>("dashboard");
  // Label template chosen from the home screen (recent labels); the labels screen opens on it.
  const [labelPreset, setLabelPreset] = useState("");
  // Main action of the screen (e.g. validate the ticked cleanings): always in reach above the navigation.
  const [action, setAction] = useState<ScreenAction | null>(null);
  // Last thing done, shown for a few seconds where the thumb is.
  const [notice, setNoticeText] = useState("");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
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
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNoticeText(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // While typing, the navigation leaves its place to the form.
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => setKeyboardHeight(event.endCoordinates.height));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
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
    setNotice("");
    setActiveTab("dashboard");
  }

  /** Something went well: an earlier error is over. */
  const setNotice = useCallback((text: string) => {
    setNoticeText(text);
    if (text) setError("");
  }, []);

  /** Each screen opens at its top, without the messages of the previous one. */
  function openTab(tab: TabKey) {
    setActiveTab(tab);
    setError("");
    setNotice("");
    scrollToTop(false);
  }

  function scrollToTop(animated = true) {
    scrollRef.current?.scrollTo({ y: 0, animated });
  }

  const person = currentPerson();

  return (
    <SafeAreaView style={appStyles.safe}>
      <StatusBar style="light" />
      {!token ? <TileWall /> : null}
      {token ? (
        <View style={appStyles.topBar}>
          <Text style={appStyles.topBarTitle} numberOfLines={1}>
            {memberships.find((membership) => membership.site_code === siteCode)?.site_name || siteCode || "Traccia"}
          </Text>
          {kitchen ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={person ? t("kitchen.switch_person") : t("kitchen.phone")}
              style={appStyles.kitchenChip}
              onPress={() => clearPerson()}
            >
              <Icon name="person" size={20} color={COLORS.onPrimary} />
              <Text style={appStyles.kitchenChipText} numberOfLines={1}>
                {person ? `${person.firstName}${person.lastName ? ` ${person.lastName.slice(0, 1)}.` : ""}` : t("kitchen.phone_short")}
              </Text>
            </Pressable>
          ) : null}
          {([
            { key: "camera", icon: "delivery" },
            { key: "settings", icon: "settings" },
          ] as const).map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={t(`tab.${item.key}`)}
              accessibilityState={{ selected: activeTab === item.key }}
              style={({ pressed }) => [
                appStyles.topBarButton,
                activeTab === item.key ? appStyles.topBarButtonActive : undefined,
                pressed ? appStyles.tabButtonPressed : undefined,
              ]}
              onPress={() => openTab(item.key)}
            >
              <Icon name={item.icon} color={activeTab === item.key ? COLORS.primary : COLORS.onPrimary} />
            </Pressable>
          ))}
        </View>
      ) : null}
      <ScrollView
        ref={scrollRef}
        style={token ? appStyles.ground : undefined}
        contentContainerStyle={[
          appStyles.container,
          !token ? { flexGrow: 1 } : undefined,
          // Android does not always shrink the window for the keyboard: leave room to scroll the field above it.
          keyboardHeight && Platform.OS === "android" ? { paddingBottom: keyboardHeight + 24 } : undefined,
        ]}
        automaticallyAdjustKeyboardInsets
        // A tap on a suggestion must select it even with the keyboard open (not only close the keyboard).
        keyboardShouldPersistTaps="handled"
      >
        {!token && sessionChecked ? (
          <View style={appStyles.authLanding}>
            <View style={appStyles.authLogoCard}>
              <SvgXml xml={chefsideLogoXml} width={196} height={56} />
            </View>
            <View style={{ gap: 4 }}>
              <Text style={appStyles.authTitle}>{t("app.title")}</Text>
              <Text style={appStyles.authSubtitle}>{t("app.subtitle")}</Text>
            </View>
            <AuthCard
              username={username}
              setUsername={setUsername}
              password={password}
              setPassword={setPassword}
              token={token}
              remember={remember}
              setRemember={setRemember}
              onLogin={login}
              error={error}
            />
            <View style={appStyles.tabsRow}>
              {LANGUAGE_OPTIONS.map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="button"
                  accessibilityState={{ selected: option === language }}
                  style={[appStyles.authLanguage, option === language ? appStyles.authLanguageActive : undefined]}
                  onPress={() => setLanguage(option)}
                >
                  <Text style={[appStyles.authLanguageText, option === language ? appStyles.authLanguageTextActive : undefined]}>{t(`lang.${option}`)}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {token && siteCode && activeTab === "camera" ? <ReceptionScreen token={token} siteCode={siteCode} setError={setError} /> : null}
        {token && siteCode && activeTab === "dashboard" ? (
          <TodayScreen
            token={token}
            siteCode={siteCode}
            onNavigate={openTab}
            onOpenLabel={(profileId) => {
              setLabelPreset(profileId);
              openTab("labels");
            }}
          />
        ) : null}
        {token && siteCode && activeTab === "dashboard" ? (
          <ReportsScreen siteCode={siteCode} token={token}>
            <OilChecks siteCode={siteCode} token={token} />
          </ReportsScreen>
        ) : null}
        {token && siteCode && activeTab === "temperatures" ? <TemperatureScreen token={token} siteCode={siteCode} setError={setError} setNotice={setNotice} scrollToTop={scrollToTop} /> : null}
        {token && siteCode && activeTab === "cleaning" ? <CleaningScreen token={token} siteCode={siteCode} setError={setError} setNotice={setNotice} setAction={setAction} /> : null}
        {token && siteCode && activeTab === "labels" ? <LabelsScreen key={labelPreset || "labels"} token={token} siteCode={siteCode} setError={setError} initialProfileId={labelPreset || undefined} scrollToTop={scrollToTop} /> : null}
        {token && siteCode && activeTab === "inventory" ? <InventoryScreen token={token} siteCode={siteCode} setError={setError} scrollToTop={scrollToTop} /> : null}

        {token && activeTab === "settings" ? (
          <>
            <ScreenHeader title={t("settings.title")} subtitle={kitchen ? t("kitchen.settings_paired", { value: username }) : t("settings.user", { value: username })} />
            <View style={appStyles.card}>
              <Text style={appStyles.sectionTitle}>{t("settings.available_sites")}</Text>
              {memberships.length ? (
                memberships.map((membership) => {
                  const active = membership.site_code === siteCode;
                  return (
                    <Pressable
                      key={`${membership.site_code}-${membership.role}`}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      style={({ pressed }) => [appStyles.listItem, appStyles.listItemInCard, active ? appStyles.listItemSelected : undefined, pressed ? appStyles.tabButtonPressed : undefined]}
                      onPress={() => setSiteCode(membership.site_code)}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={appStyles.listTitle}>{membership.site_name}</Text>
                        <Text style={appStyles.listMeta}>{membership.site_code}</Text>
                      </View>
                      {active ? <Icon name="check" /> : null}
                    </Pressable>
                  );
                })
              ) : (
                <Text style={appStyles.muted}>{t("settings.no_sites")}</Text>
              )}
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
            </View>

            <View style={appStyles.card}>
              <Text style={appStyles.sectionTitle}>{t("settings.language")}</Text>
              <View style={[appStyles.segment, { backgroundColor: COLORS.sunken }]}>
                {LANGUAGE_OPTIONS.map((option) => (
                  <Pressable
                    key={`settings-${option}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: option === language }}
                    style={[appStyles.segmentItem, option === language ? appStyles.segmentItemActive : undefined]}
                    onPress={() => setLanguage(option)}
                  >
                    <Text style={[appStyles.segmentText, option === language ? appStyles.tabTextActive : undefined]}>{t(`lang.${option}`)}</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={appStyles.card}>
            <Text style={appStyles.sectionTitle}>{t("kitchen.settings_title")}</Text>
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
            </View>
            <Pressable style={({ pressed }) => [appStyles.buttonSecondary, pressed ? appStyles.buttonSecondaryPressed : undefined]} onPress={logout}>
              <Text style={[appStyles.buttonSecondaryText, appStyles.buttonDangerText]}>{kitchen ? t("kitchen.leave") : t("settings.logout")}</Text>
            </Pressable>
          </>
        ) : null}
      </ScrollView>

      {token && kitchen ? <KitchenPersonGate deviceToken={token} /> : null}
      {/* Errors and confirmations: at the end of a long screen nobody saw them. */}
      {token && (error || notice) ? (
        <Pressable
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[appStyles.banner, { backgroundColor: error ? COLORS.late : COLORS.ok }]}
          onPress={() => (error ? setError("") : setNotice(""))}
        >
          <Icon name={error ? "alert" : "check"} color={error ? "#ffffff" : COLORS.text} />
          <Text numberOfLines={5} style={[appStyles.bannerText, { color: error ? "#ffffff" : COLORS.text }]}>
            {error ? readableError(error, t) : notice}
          </Text>
          <Icon name="close" size={20} color={error ? "#ffffff" : COLORS.text} />
        </Pressable>
      ) : null}
      {token && action ? (
        <View style={appStyles.actionBar}>
          <Pressable
            accessibilityRole="button"
            disabled={action.disabled}
            style={({ pressed }) => [appStyles.button, pressed ? appStyles.buttonPressed : undefined, action.disabled ? appStyles.disabled : undefined]}
            onPress={action.onPress}
          >
            <Text style={appStyles.buttonText}>{action.label}</Text>
          </Pressable>
        </View>
      ) : null}
      {token && !keyboardHeight ? (
        <View style={appStyles.bottomNav}>
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [appStyles.bottomNavItem, pressed ? appStyles.tabButtonPressed : undefined]}
                onPress={() => openTab(tab.key)}
              >
                <View style={[appStyles.bottomNavIcon, active ? appStyles.bottomNavIconActive : undefined]}>
                  <Icon name={tab.icon} color={active ? COLORS.primary : COLORS.onPrimary} />
                </View>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  maxFontSizeMultiplier={1.1}
                  style={[appStyles.bottomNavText, active ? appStyles.bottomNavTextActive : undefined]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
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
