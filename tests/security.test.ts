import { expect, test } from "@rstest/core";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  applicationEntry,
  buildContentSecurityPolicy,
  createAppUrlPolicy,
  findRendererFile,
  isAllowedAppUrl,
  isAllowedExternalUrl,
  resolveRendererFile,
} from "../electron/security";

const prod = createAppUrlPolicy();
const dev = createAppUrlPolicy("https://127.0.0.1:3000");
const root = path.join(os.tmpdir(), "electron-solid-renderer");
test("production document policy recognizes the application entry and checks the explicit scheme and host", () => {
  for (const url of [applicationEntry, "app://renderer/", applicationEntry + "?test=1#details"]) {
    expect(isAllowedAppUrl(url, prod)).toBe(true);
  }
  for (const url of [
    "file:///dist/index.html",
    "file://server/share/index.html",
    "\\\\server\\share",
    "javascript:alert(1)",
    "data:text/plain,no",
    "about:blank",
    "app://other/index.html",
    "app://user@renderer/index.html",
    "app://renderer:80/index.html",
    "app://renderer/static/app.js",
  ]) {
    expect(isAllowedAppUrl(url, prod)).toBe(false);
  }
});

test("renderer protocol target must be a real regular file under the dist directory", async () => {
  const dist = await mkdtemp(path.join(os.tmpdir(), "electron-solid-protocol-"));
  try {
    await mkdir(path.join(dist, "static"));
    const index = path.join(dist, "index.html");
    await writeFile(index, "<!doctype html>");
    expect(await findRendererFile(applicationEntry, dist)).toBe(await realpath(index));
    expect(await findRendererFile("app://renderer/static", dist)).toBeUndefined();
    expect(await findRendererFile("app://renderer/static/", dist)).toBeUndefined();
    expect(await findRendererFile("app://renderer/missing.js", dist)).toBeUndefined();
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});

test("development document policy requires the precise origin and no credentials", () => {
  expect(isAllowedAppUrl("https://127.0.0.1:3000/path", dev)).toBe(true);
  for (const url of [
    "https://127.0.0.1:3001",
    "https://user@127.0.0.1:3000",
    "https://127.0.0.1.example.com:3000",
    "http://127.0.0.1:3000",
    applicationEntry,
  ]) {
    expect(isAllowedAppUrl(url, dev)).toBe(false);
  }
  expect(() => createAppUrlPolicy("http://example.com")).toThrow();
});

test("renderer files admit decoded assets and reject traversal and malformed paths", () => {
  expect(resolveRendererFile("app://renderer/", root)).toBe(path.join(root, "index.html"));
  expect(resolveRendererFile("app://renderer/static/view%20one.js", root)).toBe(
    path.join(root, "static", "view one.js"),
  );
  for (const name of [
    "../outside",
    "%2e%2e/outside",
    "static%2f..%2foutside",
    "%5c%5chost/share",
    "%00index.html",
    "double/..%20/outside",
    "%",
    "C:%5cfile",
  ]) {
    expect(resolveRendererFile("app://renderer/" + name, root)).toBeUndefined();
    expect(isAllowedAppUrl("app://renderer/" + name, prod)).toBe(false);
  }
});

test("external scheme policy and CSP stay narrowly scoped", () => {
  for (const url of ["http://example.com", "https://example.com", "mailto:someone@example.com"]) {
    expect(isAllowedExternalUrl(url)).toBe(true);
  }
  for (const url of [
    "file:///test.txt",
    "javascript:alert(1)",
    "https://user@example.com",
    applicationEntry,
  ]) {
    expect(isAllowedExternalUrl(url)).toBe(false);
  }
  for (const policy of [prod, dev]) {
    const header = buildContentSecurityPolicy(policy);
    const meta = buildContentSecurityPolicy(policy, "meta");
    expect(header).toBe(meta + "; frame-ancestors 'none'");
    expect(header).not.toMatch(/unsafe-|\*/);
    for (const directive of ["object-src", "base-uri", "frame-src", "form-action"]) {
      expect(header).toContain(directive + " 'none'");
    }
  }
  expect(buildContentSecurityPolicy(dev)).toContain(
    "connect-src https://127.0.0.1:3000 wss://127.0.0.1:3000",
  );
  expect(buildContentSecurityPolicy(prod)).toContain("connect-src 'none'");
});
