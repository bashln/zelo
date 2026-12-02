import { describe, expect, it, vi } from 'vitest';
import {
  registerNativeBackButton,
  resolveEffectiveTheme,
  syncNativeSystemBars,
  systemBarStyleForTheme,
  type BackButtonDriver,
  type SystemBarsDriver,
} from './nativeBridge.js';

describe('nativeBridge system bars & theme sync', () => {
  it('resolves effective theme across explicit and system modes', () => {
    expect(resolveEffectiveTheme('light', true)).toBe('light');
    expect(resolveEffectiveTheme('dark', false)).toBe('dark');
    expect(resolveEffectiveTheme('system', true)).toBe('dark');
    expect(resolveEffectiveTheme('system', false)).toBe('light');
  });

  it('produces matching bar colors and icon contrast for light and dark themes', () => {
    expect(systemBarStyleForTheme('light')).toEqual({
      backgroundColor: '#f5f2eb',
      lightIcons: false,
    });
    expect(systemBarStyleForTheme('dark')).toEqual({
      backgroundColor: '#0f1514',
      lightIcons: true,
    });
  });

  it('calls native SystemBars driver when available and no-ops safely when unavailable', async () => {
    const availableDriver: SystemBarsDriver = {
      isAvailable: () => true,
      setStyle: vi.fn().mockResolvedValue(undefined),
    };

    const applied = await syncNativeSystemBars('dark', false, availableDriver);
    expect(applied).toEqual({ backgroundColor: '#0f1514', lightIcons: true });
    expect(availableDriver.setStyle).toHaveBeenCalledWith({
      backgroundColor: '#0f1514',
      lightIcons: true,
    });

    const unavailableDriver: SystemBarsDriver = {
      isAvailable: () => false,
      setStyle: vi.fn().mockResolvedValue(undefined),
    };
    await syncNativeSystemBars('light', true, unavailableDriver);
    expect(unavailableDriver.setStyle).not.toHaveBeenCalled();
  });
});

describe('nativeBridge Android back button', () => {
  it('consumes back event when a modal is open and minimizes app when nothing is open', async () => {
    let capturedHandler: (() => void) | null = null;
    const remove = vi.fn().mockResolvedValue(undefined);
    const minimizeApp = vi.fn().mockResolvedValue(undefined);

    const driver: BackButtonDriver = {
      isAvailable: () => true,
      addListener: vi.fn(async (handler) => {
        capturedHandler = handler;
        return { remove };
      }),
      minimizeApp,
    };

    let sheetOpen = true;
    const cleanup = await registerNativeBackButton(() => {
      if (sheetOpen) {
        sheetOpen = false;
        return true;
      }
      return false;
    }, driver);

    expect(capturedHandler).not.toBeNull();

    // First back press closes the open sheet and does NOT minimize
    capturedHandler!();
    expect(sheetOpen).toBe(false);
    expect(minimizeApp).not.toHaveBeenCalled();

    // Second back press with no sheet open minimizes the app
    capturedHandler!();
    expect(minimizeApp).toHaveBeenCalledTimes(1);

    cleanup();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('returns a safe no-op cleanup when App plugin is unavailable (web or older APK)', async () => {
    const driver: BackButtonDriver = {
      isAvailable: () => false,
      addListener: vi.fn(),
      minimizeApp: vi.fn(),
    };

    const cleanup = await registerNativeBackButton(() => false, driver);
    expect(driver.addListener).not.toHaveBeenCalled();
    cleanup();
  });
});
