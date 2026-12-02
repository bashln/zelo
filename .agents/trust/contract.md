# Contrato de confiança — Zelo

Pirâmide invertida, do mais barato ao mais caro:

1. **Codebase** — API e estrutura que impedem o erro. Mudança de API antes de prompt.
2. **Static** — `checks.tsv` abaixo. Tipos, testes unitários (scheduler, store offline, OTA checksum) e build. Rodam sempre.
3. **Verify** — `trust-check` compara resultado com `baseline.json`. Regressão falha.
4. **Prose** — este arquivo e AGENTS.md. Só para juízo que não vira check.
5. **Humano** — entra em gate falho, ação destrutiva ou segredo. Nunca no diff comum.

## Regras específicas do Zelo
- **OTA nativo:** `CapacitorUpdater.download` exige `checksum` SHA-256 hex (64 chars) extraído de `asset.digest` da GitHub Release.
- **Defaults sem surpresa:** horário de descanso começa desabilitado (`enabled: false`) para novos usuários.
- **Assinatura fixa:** releases `v*` exigem keystore fixa via Secrets no GitHub Actions (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) ou `~/.config/zelo-signing/signing.properties` localmente.
