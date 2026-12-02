# Política de Segurança — Zelo

## Garantias de arquitetura

- **Zero acesso à rede:** o APK Android não declara `android.permission.INTERNET` e aplica `Content-Security-Policy` restrita em produção (`connect-src 'self'`, `script-src 'self'`).
- **Sem telemetria nem código remoto (OTA):** todas as atualizações ocorrem exclusivamente por APK assinado com chave fixa ou distribuição em loja oficial, acompanhadas de `SHA256SUMS.txt` nas releases.
- **Proteção de dados locais:** `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, canal de notificação com `VISIBILITY_PRIVATE` e modo opcional de notificações discretas.

## Como verificar a integridade do APK

Baixe o `.apk` e o arquivo `SHA256SUMS.txt` da mesma release e valide localmente:

```bash
sha256sum -c SHA256SUMS.txt
```

## Como reportar vulnerabilidades

Se encontrar uma falha de segurança ou privacidade, evite expor detalhes exploráveis em público antes da correção. Use o recurso **Security → Report a vulnerability** (GitHub Security Advisories) no repositório `bashln/zelo`.
