import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const configDir = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(configDir, "..", "..");
const envFilePath = path.join(serverRoot, ".env");

dotenv.config({ path: envFilePath });

export interface ServerConfig {
  port: number;
  mediaDir: string;
  hostIp: string;
  transcodeCacheDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawPort = env.PORT?.trim() || "3000";
  const port = Number.parseInt(rawPort, 10);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: "${rawPort}". Expected integer between 1 and 65535.`);
  }

  const rawMediaDir = env.MEDIA_DIR?.trim();
  if (!rawMediaDir) {
    throw new Error('MEDIA_DIR is required. Configure it in server/.env (e.g., MEDIA_DIR=C:\\Videos).');
  }

  const rawCacheDir = env.TRANSCODE_CACHE_DIR?.trim() || "./.transcode-cache";

  return {
    port,
    mediaDir: path.resolve(rawMediaDir),
    hostIp: env.HOST_IP?.trim() || "",
    transcodeCacheDir: path.resolve(serverRoot, rawCacheDir),
  };
}
