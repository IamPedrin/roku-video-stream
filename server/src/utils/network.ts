import os from "node:os";

interface ScoredAddress {
  address: string;
  interfaceName: string;
  score: number;
}

const VIRTUAL_INTERFACE_PATTERNS = [
  /vethernet/i,
  /wsl/i,
  /hyper-v/i,
  /virtualbox/i,
  /vmware/i,
  /docker/i,
  /tailscale/i,
  /zerotier/i,
  /hamachi/i,
  /nordlynx/i,
  /wireguard/i,
  /loopback/i,
  /bluetooth/i,
];

const PREFERRED_INTERFACE_PATTERNS = [/wi-?fi/i, /wlan/i, /wireless/i, /ethernet/i, /en0/i];

function scoreInterface(name: string, address: string): number {
  let score = 0;

  // Prefer standard RFC 1918 home LAN ranges
  if (address.startsWith("192.168.")) {
    score += 50;
  } else if (address.startsWith("10.")) {
    score += 35;
  } else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(address)) {
    score += 25;
  } else if (address.startsWith("169.254.")) {
    score -= 100; // APIPA link-local
  }

  if (PREFERRED_INTERFACE_PATTERNS.some((pattern) => pattern.test(name))) {
    score += 40;
  }

  if (VIRTUAL_INTERFACE_PATTERNS.some((pattern) => pattern.test(name))) {
    score -= 80;
  }

  return score;
}

/**
 * Detects the best local IPv4 address for LAN streaming (prioritizing Wi-Fi/Ethernet
 * over virtual adapters like WSL, Hyper-V, or VPNs).
 */
export function detectLocalIpv4(preferredHost?: string): string {
  const override = preferredHost?.trim();
  if (override) {
    return override;
  }

  const interfaces = os.networkInterfaces();
  const candidates: ScoredAddress[] = [];

  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;

    for (const entry of entries) {
      const isIpv4 = entry.family === "IPv4";
      if (!isIpv4 || entry.internal) continue;

      candidates.push({
        address: entry.address,
        interfaceName,
        score: scoreInterface(interfaceName, entry.address),
      });
    }
  }

  if (candidates.length === 0) {
    return "127.0.0.1";
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? "127.0.0.1";
}
