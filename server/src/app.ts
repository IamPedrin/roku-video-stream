import express from "express";
import type { Express } from "express";
import cors from "cors";
import helmet from "helmet";
import type { ServerConfig } from "./config/env.ts";
import { requestLogger } from "./middlewares/requestLogger.ts";
import { errorHandler, notFoundHandler } from "./middlewares/errorHandler.ts";
import { CatalogService } from "./services/catalog.service.ts";
import { HlsService } from "./services/hls.service.ts";
import { MediaService } from "./services/media.service.ts";
import { ProbeService } from "./services/probe.service.ts";
import { StreamService } from "./services/stream.service.ts";
import { VideoController } from "./controllers/video.controller.ts";
import { createHealthRoutes } from "./routes/health.routes.ts";
import { createVideoRoutes } from "./routes/video.routes.ts";

export interface AppDependencies {
  config: ServerConfig;
  hostIp: string;
  catalogService?: CatalogService;
  mediaService?: MediaService;
  enableLogging?: boolean;
  enableProbe?: boolean;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  const baseUrl = `http://${deps.hostIp}:${deps.config.port}`;

  const catalogService = deps.catalogService ?? new CatalogService(deps.config.mediaDir);
  const mediaService =
    deps.mediaService ??
    new MediaService({
      streamService: new StreamService(),
      probeService: new ProbeService({
        cacheDir: deps.config.transcodeCacheDir,
        enabled: deps.enableProbe ?? true,
      }),
      hlsService: new HlsService({
        cacheDir: deps.config.transcodeCacheDir,
      }),
    });

  const videoController = new VideoController({
    catalogService,
    mediaService,
    baseUrl,
  });

  app.disable("x-powered-by");

  // Keep headers LAN-streaming friendly (no compression middleware on binary video streams)
  app.use(
    helmet({
      crossOriginResourcePolicy: false,
      contentSecurityPolicy: false,
    }),
  );
  app.use(cors());

  if (deps.enableLogging !== false) {
    app.use(requestLogger);
  }

  app.use(
    createHealthRoutes({
      hostIp: deps.hostIp,
      port: deps.config.port,
      mediaDir: deps.config.mediaDir,
      catalogService,
    }),
  );
  app.use(createVideoRoutes(videoController));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
