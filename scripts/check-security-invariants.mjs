#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const failures = [];

function read(relPath) {
  const full = resolve(root, relPath);
  if (!existsSync(full)) {
    failures.push(`Arquivo obrigatório ausente: ${relPath}`);
    return null;
  }
  return readFileSync(full, 'utf8');
}

const manifest = read('android/app/src/main/AndroidManifest.xml');
if (manifest) {
  if (!manifest.includes('android:allowBackup="false"')) {
    failures.push('AndroidManifest.xml deve definir android:allowBackup="false"');
  }
  if (!manifest.includes('android:usesCleartextTraffic="false"')) {
    failures.push('AndroidManifest.xml deve definir android:usesCleartextTraffic="false"');
  }
  if (!manifest.includes('android:networkSecurityConfig="@xml/network_security_config"')) {
    failures.push('AndroidManifest.xml deve referenciar @xml/network_security_config');
  }
}

const netConfig = read('android/app/src/main/res/xml/network_security_config.xml');
if (netConfig && !netConfig.includes('cleartextTrafficPermitted="false"')) {
  failures.push('network_security_config.xml deve definir cleartextTrafficPermitted="false"');
}

const capConfig = read('capacitor.config.ts');
if (capConfig) {
  if (!capConfig.includes('autoUpdate: false')) {
    failures.push('capacitor.config.ts deve definir CapacitorUpdater.autoUpdate: false');
  }
  if (!capConfig.includes("statsUrl: ''")) {
    failures.push("capacitor.config.ts deve desativar telemetria com statsUrl: ''");
  }
}

const otaSource = read('src/client/ota.ts');
if (otaSource) {
  if (!otaSource.includes('https://github.com/${GITHUB_REPO}/releases/download/')) {
    failures.push('src/client/ota.ts deve restringir downloads ao repositório oficial via HTTPS');
  }
  if (!otaSource.includes('SHA256_HEX_RE')) {
    failures.push('src/client/ota.ts deve exigir assinatura SHA-256');
  }
}

const distIndex = read('dist/index.html');
if (distIndex) {
  if (!distIndex.includes('http-equiv="Content-Security-Policy"')) {
    failures.push('dist/index.html precisa incluir Content-Security-Policy');
  }
  if (distIndex.includes('connect-src *') || distIndex.includes('unsafe-eval')) {
    failures.push('dist/index.html não pode usar connect-src * ou unsafe-eval na CSP');
  }
}

read('PRIVACY.md');
read('SECURITY.md');

if (failures.length > 0) {
  console.error('Security & privacy invariants FAILED:');
  for (const msg of failures) {
    console.error(`  - ${msg}`);
  }
  process.exit(1);
}

console.log('Security & privacy invariants OK');
