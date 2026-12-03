import { loadConfig } from "./config/env.ts";
import { detectLocalIpv4 } from "./utils/network.ts";
import { CatalogService } from "./services/catalog.service.ts";
import { HlsService } from "./services/hls.service.ts";
import { MediaService } from "./services/media.service.ts";
import { ProbeService } from "./services/probe.service.ts";
import { StreamService } from "./services/stream.service.ts";
import { createApp } from "./app.ts";

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const hostIp = detectLocalIpv4(config.hostIp);
  const baseUrl = `http://${hostIp}:${config.port}`;

  const catalogService = new CatalogService(config.mediaDir);
  await catalogService.verifyMediaDir();
  const initialVideos = await catalogService.listVideos();

  const mediaService = new MediaService({
    streamService: new StreamService(),
    probeService: new ProbeService({ cacheDir: config.transcodeCacheDir }),
    hlsService: new HlsService({ cacheDir: config.transcodeCacheDir }),
  });

  const app = createApp({
    config,
    hostIp,
    catalogService,
    mediaService,
  });

  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log("==========================================================");
    console.log(" Roku Local Video Stream Server (Direct Play + HLS Auto)");
    console.log("==========================================================");
    console.log(` Listening on : 0.0.0.0:${config.port}`);
    console.log(` LAN URL      : ${baseUrl}`);
    console.log(` Health check : ${baseUrl}/health`);
    console.log(` Videos JSON  : ${baseUrl}/videos`);
    console.log(` Media folder : ${config.mediaDir}`);
    console.log(` Indexed files: ${initialVideos.length} video(s) (.mp4 / .mkv)`);
    console.log("==========================================================");

    // Warm up ffprobe codec cache in background so Roku GET /videos responds instantly
    const startedAt = Date.now();
    void mediaService
      .warmupProbeCache(initialVideos)
      .then(({ directCount, hlsCount }) => {
        console.log(
          `[ProbeService] Cache ready in ${Date.now() - startedAt}ms -> ${directCount} Direct Play, ${hlsCount} HLS audio-fallback`,
        );
      })
      .catch((err) => {
        console.warn("[ProbeService] Warmup warning:", err);
      });
  });

  const shutdown = (signal: string) => {
    console.log(`\n[Server] Received ${signal}, shutting down gracefully...`);
    void mediaService.shutdown().finally(() => {
      server.close(() => {
        console.log("[Server] HTTP server closed.");
        process.exit(0);
      });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  console.error("[Server] Failed to start:", err instanceof Error ? err.message : err);
  process.exit(1);
});
