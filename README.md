# Roku Local Video Stream

Aplicação minimalista de streaming local na rede Wi-Fi doméstica (estilo Plex/Jellyfin), composta por:

1. **Servidor Local (`/server` — Node.js + TypeScript + Express):** Varre recursivamente uma pasta de vídeos (`.mp4` e `.mkv`), inspeciona codecs com `ffprobe` (com cache), entrega mídia em **Direct Play** com suporte completo a HTTP Range Requests (`206 Partial Content`) e aciona **HLS sob demanda com FFmpeg** (`-c:v copy -c:a aac`) automaticamente quando encontra áudio incompatível na Roku.
2. **Aplicativo Cliente (`/roku-app` — BrightScript + SceneGraph):** Lista os vídeos via `Task` assíncrona (`roUrlTransfer`), exibe em `LabelList` FHD (`1920x1080`) e reproduz no player nativo `<Video>` com gerenciamento explícito de foco.

---

## Pré-requisitos (Windows)

- **Node.js 22.18+** (testado em `v26.13.1`)
- **FFmpeg + FFprobe** no `PATH`
- **TV Roku** com *Developer Mode* habilitado na mesma rede Wi-Fi

> **Nota no PowerShell:** caso a política de execução bloqueie `npm.ps1`, utilize `npm.cmd`.

---

## 1. Configurar e Rodar o Servidor (`/server`)

```powershell
cd server
npm.cmd install
Copy-Item .env.example .env
```

Edite `server/.env`:

```env
PORT=3000
MEDIA_DIR=C:\Users\Admin\Videos\Animes
HOST_IP=
TRANSCODE_CACHE_DIR=./.transcode-cache
```

Inicie o servidor:

```powershell
npm.cmd run dev
```

### Liberar a porta no Windows Defender Firewall (PowerShell como Administrador)

```powershell
New-NetFirewallRule -DisplayName "Roku Local Video Stream (TCP 3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
```

### Rotas disponíveis

- `GET /health` — status, IPv4 LAN detectado e total de vídeos
- `GET /videos` — catálogo JSON pronto para `ContentNode` (`id`, `title`, `folder`, `streamUrl`, `streamFormat`, `playbackMode`, `videoCodec`, `audioCodec`)
- `GET /stream/:id` e `HEAD /stream/:id` — Direct Play com `206 Partial Content` (incluindo suffix ranges `bytes=-N`)
- `GET /hls/:id/:fileName` — playlist `index.m3u8` e segmentos `seg_XXXXX.ts` gerados sob demanda pelo FFmpeg

---

## 2. Empacotar e Instalar o App na TV Roku (`/roku-app`)

1. Confira o IP e a porta do PC em `roku-app/source/config.brs`.
2. Gere `dist/roku-channel.zip` (com `manifest`, `source/` e `components/` na raiz e separadores POSIX `/`):
   ```powershell
   cd server
   npm.cmd run package:roku
   ```
3. Acesse `http://<IP_DA_ROKU>` no navegador (usuário `rokudev`), envie `dist/roku-channel.zip` e clique em **Install / Replace**.

### Logs da Roku em tempo real (porta `8085`)

```powershell
$c = New-Object System.Net.Sockets.TcpClient("<IP_DA_ROKU>", 8085)
$r = New-Object System.IO.StreamReader($c.GetStream())
while ($c.Connected) { $l = $r.ReadLine(); if ($null -ne $l) { Write-Host $l } }
```

### Controles no app Roku

- **Setas cima/baixo:** navega na lista de vídeos
- **OK:** inicia a reprodução (ou recarrega em tela de erro)
- **Play/Pause, Avançar, Voltar:** controle nativo do player `<Video>`
- **Back:** encerra o player e devolve o foco para a lista
- **`*` (Options):** recarrega o catálogo do servidor sem reiniciar o canal

---

## 3. Verificação e Testes

```powershell
cd server
npm.cmd run typecheck
npm.cmd test
```
