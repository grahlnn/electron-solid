import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { platform } from "./platform";

export const applicationScheme = "app";
const applicationHost = "renderer";
const applicationOrigin = `${applicationScheme}://${applicationHost}`;
export const applicationEntry = `${applicationOrigin}/index.html`;
export type AppUrlPolicy =
  | Readonly<{ mode: "development"; origin: string; protocol: "http:" | "https:" }>
  | Readonly<{ mode: "production" }>;

export function createAppUrlPolicy(devUrl?: string): AppUrlPolicy {
  if (devUrl === undefined) return { mode: "production" };
  const url = new URL(devUrl);
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password
  ) {
    throw new Error("The development URL must use HTTP(S) on 127.0.0.1 without credentials");
  }
  return { mode: "development", origin: url.origin, protocol: url.protocol };
}

function rendererPath(rawUrl: string): string | undefined {
  const url = URL.parse(rawUrl);
  if (
    url?.protocol !== `${applicationScheme}:` ||
    url.host !== applicationHost ||
    url.username ||
    url.password ||
    !rawUrl.startsWith(applicationOrigin)
  )
    return;
  // Read the original path before URL normalization removes dot segments.
  const match = /^(\/[^?#]*)?(?:[?#].*)?$/.exec(rawUrl.slice(applicationOrigin.length));
  if (!match) return;
  try {
    const decoded = decodeURIComponent(match[1] ?? "/");
    if (
      /[\\:]/.test(decoded) ||
      [...decoded].some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ) ||
      decoded.startsWith("//") ||
      decoded.split("/").some((part) => part !== "" && /[. ]$/.test(part))
    )
      return;
    return decoded;
  } catch {
    return;
  }
}

export function isAllowedAppUrl(rawUrl: string, policy: AppUrlPolicy): boolean {
  if (policy.mode === "production") {
    const pathname = rendererPath(rawUrl);
    return pathname === "/" || pathname === "/index.html";
  }
  const url = URL.parse(rawUrl);
  return (
    !!url &&
    !url.username &&
    !url.password &&
    url.protocol === policy.protocol &&
    url.origin === policy.origin
  );
}

export function resolveRendererFile(rawUrl: string, distDir: string): string | undefined {
  const pathname = rendererPath(rawUrl);
  if (!pathname) return;
  const candidate = path.resolve(distDir, pathname === "/" ? "index.html" : pathname.slice(1));
  if (isInsideDirectory(distDir, candidate)) return candidate;
}

function isInsideDirectory(directory: string, file: string) {
  const relative = path.relative(platform.pathKey(directory), platform.pathKey(file));
  return (
    relative &&
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative)
  );
}

export async function findRendererFile(rawUrl: string, distDir: string) {
  const candidate = resolveRendererFile(rawUrl, distDir);
  if (!candidate) return;
  try {
    const [directory, file] = await Promise.all([realpath(distDir), realpath(candidate)]);
    if (isInsideDirectory(directory, file) && (await stat(file)).isFile()) return file;
  } catch {
    return;
  }
}

export function isAllowedExternalUrl(rawUrl: string): boolean {
  const url = URL.parse(rawUrl);
  return (
    !!url && !url.username && !url.password && ["http:", "https:", "mailto:"].includes(url.protocol)
  );
}

export function buildContentSecurityPolicy(
  policy: AppUrlPolicy,
  delivery: "header" | "meta" = "header",
): string {
  const dev = policy.mode === "development";
  const assets = dev ? policy.origin : "'self'";
  const connect = dev ? [policy.origin, policy.origin.replace(/^http/, "ws")].join(" ") : "'none'";
  return [
    "default-src " + assets,
    "script-src " + assets,
    "style-src " + assets,
    "connect-src " + connect,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    ...(delivery === "header" ? ["frame-ancestors 'none'"] : []),
  ].join("; ");
}
