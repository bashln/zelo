# Política de Privacidade — Zelo

**Última atualização:** 2 de dezembro de 2026

O **Zelo** foi construído para ser **100% offline por arquitetura**. Nós não operamos servidores, não coletamos dados pessoais e não usamos ferramentas de análise, anúncios ou telemetria.

## 1. Quais dados coletamos?

**Nenhum.** O aplicativo funciona **100% offline no uso diário** — rotinas, horários e notificações nunca saem do aparelho.

- A permissão `INTERNET` é usada **exclusivamente sob demanda**, somente quando você toca em *Ajustes → Atualizações do Zelo → Verificar/Atualizar* para consultar e baixar uma nova versão oficial em `github.com/bashln/zelo`.
- Não há verificação automática em segundo plano ao abrir o app, e a telemetria do plugin de atualização está desativada (`statsUrl: ''`).

## 2. Onde ficam os seus dados?

Todas as rotinas, horários, notas e preferências (como horário de descanso, tema e fonte) ficam armazenados **exclusivamente na memória local do seu dispositivo** (`localStorage` da WebView privada do aplicativo).

- **Sem nuvem:** não há conta, login ou sincronização remota.
- **Sem backup automático em nuvem:** o aplicativo define `android:allowBackup="false"` para evitar que anotações pessoais (incluindo medicamentos e dosagens) sejam copiadas automaticamente para serviços de backup em nuvem sem sua ação explícita.
- **Privacidade na tela de bloqueio:** o canal de notificações usa visibilidade privada (`VISIBILITY_PRIVATE`) e você pode ativar o modo **Notificações discretas** em *Ajustes → Privacidade e dados* para ocultar o nome e os detalhes das rotinas nos alertas.

## 3. Permissões usadas no Android

O Zelo solicita apenas o estritamente necessário para disparar lembretes locais:

| Permissão | Finalidade |
| --- | --- |
| `POST_NOTIFICATIONS` | Exibir alertas locais das suas rotinas |
| `SCHEDULE_EXACT_ALARM` | Disparar lembretes no horário exato, mesmo com economia de bateria |
| `RECEIVE_BOOT_COMPLETED` | Reagendar seus lembretes locais após reiniciar o celular |
| `WAKE_LOCK` | Acordar o agendador de notificações no instante do alerta |
| `INTERNET` | Exclusivo para verificação/atualização OTA sob demanda via GitHub Releases (`github.com/bashln/zelo`) |

Nenhuma permissão de localização, contatos, câmera, microfone ou arquivos externos é solicitada.

## 4. Como apagar seus dados (LGPD)

Você tem controle total sobre os dados armazenados no seu aparelho:

- Para remover uma rotina específica e seu histórico de marcações, toque na rotina e escolha **Excluir**.
- Para apagar tudo de uma vez (rotinas, histórico, ajustes e alertas agendados), vá em **Ajustes → Privacidade e dados → Apagar tudo**.
- Desinstalar o aplicativo também remove todos os dados locais.

## 5. Aviso importante sobre uso em saúde

O Zelo é uma ferramenta pessoal de organização de rotinas. **Não é um dispositivo médico** e não substitui orientação profissional nem sistemas clínicos de alerta. Restrições de bateria do fabricante ou permissões negadas no Android podem atrasar notificações locais.

## 6. Transparência e contato

O código-fonte do Zelo é aberto para auditoria pública em `github.com/bashln/zelo`. Dúvidas ou relatos relacionados à privacidade e segurança podem ser abertos via *Issues* ou *Security Advisories* no repositório.
