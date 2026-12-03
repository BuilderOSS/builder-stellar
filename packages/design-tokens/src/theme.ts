// Theme preference shared by tribes.build and docs.tribes.build.
//
// localStorage is per origin, so the docs can't read what the app stored. Both sites
// also write a `tribes-theme` cookie on `.tribes.build`, and both read it first. The
// app's localStorage key stays as the fallback (and the only store on other hosts,
// such as localhost and Vercel previews, where the cookie is host-only).

export const THEME_STORAGE_KEY = 'builder.warm-ink.theme.v1';
export const THEME_COOKIE = 'tribes-theme';
export const THEME_COOKIE_DOMAIN = 'tribes.build';
/**
 * The cookie a white-label site keeps its own choice in. It is host-only and has a different name, so
 * a site on a tribes.build subdomain never reads the platform's shared `tribes-theme` cookie.
 */
export const SITE_THEME_COOKIE = 'tribes-site-theme';

/** Where a preference is kept: the cookie's name, and whether it is shared across .tribes.build. */
export type ThemeStore = { cookie: string; shared: boolean };
/** tribes.build and docs.tribes.build: one choice for both. */
export const PLATFORM_THEME_STORE: ThemeStore = { cookie: THEME_COOKIE, shared: true };
/** A white-label site: its own choice, on its own host. */
export const SITE_THEME_STORE: ThemeStore = { cookie: SITE_THEME_COOKIE, shared: false };

function cookiePattern(name: string): RegExp {
  // Cookie names here are constants made of letters and hyphens; nothing to escape.
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`);
}

/** Fired on window after every apply, for useSyncExternalStore subscribers. */
export const THEME_EVENT = 'builder:warm-ink-theme';

/** Every appearance a visitor (or a white-label site's theme.json) can choose. */
export const THEME_PREFERENCES = ['light', 'dark', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = 'light' | 'dark';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

/** Reads the cookie value from a `document.cookie` string. */
export function readThemeCookie(cookie: string | undefined, name = THEME_COOKIE): ThemePreference | null {
  const match = (cookie ?? '').match(cookiePattern(name));
  const value = match?.[1];
  return isThemePreference(value) ? value : null;
}

/**
 * The cookie string to write. For the platform store on tribes.build and its subdomains it is
 * scoped to `.tribes.build` so the app and the docs share it; everywhere else, and always for a
 * white-label site's store, it stays host-only.
 */
export function themeCookie(
  preference: ThemePreference,
  hostname: string,
  secure: boolean,
  store: ThemeStore = PLATFORM_THEME_STORE
): string {
  const shared = store.shared && (hostname === THEME_COOKIE_DOMAIN || hostname.endsWith(`.${THEME_COOKIE_DOMAIN}`));
  return [
    `${store.cookie}=${preference}`,
    'path=/',
    'max-age=31536000',
    'samesite=lax',
    shared ? `domain=.${THEME_COOKIE_DOMAIN}` : null,
    secure ? 'secure' : null
  ]
    .filter(Boolean)
    .join('; ');
}

/**
 * Runs in <head>, before the first body paint: cookie, then localStorage, then the
 * site's default. Storage and cookies can be denied in private browsing; the default
 * must still resolve then.
 */
export function themeBootScript(defaultPreference: ThemePreference, store: ThemeStore = PLATFORM_THEME_STORE): string {
  if (!isThemePreference(defaultPreference)) throw new Error(`Unknown theme preference "${defaultPreference}".`);
  if (!/^[a-z-]+$/.test(store.cookie))
    throw new Error(`Theme cookie name "${store.cookie}" must be letters and hyphens.`);
  return `(()=>{const ok=(v)=>v==='light'||v==='dark'||v==='system';let p='${defaultPreference}';try{const s=localStorage.getItem('${THEME_STORAGE_KEY}');if(ok(s))p=s}catch{}try{const m=document.cookie.match(/(?:^|;\\s*)${store.cookie}=([^;]*)/);if(m&&ok(m[1]))p=m[1]}catch{}const r=document.documentElement;r.dataset.themePreference=p;r.dataset.theme=p==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p})()`;
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  return preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;
}

/** The preference the boot script put on <html>, or the default before it ran. */
export function currentThemePreference(defaultPreference: ThemePreference): ThemePreference {
  const preference = document.documentElement.dataset.themePreference;
  return isThemePreference(preference) ? preference : defaultPreference;
}

/** Sets [data-theme] with transitions suppressed for the frame (globals: [data-theme-switching]). */
export function applyThemePreference(preference: ThemePreference) {
  const root = document.documentElement;
  const resolved = resolveTheme(preference, window.matchMedia('(prefers-color-scheme: dark)').matches);
  const changed = root.dataset.theme !== resolved;
  if (changed) root.setAttribute('data-theme-switching', '');
  root.dataset.theme = resolved;
  root.dataset.themePreference = preference;
  if (changed) {
    // Flush the new colours with transitions suppressed, then restore motion.
    void root.offsetHeight;
    requestAnimationFrame(() => root.removeAttribute('data-theme-switching'));
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Saves to both stores and applies. Either store may be denied; the in-memory theme still works. */
export function saveThemePreference(preference: ThemePreference, store: ThemeStore = PLATFORM_THEME_STORE) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    /* Storage denied. */
  }
  try {
    document.cookie = themeCookie(preference, window.location.hostname, window.location.protocol === 'https:', store);
  } catch {
    /* Cookies denied. */
  }
  applyThemePreference(preference);
}
