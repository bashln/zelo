# Contrato de confiança — Zelo

Pirâmide invertida, do mais barato ao mais caro:

1. **Codebase** — API e estrutura que impedem o erro. Mudança de API antes de prompt.
2. **Static** — `checks.tsv` abaixo. Tipos, testes unitários (scheduler, store offline, privacidade de notificações) e build com CSP. Rodam sempre.
3. **Verify** — `trust-check` compara resultado com `baseline.json`. Regressão falha.
4. **Prose** — este arquivo e AGENTS.md. Só para juízo que não vira check.
5. **Humano** — entra em gate falho, ação destrutiva ou segredo. Nunca no diff comum.

## Regras específicas do Zelo
- **Offline por padrão + OTA seguro sob demanda:** o app não faz requisições automáticas em segundo plano; `CapacitorUpdater` opera com `autoUpdate: false` e `statsUrl: ''` (zero telemetria); downloads OTA exigem HTTPS em `github.com/bashln/zelo/releases/download/`, digest `SHA-256` e proteção anti-downgrade; `android:allowBackup="false"`, `usesCleartextTraffic="false"` e CSP em produção (`dist/index.html`).
- **Privacidade de notificações:** o canal nativo usa `visibility: 0` (`VISIBILITY_PRIVATE`), com opção opt-in de notificações discretas.
- **Defaults sem surpresa:** horário de descanso (`quietWindow.enabled`) e modo discreto (`privacy.discreetNotifications`) começam desabilitados (`false`) para novos usuários.
- **Assinatura fixa:** releases `v*` exigem keystore fixa via Secrets no GitHub Actions (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) ou `~/.config/zelo-signing/signing.properties` localmente, e publicam `SHA256SUMS.txt`.
