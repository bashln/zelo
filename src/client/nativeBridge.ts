import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ThemePreference } from '../shared/types.js';

export type EffectiveTheme = 'light' | 'dark';

export interface SystemBarStyle {
  backgroundColor: string;
  /** true = light (white) icons on dark bar; false = dark icons on light bar */
  lightIcons: boolean;
}

interface SystemBarsPluginContract {
  setStyle(options: SystemBarStyle): Promise<void>;
}

const SystemBars = registerPlugin<SystemBarsPluginContract>('SystemBars');

export interface SystemBarsDriver {
  isAvailable(): boolean;
  setStyle(style: SystemBarStyle): Promise<void>;
}

export interface BackButtonDriver {
  isAvailable(): boolean;
  addListener(handler: () => void): Promise<{ remove: () => Promise<void> }>;
  minimizeApp(): Promise<void>;
}

export const THEME_SURFACE_COLORS: Record<EffectiveTheme, string> = {
  light: '#f5f2eb',
  dark: '#0f1514',
};

export function resolveEffectiveTheme(
  theme: ThemePreference,
  prefersDark: boolean,
): EffectiveTheme {
  switch (theme) {
    case 'light':
      return 'light';
    case 'dark':
      return 'dark';
    case 'system':
      return prefersDark ? 'dark' : 'light';
    default: {
      const _exhaustive: never = theme;
      return _exhaustive;
    }
  }
}

export function systemBarStyleForTheme(effectiveTheme: EffectiveTheme): SystemBarStyle {
  return {
    backgroundColor: THEME_SURFACE_COLORS[effectiveTheme],
    lightIcons: effectiveTheme === 'dark',
  };
}

export const capacitorSystemBarsDriver: SystemBarsDriver = {
  isAvailable() {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SystemBars');
  },
  async setStyle(style) {
    await SystemBars.setStyle(style);
  },
};

export const capacitorBackButtonDriver: BackButtonDriver = {
  isAvailable() {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('App');
  },
  async addListener(handler) {
    return CapacitorApp.addListener('backButton', () => {
      handler();
    });
  },
  async minimizeApp() {
    await CapacitorApp.minimizeApp();
  },
};

export async function syncNativeSystemBars(
  theme: ThemePreference,
  prefersDark: boolean,
  driver: SystemBarsDriver = capacitorSystemBarsDriver,
): Promise<SystemBarStyle> {
  const effective = resolveEffectiveTheme(theme, prefersDark);
  const style = systemBarStyleForTheme(effective);

  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', style.backgroundColor);
    }
  }

  if (driver.isAvailable()) {
    try {
      await driver.setStyle(style);
    } catch (err) {
      console.error('[zelo:native] failed to sync system bars:', err);
    }
  }

  return style;
}

/**
 * Registers Android hardware/gesture back button handling.
 * If `onBack()` returns `true`, the event was consumed (e.g., closed an open sheet).
 * Otherwise, minimizes the app cleanly.
 */
export async function registerNativeBackButton(
  onBack: () => boolean,
  driver: BackButtonDriver = capacitorBackButtonDriver,
): Promise<() => void> {
  if (!driver.isAvailable()) {
    return () => {};
  }

  let active = true;
  const handle = await driver.addListener(() => {
    if (!active) return;
    const consumed = onBack();
    if (!consumed) {
      void driver.minimizeApp();
    }
  });

  return () => {
    active = false;
    void handle.remove();
  };
}
