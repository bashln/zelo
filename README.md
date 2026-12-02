# Zelo

App **Android 100% offline por arquitetura** de lembretes por intervalo de horas que respeitam o seu descanso.

## Privacidade e segurança em primeiro lugar

- **Sem permissão de internet:** o Zelo não declara `android.permission.INTERNET`, não envia telemetria, não possui rastreadores e não usa servidores externos.
- **Dados apenas no seu aparelho:** `android:allowBackup="false"` impede que nomes de rotinas ou medicamentos sejam enviados para backups em nuvem sem seu controle.
- **Alertas privados:** notificações configuradas com `VISIBILITY_PRIVATE` na tela de bloqueio, além de opção **Notificações discretas** em *Ajustes*.
- **Apagamento completo:** botão *Apagar tudo* em *Ajustes → Privacidade e dados* remove rotinas, histórico e alertas agendados.
- Leia a [Política de Privacidade](./PRIVACY.md) e a [Política de Segurança](./SECURITY.md).

## O que faz

- **Recorrência por intervalo real ou vezes ao dia:** `2x`, `4x`, `6x`, `8x` ao dia ou qualquer intervalo personalizado em horas/minutos.
- **Não Perturbe com contagem contínua:** durante a janela de silêncio (ex.: `21:00–07:00`), o Zelo continua contando o ciclo em silêncio e só notifica na próxima instância fora do descanso (ou ao acordar / sempre avisar, configurável por rotina).
- **Dois modos por rotina:**
  - **Mesmos horários:** mantém a grade fixa (`08h, 12h, 16h, 20h`) mesmo se você atrasar.
  - **Contar após fazer:** conta o próximo intervalo a partir de quando você marcou *Já fiz*.
- **Notificações locais nativas no Android:** funciona 100% offline usando `@capacitor/local-notifications` com ações rápidas (**Feito** e **Adiar 15m**) direto na notificação.

> **Aviso:** o Zelo é um apoio pessoal de rotina e não é um dispositivo médico. Em Android 12+, ative *Alarmes e lembretes* nos Ajustes do app para evitar atrasos causados pela economia de bateria.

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

O APK sai em `android/app/build/outputs/apk/debug/app-debug.apk`. Releases oficiais são compiladas e assinadas via `.github/workflows/android-apk.yml`, acompanhadas de `SHA256SUMS.txt`.
