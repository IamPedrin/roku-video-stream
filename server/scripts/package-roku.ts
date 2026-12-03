import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

interface ZipInputFile {
  zipPath: string;
  data: Buffer;
  mtime: Date;
}

const IGNORED_NAMES = new Set([".git", ".DS_Store", "Thumbs.db", "node_modules"]);

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Builds a standard ZIP archive in memory using DEFLATE and POSIX "/" paths.
 * Guarantees Roku Developer Installer compatibility on Windows (no backslashes,
 * no wrapping parent folder).
 */
function buildZipBuffer(files: ZipInputFile[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.zipPath, "utf-8");
    const crc = zlib.crc32(file.data) >>> 0;
    const compressed = zlib.deflateRawSync(file.data, { level: 6 });
    const { dosTime, dosDate } = toDosTimeDate(file.mtime);

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central dir
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

async function collectFiles(rootDir: string, currentDir: string, out: ZipInputFile[]): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name) || entry.name.endsWith(".zip")) {
      continue;
    }

    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(rootDir, fullPath, out);
      continue;
    }

    if (!entry.isFile()) continue;

    const zipPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
    const [data, stat] = await Promise.all([fs.readFile(fullPath), fs.stat(fullPath)]);
    out.push({ zipPath, data, mtime: stat.mtime });
  }
}

async function main(): Promise<void> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..", "..");
  const rokuAppDir = path.join(repoRoot, "roku-app");
  const distDir = path.join(repoRoot, "dist");
  const outputZip = path.join(distDir, "roku-channel.zip");

  const files: ZipInputFile[] = [];
  await collectFiles(rokuAppDir, rokuAppDir, files);

  const entryNames = new Set(files.map((f) => f.zipPath));
  for (const required of ["manifest", "source/main.brs"]) {
    if (!entryNames.has(required)) {
      throw new Error(`Missing required Roku channel file at archive root: "${required}"`);
    }
  }

  await fs.mkdir(distDir, { recursive: true });
  const zipBuffer = buildZipBuffer(files);
  await fs.writeFile(outputZip, zipBuffer);

  console.log(`[package-roku] Pacote gerado com sucesso: ${outputZip} (${zipBuffer.length} bytes)`);
  console.log("[package-roku] Entradas na raiz do .zip:");
  for (const file of files) {
    console.log(`  - ${file.zipPath} (${file.data.length} bytes)`);
  }
}

main().catch((err) => {
  console.error("[package-roku] Erro ao empacotar canal Roku:", err instanceof Error ? err.message : err);
  process.exit(1);
});
