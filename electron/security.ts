import path from "node:path";
import { fileURLToPath } from "node:url";

type DevelopmentPolicy = Readonly<{
  mode: "development";
  origin: string;
  protocol: "http:" | "https:";
}>;

export type AppUrlPolicy =
  | DevelopmentPolicy
  | Readonly<{ mode: "production"; entryPath: string; windows: boolean }>;

export function createAppUrlPolicy({
  devUrl,
  entryHtml,
  platform,
}: {
  devUrl?: string;
  entryHtml: string;
  platform: NodeJS.Platform;
}): AppUrlPolicy {
  if (devUrl !== undefined) {
    const url = new URL(devUrl);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
      throw new Error("The development URL must use HTTP(S) without credentials");
    }
    return { mode: "development", origin: url.origin, protocol: url.protocol };
  }

  const windows = platform === "win32";
  const resolved = (windows ? path.win32 : path.posix).resolve(entryHtml);
  return { mode: "production", entryPath: windows ? resolved.toLowerCase() : resolved, windows };
}

export function isAllowedAppUrl(rawUrl: string, policy: AppUrlPolicy): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.username || url.password) return false;
    if (policy.mode === "development") {
      return url.protocol === policy.protocol && url.origin === policy.origin;
    }
    if (url.protocol !== "file:" || url.hostname) return false;

    // URL canonicalizes dot segments. Reject a parent hop before comparing the local path.
    const [rawPath] = rawUrl
      .trim()
      .replace(/[\t\r\n]/g, "")
      .split(/[?#]/, 1);
    if (/(?:^|[/\\])(?:\.|%2e){2}(?=[/\\]|$)/i.test(rawPath)) return false;

    const localPath = fileURLToPath(url, { windows: policy.windows });
    return (policy.windows ? localPath.toLowerCase() : localPath) === policy.entryPath;
  } catch {
    return false;
  }
}

export function buildContentSecurityPolicy(
  policy: DevelopmentPolicy | { mode: "production" },
  delivery: "header" | "meta" = "header",
): string {
  const dev = policy.mode === "development";
  const assets = dev ? policy.origin : "'self'";
  const webSocket = dev ? policy.origin.replace(/^http/, "ws") : "";
  return [
    `default-src ${assets}`,
    `script-src ${assets}`,
    `style-src ${assets}`,
    `connect-src ${dev ? `${assets} ${webSocket}` : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    ...(delivery === "header" ? ["frame-ancestors 'none'"] : []),
  ].join("; ");
}
