# Zelo

App **Android 100% offline-first** de lembretes por intervalo de horas que respeitam o seu descanso.

## O que faz

- **Recorrência por intervalo real:** a cada 2h, 4h, 6h, 8h ou qualquer intervalo personalizado em horas/minutos.
- **Não Perturbe com contagem contínua:** durante a janela de silêncio (ex: `21:00–07:00`), o Zelo continua contando o ciclo em silêncio e só notifica na próxima instância fora do descanso (ex: fez às `20:00` → silencia `00:00` e `04:00` → lembra às `08:00`).
- **Dois modos por rotina:**
  - **Grade fixa:** mantém os horários (`08h, 12h, 16h, 20h`) mesmo se você atrasar.
  - **Após concluir:** conta o próximo intervalo a partir de quando você marcou *Feito*.
- **Notificações locais nativas no Android:** funciona 100% offline usando `@capacitor/local-notifications` com ações rápidas (**Feito** e **Adiar 15m**) direto na notificação.

## Desenvolvimento e build Android

```bash
npm install
npm test
npm run typecheck
```

### Pré-visualizar a interface localmente (sem servidor/backend)
```bash
npm run dev
```

### Sincronizar e gerar APK Android
Com Android Studio / Android SDK instalados:
```bash
npm run android:sync
cd android && ./gradlew assembleDebug
```
O APK sai em `android/app/build/outputs/apk/debug/app-debug.apk`.

> Também há um workflow pronto em `.github/workflows/android-apk.yml` que gera e disponibiliza o `app-debug.apk` como artifact no GitHub Actions.
