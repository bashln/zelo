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
  if (manifest.includes('android.permission.INTERNET')) {
    failures.push('AndroidManifest.xml não pode declarar android.permission.INTERNET');
  }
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

const pkg = read('package.json');
if (pkg && pkg.includes('@capgo/capacitor-updater')) {
  failures.push('package.json não pode incluir @capgo/capacitor-updater');
}

const pluginsJson = read('android/app/src/main/assets/capacitor.plugins.json');
if (pluginsJson && pluginsJson.includes('capacitor-updater')) {
  failures.push('capacitor.plugins.json não pode registrar capacitor-updater');
}

const distIndex = read('dist/index.html');
if (distIndex && !distIndex.includes('http-equiv="Content-Security-Policy"')) {
  failures.push('dist/index.html precisa incluir Content-Security-Policy');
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
