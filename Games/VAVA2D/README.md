# VAVA2D

Arena de tiro 2D top-down multiplayer para jogar no navegador com amigos.

- Canvas 2D puro, arte vetorial desenhada em código
- Servidor autoritativo Node.js + WebSocket
- Predição local, reconciliação e interpolação
- Salas por link, FFA, dash, obstáculos e HUD completo

## Modo Horda (co-op contra zumbis)

No briefing (10 s), além do mapa, a sala vota o modo: **FFA** ou **Horda**.
Horda só passa com **maioria estrita** da sala; **abstenção conta como FFA**.
O clique no mapa carrega junto o modo atual (padrão FFA).

- Co-op de 2 a 8 contra ondas infinitas de zumbis (servidor é autoridade).
- Onda 1 começa após ~5 s de preparação; a onda termina quando o último
  zumbi morre; entre ondas há escolha de carta (10 s, fim antecipado).
- Tipos: Errante (O1), Corredor (O2), Brutamontes (O4), Cuspidor (O6) e o
  chefe **Colosso** a cada 5 ondas (matá-lo limpa a onda e a run continua).
- Reservas compartilhadas: 2 + ceil(jogadores/2), máx. 6. Com reserva, morte
  respawna em 5 s com vida cheia; sem reserva, fica caído até o fim da onda
  (volta com 50). Onda limpa dá +1 reserva. Equipe toda caída = derrota.
- Fogo amigo desligado (balas, granadas e chamas só ferem zumbis); o duelo
  não existe na Horda; cartas e drops/powerups seguem valendo.
- Quem entra no meio vira reforço na onda atual, com proteção de spawn.
- Resultado (8 s): onda alcançada, tempo sobrevivido, abates e MVP; o grupo
  volta para a mesma sala do Hub. Se o último jogador sair, a sala encerra
  como abandono. Sem recorde persistente.
- Anti-stall: zumbi preso sem progresso teleporta para perto do vivo mais
  próximo (cuspidor segurando posição e chefe em investida não teleportam).

## Sons (WebAudio, sem assets nem dependência nova)

Tudo sintetizado em código (`packages/client/src/audio.ts`, fiação em
`game.ts` por evento do servidor). Sem corte: cada som pedido existe.

- tiro (`shot`), explosão (`explosion`, já existia)
- acerto próprio (`hit` com `by` = você) e abate de zumbi próprio (`zombieKill`)
- abate/óbito envolvendo você (`kill`)
- coleta própria (`dropPickup`, `powerupPickup`)
- onda da Horda (`waveStart`, `waveClear`, `bossSpawn`, `bossDown`)
- duelo (`duelStart`, `duelEnd`)

## Rodar

```bash
npm install
npm run dev
```

Ou use o script, que instala o que falta, sobe tudo e **encerra o servidor no
Ctrl+C** (sem sobrar processo nem porta presa):

```bash
./start.sh          # cliente + servidor (dev, hot reload)
./start.sh lan      # build + servidor de produção na porta 3000
./start.sh stop     # libera as portas 3000/5173 se algo sobrar
./start.sh help     # todos os modos
```

Abra <http://localhost:5173> e crie uma sala.

Para jogar na rede local:

```bash
npm run build
npm start
```

A documentação completa está em [`docs/`](./docs/README.md), incluindo arquitetura,
game design, protocolo de rede e plano de implementação.
