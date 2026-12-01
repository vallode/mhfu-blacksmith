"use client";

/**
 * The site's language (lib/i18n). The Language preference picks one, or
 * "auto" follows the browser. Like the other preferences, English renders
 * first (static export) and the chosen language applies right after mount.
 *
 * - `useT()`: the interface text (lib/i18n/messages) in that language.
 * - `useGameText()`: game names and quest text, loaded from
 *   `/data/locale-<code>.json` when the language isn't English. Missing
 *   entries, or a missing file, fall back to English.
 * - `useLocale()`: the language code and its number formatting.
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { usePreferences } from "@/context/PreferencesContext";
import { ENGLISH, gameText, type GameLocale, type GameText } from "@/lib/i18n/game-text";
import { DEFAULT_LOCALE, LOCALE_TAGS, detectLocale, type Locale } from "@/lib/i18n/locales";
import { en, type Messages } from "@/lib/i18n/messages/en";

interface LanguageContextValue {
  locale: Locale;
  t: Messages;
  game: GameText;
  /** A number in this language's format ("1,234" / "1234", "12,345" / "12.345"). */
  formatNumber: (n: number) => string;
  /** A number to one decimal, always shown ("908.3", "1,122.0" / "908,3"), as the game shows sizes. */
  formatTenths: (n: number) => string;
}

function valueFor(locale: Locale, t: Messages, game: GameText): LanguageContextValue {
  const format = new Intl.NumberFormat(LOCALE_TAGS[locale]);
  const tenths = new Intl.NumberFormat(LOCALE_TAGS[locale], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return {
    locale,
    t,
    game,
    formatNumber: (n) => format.format(n),
    formatTenths: (n) => tenths.format(n),
  };
}

const LanguageContext = createContext<LanguageContextValue>(valueFor(DEFAULT_LOCALE, en, ENGLISH));

/** Each non-English language's interface messages, loaded lazily on demand. */
const loadedMessages = new Map<Locale, Messages>([[DEFAULT_LOCALE, en]]);
const messagePromises = new Map<Locale, Promise<Messages>>();

function loadMessages(locale: Locale): Promise<Messages> {
  const cached = loadedMessages.get(locale);
  if (cached) return Promise.resolve(cached);
  let promise = messagePromises.get(locale);
  if (!promise) {
    promise = (
      locale === "es" ? import("@/lib/i18n/messages/es").then((m) => m.es) : Promise.resolve(en)
    )
      .then((msgs) => {
        loadedMessages.set(locale, msgs);
        return msgs;
      })
      .catch(() => {
        messagePromises.delete(locale);
        return en;
      });
    messagePromises.set(locale, promise);
  }
  return promise;
}

/** Each language's game text, fetched once per page load. */
const gameLocales = new Map<Locale, Promise<GameLocale | null>>();

function loadGameLocale(locale: Locale): Promise<GameLocale | null> {
  let promise = gameLocales.get(locale);
  if (!promise) {
    promise = fetch(`/data/locale-${locale}.json`)
      .then((res) => (res.ok ? (res.json() as Promise<GameLocale>) : null))
      .catch(() => {
        // A network failure (offline, a timeout): forget it, so the next
        // switch to this language tries again.
        gameLocales.delete(locale);
        return null;
      });
    gameLocales.set(locale, promise);
  }
  return promise;
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const { prefs } = usePreferences();
  const [browserLocale, setBrowserLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [messages, setMessages] = useState<{ locale: Locale; t: Messages } | null>(null);
  const [game, setGame] = useState<{ locale: Locale; text: GameText } | null>(null);

  useEffect(() => {
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    setBrowserLocale(detectLocale(languages));
  }, []);

  const locale = prefs.language === "auto" ? browserLocale : prefs.language;

  useEffect(() => {
    document.documentElement.lang = LOCALE_TAGS[locale];
    if (locale === DEFAULT_LOCALE) return;
    let cancelled = false;
    void loadMessages(locale).then((t) => {
      if (!cancelled) setMessages({ locale, t });
    });
    void loadGameLocale(locale).then((data) => {
      if (!cancelled) setGame({ locale, text: gameText(data) });
    });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const tForLocale = messages?.locale === locale ? messages.t : (loadedMessages.get(locale) ?? en);
  const gameForLocale = game?.locale === locale ? game.text : ENGLISH;
  const value = useMemo(
    () => valueFor(locale, tForLocale, gameForLocale),
    [locale, tForLocale, gameForLocale],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** The interface text in the site's language. */
export function useT(): Messages {
  return useContext(LanguageContext).t;
}

/** Game names and quest text in the site's language, falling back to English. */
export function useGameText(): GameText {
  return useContext(LanguageContext).game;
}

export function useLocale() {
  return useContext(LanguageContext);
}
