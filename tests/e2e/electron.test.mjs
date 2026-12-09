import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import electron from "electron";
import { _electron } from "playwright-core";

async function until(read, accept, label, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await read();
    if (accept(value)) return value;
    await setTimeout(30);
  } while (Date.now() < deadline);
  assert.fail("Timed out: " + label);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

test(
  "built Electron loads, enforces CSP and restores window preferences",
  { timeout: 90_000 },
  async (t) => {
    const profile = await mkdtemp(path.join(os.tmpdir(), "electron-solid-e2e-"));
    const packaged = process.env.APP_E2E_PACKAGED;
    let application;
    let pids = [];
    const launch = async () => {
      const env = { ...process.env, APP_MULTI_WINDOW: "1" };
      delete env.APP_CDP_PORT;
      delete env.APP_DEV_SERVER_URL;
      application = await _electron.launch({
        executablePath: packaged ?? electron,
        args: [...(packaged ? [] : ["."]), "--user-data-dir=" + profile],
        env,
      });
      await application.context().route("https://**/*", (route) => route.abort());
      const page = await application.firstWindow();
      page.on("pageerror", (error) => t.diagnostic("renderer error " + error.stack));
      page.on("console", (message) => {
        if (message.type() === "error") t.diagnostic(message.text());
      });
      await page
        .getByRole("heading", { name: "Electron Solid" })
        .waitFor({ timeout: 10_000 })
        .catch(async (error) => {
          t.diagnostic(
            "Renderer at " + page.url() + ": " + (await page.locator("body").innerText()),
          );
          throw error;
        });
      const ownerData = await application.evaluate(({ app }) => app.getPath("userData"));
      assert.equal(path.resolve(ownerData).toLowerCase(), path.resolve(profile).toLowerCase());
      assert.equal(page.url(), "app://renderer/index.html");
      assert.equal(await page.title(), "Electron Solid");
      return page;
    };
    const close = async () => {
      pids = await application.evaluate(({ app }) =>
        app.getAppMetrics().map((metric) => metric.pid),
      );
      await application.close();
      application = undefined;
      await until(
        () => pids.filter(alive),
        (left) => left.length === 0,
        "Electron descendants exited",
      );
    };
    const mode = (page) => page.locator("html").getAttribute("data-theme");
    try {
      const page = await launch();
      const csp = await page.evaluate(async () => {
        const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content;
        const violations = [];
        const blocked = new Promise((resolve) => {
          const listen = (event) => {
            violations.push(event.effectiveDirective);
            if (violations.includes("script-src-elem") && violations.includes("style-src-elem")) {
              document.removeEventListener("securitypolicyviolation", listen);
              resolve(violations);
            }
          };
          document.addEventListener("securitypolicyviolation", listen);
          setTimeout(() => resolve(violations), 1000);
        });
        const script = document.createElement("script");
        script.textContent = "window.inlineScriptRan = true";
        const style = document.createElement("style");
        style.textContent = "html { --inline-style-ran: yes }";
        document.head.append(script, style);
        const policies = await blocked;
        return {
          meta,
          policies,
          script: window.inlineScriptRan,
          inlineStyle: getComputedStyle(document.documentElement).getPropertyValue(
            "--inline-style-ran",
          ),
        };
      });
      assert.match(csp.meta, /form-action 'none'/);
      assert.equal(csp.script, undefined);
      assert.equal(csp.inlineStyle, "");
      assert(csp.policies.includes("script-src-elem"));
      assert(csp.policies.includes("style-src-elem"));
      const response = await application.evaluate(async ({ net }) => {
        const entry = await net.fetch("app://renderer/index.html");
        const directory = await net.fetch("app://renderer/static");
        const directoryHead = await net.fetch("app://renderer/static/", { method: "HEAD" });
        return {
          status: entry.status,
          policy: entry.headers.get("content-security-policy"),
          directories: [directory.status, directoryHead.status],
        };
      });
      assert.equal(response.status, 200);
      assert.match(response.policy, /frame-ancestors 'none'/);
      assert.deepEqual(response.directories, [404, 404]);
      const topbar = page.locator("[data-app-topbar]");
      assert.match(
        await topbar.evaluate((node) => getComputedStyle(node, "::after").maskImage),
        /linear-gradient/,
      );
      t.diagnostic("Production protocol, header/meta CSP and Topbar gradient verified");

      const menu = page.getByRole("button", { name: "Application menu" });
      if (process.platform !== "darwin") {
        const minimize = page.getByRole("button", { name: "Minimize" });
        const primaryId = await application.evaluate(({ BrowserWindow, screen }) => {
          const [primary] = BrowserWindow.getAllWindows();
          const { x, y } = screen.getDisplayMatching(primary.getBounds()).workArea;
          const [width, height] = primary.getMinimumSize();
          // Leave room for the cascade on small displays.
          primary.setBounds({ x, y, width, height });
          return primary.id;
        });
        await menu.click();
        const opened = application.waitForEvent("window");
        await page.getByRole("menuitem", { name: "New window", exact: true }).click();
        const second = await opened;
        await second.getByRole("heading", { name: "Electron Solid" }).waitFor();
        const cascade = await application.evaluate(({ BrowserWindow, screen }, id) => {
          const primary = BrowserWindow.fromId(id);
          const secondary = BrowserWindow.getAllWindows().find((window) => window.id !== id);
          secondary.focus();
          const first = primary.getNormalBounds();
          return {
            first,
            second: secondary.getNormalBounds(),
            workArea: screen.getDisplayMatching(first).workArea,
          };
        }, primaryId);
        assert(
          cascade.first.x !== cascade.second.x || cascade.first.y !== cascade.second.y,
          `Expected windows to cascade within the work area. ${JSON.stringify(cascade)}`,
        );
        await page.mouse.move(5, 100);
        await until(
          () => minimize.evaluate((node) => getComputedStyle(node).opacity),
          (value) => value === "0.3",
          "unfocused control",
        );
        await minimize.hover();
        await until(
          () => minimize.evaluate((node) => getComputedStyle(node).opacity),
          (value) => value === "1",
          "hovered control",
        );
        await application.evaluate(({ BrowserWindow }, id) => {
          BrowserWindow.getAllWindows()
            .find((window) => window.id !== id)
            .close();
          BrowserWindow.fromId(id).focus();
        }, primaryId);
        t.diagnostic("Unfocused/hover control opacity 0.3 → 1 verified");
      } else {
        assert.equal(await page.locator("[data-window-control]").count(), 0);
      }

      await menu.focus();
      await page.keyboard.press("ArrowDown");
      await page.getByRole("menuitem", { name: "Dark theme", exact: true }).click();
      await until(
        () => mode(page),
        (value) => value === "dark",
        "dark theme via keyboard-opened menu",
      );
      await page.keyboard.press(process.platform === "darwin" ? "Meta+t" : "Control+t");
      await until(
        () => mode(page),
        (value) => value === "system",
        "system theme via shortcut",
      );
      await menu.click();
      await page.getByRole("menuitem", { name: "Light theme", exact: true }).click();
      await until(
        () => mode(page),
        (value) => value === "light",
        "light theme via menu",
      );
      assert.equal(JSON.parse(await readFile(path.join(profile, "theme.json"), "utf8")), "light");

      await menu.click();
      await page.getByRole("menuitem", { name: "About", exact: true }).click();
      await page.getByRole("dialog", { name: "About Electron Solid" }).waitFor();
      assert(await page.locator("main").evaluate((node) => node.inert));
      await page.getByRole("button", { name: "Done" }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await until(
        () => menu.evaluate((node) => node === document.activeElement),
        Boolean,
        "focus restored to application menu",
      );

      await page.getByRole("button", { name: "Status" }).click();
      await page.getByText("Launches 1", { exact: true }).waitFor();
      await page.keyboard.press("Escape");

      let nativeBounds;
      if (process.platform === "win32") {
        nativeBounds = await application.evaluate(({ BrowserWindow, screen }) => {
          const { x, y } = screen.getPrimaryDisplay().workArea;
          const window = BrowserWindow.getAllWindows()[0];
          window.setBounds({ x: x + 24, y: y + 24, width: 820, height: 610 });
          return window.getNormalBounds();
        });
        await until(
          async () => {
            try {
              return JSON.parse(await readFile(path.join(profile, "window.json"), "utf8")).bounds;
            } catch (error) {
              if (error.code !== "ENOENT") throw error;
            }
          },
          (value) => JSON.stringify(value) === JSON.stringify(nativeBounds),
          "stored native bounds",
        );
      }
      await close();

      const restored = await launch();
      await until(
        () => mode(restored),
        (value) => value === "light",
        "persisted theme on relaunch",
      );
      if (nativeBounds) {
        const actual = await application.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].getNormalBounds(),
        );
        // Native Win32 frames can round DIP sizes during creation at fractional display scaling.
        for (const key of ["x", "y", "width", "height"]) {
          assert(
            Math.abs(actual[key] - nativeBounds[key]) <= 5,
            key + " restored within native rounding",
          );
        }
        assert.deepEqual(
          JSON.parse(await readFile(path.join(profile, "window.json"), "utf8")).bounds,
          nativeBounds,
        );
      }
      await restored.getByRole("button", { name: "Status" }).click();
      await restored.getByText("Launches 2", { exact: true }).waitFor();
      await close();
      t.diagnostic(
        "Theme, window state, SQLite launch count and process shutdown verified across relaunch",
      );
    } finally {
      await application?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
);

test(
  "an absent production renderer entry logs the startup error and exits 1",
  { timeout: 15_000 },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "electron-solid-missing-renderer-"));
    const profile = path.join(root, "profile");
    let child;
    let exit;
    try {
      const bundle = path.join(root, "dist-electron");
      await mkdir(bundle);
      await mkdir(path.join(root, "dist"));
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({
          name: "electron-solid-missing-renderer",
          type: "module",
          main: "dist-electron/main.js",
        }),
      );
      await copyFile(path.resolve("dist-electron/main.js"), path.join(bundle, "main.js"));
      const env = { ...process.env };
      delete env.APP_DEV_SERVER_URL;
      delete env.APP_CDP_PORT;
      child = spawn(electron, [root, "--user-data-dir=" + profile], { env, stdio: "ignore" });
      exit = once(child, "exit");
      const [code] = await Promise.race([
        exit,
        setTimeout(5000, undefined, { ref: false }).then(() =>
          assert.fail("Missing entry did not fail at startup"),
        ),
      ]);
      assert.equal(code, 1);
      const entry = JSON.parse(
        (await readFile(path.join(profile, "logs", "crash.jsonl"), "utf8")).trim(),
      );
      assert.equal(entry.kind, "startup");
      assert.match(entry.error, /Missing production renderer entry: app:\/\/renderer\/index\.html/);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill();
      await exit?.catch(() => {});
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
);

test(
  "development Electron exits when its supervisor IPC channel closes",
  { timeout: 20_000 },
  async () => {
    const profile = await mkdtemp(path.join(os.tmpdir(), "electron-solid-dev-e2e-"));
    const arrived = Promise.withResolvers();
    const server = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<!doctype html><title>Electron Solid dev smoke</title>");
      arrived.resolve();
    });
    let child;
    let exit;
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const env = {
        ...process.env,
        APP_DEV_SERVER_URL: "http://127.0.0.1:" + server.address().port,
      };
      delete env.APP_CDP_PORT;
      child = spawn(electron, [".", "--user-data-dir=" + profile], {
        env,
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      exit = once(child, "exit");
      await Promise.race([
        arrived.promise,
        exit.then(([code]) =>
          assert.fail("Electron exited before loading the dev page, code " + code),
        ),
        setTimeout(10_000, undefined, { ref: false }).then(() =>
          assert.fail("Electron did not load the dev page"),
        ),
      ]);
      child.disconnect();
      const [code] = await Promise.race([
        exit,
        setTimeout(5000, undefined, { ref: false }).then(() =>
          assert.fail("Electron remained alive after IPC disconnected"),
        ),
      ]);
      assert.equal(code, 0);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill();
      await exit?.catch(() => {});
      await new Promise((resolve) => server.close(resolve));
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
);
