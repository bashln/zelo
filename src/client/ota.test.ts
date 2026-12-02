import { describe, expect, it, vi } from 'vitest';
import {
  applyOtaUpdate,
  compareSemver,
  isAllowedOtaDownloadUrl,
  parseGithubReleaseForOta,
  type OtaDriver,
} from './ota.js';

const VALID_SHA256 = 'a'.repeat(64);
const VALID_ZIP_URL =
  'https://github.com/bashln/zelo/releases/download/v0.2.0/zelo-ota-v0.2.0.zip';

describe('secure OTA updater', () => {
  it('compares semver versions accurately', () => {
    expect(compareSemver('0.2.0', '0.1.7')).toBeGreaterThan(0);
    expect(compareSemver('v0.1.8', '0.1.7')).toBeGreaterThan(0);
    expect(compareSemver('0.1.7', '0.1.7')).toBe(0);
    expect(compareSemver('0.1.6', '0.1.7')).toBeLessThan(0);
  });

  it('allows only HTTPS GitHub release download URLs for bashln/zelo', () => {
    expect(isAllowedOtaDownloadUrl(VALID_ZIP_URL)).toBe(true);
    expect(
      isAllowedOtaDownloadUrl(
        'http://github.com/bashln/zelo/releases/download/v0.2.0/zelo-ota-v0.2.0.zip',
      ),
    ).toBe(false);
    expect(
      isAllowedOtaDownloadUrl(
        'https://github.com/other-user/zelo/releases/download/v0.2.0/zelo-ota-v0.2.0.zip',
      ),
    ).toBe(false);
    expect(isAllowedOtaDownloadUrl('https://evil.example/zelo-ota-v0.2.0.zip')).toBe(false);
  });

  it('rejects missing SHA-256 digest or untrusted asset URLs', () => {
    const missingDigest = parseGithubReleaseForOta(
      {
        tag_name: 'v0.2.0',
        assets: [
          {
            name: 'zelo-ota-v0.2.0.zip',
            browser_download_url: VALID_ZIP_URL,
            digest: null,
          },
        ],
      },
      '0.1.7',
    );
    expect(missingDigest.status).toBe('unavailable');

    const foreignUrl = parseGithubReleaseForOta(
      {
        tag_name: 'v0.2.0',
        assets: [
          {
            name: 'zelo-ota-v0.2.0.zip',
            browser_download_url: 'https://evil.example/zelo-ota-v0.2.0.zip',
            digest: `sha256:${VALID_SHA256}`,
          },
        ],
      },
      '0.1.7',
    );
    expect(foreignUrl.status).toBe('unavailable');
  });

  it('parses valid GitHub release with SHA-256 digest and repo URL', () => {
    const res = parseGithubReleaseForOta(
      {
        tag_name: 'v0.2.0',
        html_url: 'https://github.com/bashln/zelo/releases/tag/v0.2.0',
        assets: [
          {
            name: 'zelo-ota-v0.2.0.zip',
            browser_download_url: VALID_ZIP_URL,
            digest: `sha256:${VALID_SHA256}`,
          },
        ],
      },
      '0.1.7',
    );

    expect(res).toEqual({
      status: 'update-available',
      currentVersion: '0.1.7',
      version: '0.2.0',
      zipUrl: VALID_ZIP_URL,
      checksum: VALID_SHA256,
      apkUrl: undefined,
      releaseUrl: 'https://github.com/bashln/zelo/releases/tag/v0.2.0',
      notes: undefined,
    });
  });

  it('blocks downgrade, invalid checksum, or untrusted URL in applyOtaUpdate', async () => {
    const driver: OtaDriver = {
      download: vi.fn().mockResolvedValue({ id: 'bundle-1' }),
      set: vi.fn().mockResolvedValue(undefined),
    };

    await expect(
      applyOtaUpdate(
        { version: '0.1.6', zipUrl: VALID_ZIP_URL, checksum: VALID_SHA256 },
        driver,
        '0.1.7',
      ),
    ).rejects.toThrow(/inferior ou igual/i);

    await expect(
      applyOtaUpdate(
        { version: '0.2.0', zipUrl: 'https://evil.example/evil.zip', checksum: VALID_SHA256 },
        driver,
        '0.1.7',
      ),
    ).rejects.toThrow(/não confiável/i);

    await expect(
      applyOtaUpdate(
        { version: '0.2.0', zipUrl: VALID_ZIP_URL, checksum: 'not-a-sha256' },
        driver,
        '0.1.7',
      ),
    ).rejects.toThrow(/SHA-256/i);

    expect(driver.download).not.toHaveBeenCalled();

    await applyOtaUpdate(
      { version: '0.2.0', zipUrl: VALID_ZIP_URL, checksum: VALID_SHA256 },
      driver,
      '0.1.7',
    );
    expect(driver.download).toHaveBeenCalledWith({
      url: VALID_ZIP_URL,
      version: '0.2.0',
      checksum: VALID_SHA256,
    });
    expect(driver.set).toHaveBeenCalledWith({ id: 'bundle-1' });
  });
});
