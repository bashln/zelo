import { describe, expect, it, vi } from 'vitest';
import {
  applyOtaUpdate,
  compareSemver,
  parseGithubReleaseForOta,
  type OtaDriver,
} from './ota.js';

describe('OTA semver and GitHub Release parser', () => {
  it('compares semantic versions with or without leading v', () => {
    expect(compareSemver('0.1.1', '0.1.0')).toBeGreaterThan(0);
    expect(compareSemver('v0.2.0', '0.1.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.0', '0.1.2')).toBeLessThan(0);
  });

  it('detects available OTA zip asset when release version is newer', () => {
    const release = {
      tag_name: 'v0.2.0',
      html_url: 'https://github.com/bashln/zelo/releases/tag/v0.2.0',
      body: 'Melhorias de estabilidade.',
      assets: [
        {
          name: 'zelo-v0.2.0.apk',
          browser_download_url: 'https://github.com/bashln/zelo/releases/download/v0.2.0/zelo-v0.2.0.apk',
        },
        {
          name: 'zelo-ota-v0.2.0.zip',
          browser_download_url: 'https://github.com/bashln/zelo/releases/download/v0.2.0/zelo-ota-v0.2.0.zip',
          digest: 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
        },
      ],
    };

    const result = parseGithubReleaseForOta(release, '0.1.0');
    expect(result.status).toBe('update-available');
    if (result.status === 'update-available') {
      expect(result.version).toBe('0.2.0');
      expect(result.zipUrl).toContain('zelo-ota-v0.2.0.zip');
      expect(result.checksum).toBe(
        'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      );
      expect(result.apkUrl).toContain('zelo-v0.2.0.apk');
    }
  });

  it('returns up-to-date when current version matches or exceeds release', () => {
    const release = {
      tag_name: 'v0.1.0',
      html_url: 'https://github.com/bashln/zelo/releases/tag/v0.1.0',
      assets: [
        {
          name: 'zelo-ota-v0.1.0.zip',
          browser_download_url: 'https://example.com/zelo-ota-v0.1.0.zip',
        },
      ],
    };

    expect(parseGithubReleaseForOta(release, '0.1.0').status).toBe('up-to-date');
    expect(parseGithubReleaseForOta(release, '0.2.0').status).toBe('up-to-date');
  });

  it('downloads and applies OTA bundle through driver', async () => {
    const driver: OtaDriver = {
      download: vi.fn().mockResolvedValue({ id: 'bundle-123' }),
      set: vi.fn().mockResolvedValue(undefined),
    };

    await applyOtaUpdate(
      {
        version: '0.2.0',
        zipUrl: 'https://example.com/zelo-ota-v0.2.0.zip',
        checksum: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      },
      driver,
    );

    expect(driver.download).toHaveBeenCalledWith({
      url: 'https://example.com/zelo-ota-v0.2.0.zip',
      version: '0.2.0',
      checksum: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    });
    expect(driver.set).toHaveBeenCalledWith({ id: 'bundle-123' });
  });
});
