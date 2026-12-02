# Política de Segurança — Zelo

## Garantias de arquitetura

- **Zero telemetria e rede estritamente sob demanda:** o app funciona 100% offline no uso diário, sem verificação em segundo plano. A permissão `INTERNET` é usada exclusivamente quando o usuário toca em *Verificar/Atualizar* em *Ajustes*, com `Content-Security-Policy` restrita (`connect-src 'self' https://api.github.com`) e telemetria do updater desativada (`statsUrl: ''`).
- **Atualizações OTA verificadas (SHA-256 + anti-downgrade):** pacotes `.zip` são aceitos apenas via HTTPS de `https://github.com/bashln/zelo/releases/download/`, exigem digest `SHA-256` válido e bloqueiam versões inferiores ou iguais à instalada. Releases também acompanham `SHA256SUMS.txt` e APK assinado com chave fixa.
- **Proteção de dados locais:** `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, canal de notificação com `VISIBILITY_PRIVATE` e modo opcional de notificações discretas.

## Como verificar a integridade do APK

Baixe o `.apk` e o arquivo `SHA256SUMS.txt` da mesma release e valide localmente:

```bash
sha256sum -c SHA256SUMS.txt
```

## Como reportar vulnerabilidades

Se encontrar uma falha de segurança ou privacidade, evite expor detalhes exploráveis em público antes da correção. Use o recurso **Security → Report a vulnerability** (GitHub Security Advisories) no repositório `bashln/zelo`.
