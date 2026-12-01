# Zelo

Lembretes por intervalo de horas que respeitam o seu descanso.

## O que resolve

- **Recorrência por intervalo real:** a cada 2h, 4h, 6h, 8h ou qualquer intervalo personalizado em horas/minutos.
- **Não Perturbe com contagem contínua:** durante a janela de silêncio (ex: `21:00–07:00`), o Zelo continua contando o ciclo em silêncio e só notifica na próxima instância fora do silêncio (ex: fez às `20:00` → silencia `00:00` e `04:00` → lembra às `08:00`).
- **Dois modos por rotina:**
  - **Grade fixa:** mantém os horários (`08h, 12h, 16h, 20h`) mesmo se você atrasar.
  - **Após concluir:** conta o próximo intervalo a partir de quando você marcou *Feito*.
- **Ações rápidas:** *Feito*, *Adiar (+15m / +30m)* e *Pular* — no app e direto na notificação Web Push no Android.

## Como rodar

```bash
npm install
npm run dev
```

- Frontend (dev): `http://localhost:5173`
- API + Web Push (dev): `http://localhost:3456`

### Produção (um único processo)

```bash
npm run build
npm start
```

O servidor sobe em `http://0.0.0.0:3456` (configurável via `PORT` e `ZELO_DB_PATH`) servindo o PWA e a API com SQLite local (`data/zelo.db`).

> **Dica para Android:** para instalar como PWA e receber Web Push com o navegador fechado, exponha o servidor com HTTPS (ex: Caddy, Cloudflare Tunnel ou Tailscale Serve).

## Testes

```bash
npm test
npm run typecheck
```
