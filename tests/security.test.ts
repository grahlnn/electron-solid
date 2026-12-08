import { describe, expect, test } from "@rstest/core";
import {
  buildContentSecurityPolicy,
  createAppUrlPolicy,
  isAllowedAppUrl,
} from "../electron/security";

describe("I1 and I8: the application URL policy", () => {
  const settings = { entryHtml: "/app/dist/index.html", platform: "linux" } as const;
  const dev = createAppUrlPolicy({ ...settings, devUrl: "http://127.0.0.1:3000/app" });
  const prod = createAppUrlPolicy(settings);

  test.each([
    "http://127.0.0.1:3000.evil.test/",
    "http://127.0.0.1:30001/",
    "http://127.0.0.1:3000@evil.test/",
    "http://user:pass@127.0.0.1:3000/",
    "https://127.0.0.1:3000/",
    "ws://127.0.0.1:3000/",
    "http://localhost:3000/",
    "file:///app/dist/index.html",
    "",
    "/app",
  ])("rejects a URL outside the dev origin: %s", (url) => {
    expect(isAllowedAppUrl(url, dev)).toBe(false);
  });

  test("accepts arbitrary paths on the dev origin and rejects all generated alternate ports", () => {
    for (let port = 2940; port < 3060; port++) {
      expect(isAllowedAppUrl(`http://127.0.0.1:${port}/page?q=${port}#anchor`, dev)).toBe(
        port === 3000,
      );
    }
  });

  test.each([
    "file:///app/dist/other.html",
    "file:///app/dist/INDEX.html",
    "file://attacker/share/evil.html",
    "file:///app/dist/../index.html",
    "file:///app/dist/sub/../index.html",
    "file:///app/dist/%2e%2e/dist/index.html",
    "file:///app/dist/sub/.%2E/index.html",
    "file:///app/dist/a%2Findex.html",
    "http://127.0.0.1:3000/",
  ])("rejects a URL outside the production entry: %s", (url) => {
    expect(isAllowedAppUrl(url, prod)).toBe(false);
  });

  test("handles generated query values and fragments without changing the entry path", () => {
    for (const value of ["", "../", "?q=#", "%2e%2e", "空 格", "x\\y"]) {
      const encoded = encodeURIComponent(value);
      expect(isAllowedAppUrl(`file:///app/dist/index.html?q=${encoded}#${encoded}`, prod)).toBe(
        true,
      );
    }
  });

  test("normalizes Windows drive paths and rejects UNC and alternate folders", () => {
    const windows = createAppUrlPolicy({
      entryHtml: "C:/My App/dist/index.html",
      platform: "win32",
    });
    expect(isAllowedAppUrl("file:///c:/MY%20APP/DIST/INDEX.HTML?test#hash", windows)).toBe(true);
    expect(isAllowedAppUrl("file://nas/My%20App/dist/index.html", windows)).toBe(false);
    expect(isAllowedAppUrl("file:////nas/My%20App/dist/index.html", windows)).toBe(false);
    expect(isAllowedAppUrl("file:///C:/My%20App/dist%2findex.html", windows)).toBe(false);
    expect(isAllowedAppUrl("file:///D:/My%20App/dist/index.html", windows)).toBe(false);
  });

  test("keeps CSP directives aligned with the exact app origin and socket", () => {
    const production = buildContentSecurityPolicy(prod);
    expect(production.split("; ")).toEqual([
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "connect-src 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
    ]);
    expect(buildContentSecurityPolicy(prod, "meta")).toBe(
      production.replace("; frame-ancestors 'none'", ""),
    );
    expect(buildContentSecurityPolicy(dev)).toContain(
      "connect-src http://127.0.0.1:3000 ws://127.0.0.1:3000",
    );
    const tls = createAppUrlPolicy({ ...settings, devUrl: "https://127.0.0.1:3443" });
    expect(buildContentSecurityPolicy(tls)).toContain(
      "connect-src https://127.0.0.1:3443 wss://127.0.0.1:3443",
    );
    expect(buildContentSecurityPolicy(dev)).not.toMatch(/unsafe|\*/);
  });
});
