import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import pkg from '../../package.json' with { type: 'json' };

export const APP_VERSION: string = pkg.version;
export const GITHUB_REPO = 'bashln/zelo';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export interface GithubReleaseAsset {
  name: string;
  browser_download_url: string;
  digest?: string | null;
}

export interface GithubReleasePayload {
  tag_name?: string;
  html_url?: string;
  body?: string;
  assets?: GithubReleaseAsset[];
}

export interface OtaUpdateInfo {
  version: string;
  zipUrl: string;
  checksum: string;
  apkUrl?: string;
  releaseUrl?: string;
  notes?: string;
}

export type OtaCheckResult =
  | { status: 'up-to-date'; currentVersion: string }
  | { status: 'update-available'; currentVersion: string } & OtaUpdateInfo
  | { status: 'unavailable'; reason: string };

export interface OtaDriver {
  download(opts: { url: string; version: string; checksum: string }): Promise<{ id: string }>;
  set(opts: { id: string }): Promise<void>;
}

function normalizeVersion(v: string): [number, number, number] {
  const clean = v.trim().replace(/^v/i, '').split('-')[0] ?? '0.0.0';
  const parts = clean.split('.').map((p) => Number.parseInt(p, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function compareSemver(a: string, b: string): number {
  const va = normalizeVersion(a);
  const vb = normalizeVersion(b);
  for (let i = 0; i < 3; i++) {
    const diff = (va[i] ?? 0) - (vb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function parseGithubReleaseForOta(
  release: GithubReleasePayload,
  currentVersion = APP_VERSION,
): OtaCheckResult {
  const rawTag = release.tag_name?.trim();
  if (!rawTag) {
    return { status: 'unavailable', reason: 'Nenhuma versão publicada ainda.' };
  }

  const latestVersion = rawTag.replace(/^v/i, '');
  if (compareSemver(latestVersion, currentVersion) <= 0) {
    return { status: 'up-to-date', currentVersion };
  }

  const assets = release.assets ?? [];
  const zipAsset = assets.find((a) => /zelo-ota.*\.zip$/i.test(a.name) || a.name.endsWith('.zip'));
  const apkAsset = assets.find((a) => a.name.endsWith('.apk'));

  if (!zipAsset) {
    return {
      status: 'unavailable',
      reason: `Versão ${latestVersion} encontrada, mas sem pacote OTA (.zip).`,
    };
  }

  const checksum = (zipAsset.digest ?? '').trim().replace(/^sha256:/i, '');
  if (!/^[a-f0-9]{64}$/i.test(checksum)) {
    return {
      status: 'unavailable',
      reason: `Versão ${latestVersion} sem assinatura SHA-256 disponível.`,
    };
  }

  return {
    status: 'update-available',
    currentVersion,
    version: latestVersion,
    zipUrl: zipAsset.browser_download_url,
    checksum,
    apkUrl: apkAsset?.browser_download_url,
    releaseUrl: release.html_url,
    notes: release.body?.trim(),
  };
}

export async function checkForOtaUpdate(currentVersion = APP_VERSION): Promise<OtaCheckResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(LATEST_RELEASE_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });

    if (res.status === 404) {
      return {
        status: 'unavailable',
        reason: 'Nenhuma release pública disponível ainda no GitHub.',
      };
    }
    if (!res.ok) {
      return {
        status: 'unavailable',
        reason: `Não foi possível verificar agora (HTTP ${res.status}).`,
      };
    }

    const payload = (await res.json()) as GithubReleasePayload;
    return parseGithubReleaseForOta(payload, currentVersion);
  } catch {
    return {
      status: 'unavailable',
      reason: 'Sem conexão com a internet no momento.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export const capacitorOtaDriver: OtaDriver = {
  async download({ url, version, checksum }) {
    const bundle = await CapacitorUpdater.download({ url, version, checksum });
    return { id: bundle.id };
  },
  async set({ id }) {
    await CapacitorUpdater.set({ id });
  },
};

export async function notifyOtaAppReady(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch (err) {
    console.error('[zelo:ota] notifyAppReady failed:', err);
  }
}

export async function applyOtaUpdate(
  update: Pick<OtaUpdateInfo, 'version' | 'zipUrl' | 'checksum'>,
  driver: OtaDriver = capacitorOtaDriver,
): Promise<void> {
  const bundle = await driver.download({
    url: update.zipUrl,
    version: update.version,
    checksum: update.checksum,
  });
  await driver.set({ id: bundle.id });
}
