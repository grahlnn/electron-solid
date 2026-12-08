import { expect, test } from "@rstest/core";
import { checkArchitecture } from "../scripts/check-arch.mjs";

test("orthogonal layers may import shared contracts and application may compose them", () => {
  expect(
    checkArchitecture(
      new Map([
        ["src/app/App.tsx", 'export { theme } from "../desktop/theme"; import("../core/theme");'],
        [
          "src/core/theme.ts",
          'import type { Theme } from "../shared/theme"; export const pass = (theme: Theme) => theme;',
        ],
        ["src/desktop/theme.ts", 'export { theme } from "../shared/theme";'],
        ["src/shared/theme.ts", 'export type Theme = "dark"; export const theme: Theme = "dark";'],
      ]),
    ),
  ).toEqual([]);
});

test("guards cover static/type/dynamic/re-export edges, cycles, literals and test globals", () => {
  const violations = checkArchitecture(
    new Map([
      ["src/app/App.tsx", 'export { host } from "../../electron/main";'],
      [
        "src/core/a.ts",
        'import type { JSX } from "solid-js"; export type Host = typeof import("../../electron/main"); import("./b");',
      ],
      ["src/core/b.ts", 'export * from "./a"; cn("literal");'],
      ["electron/main.ts", "export const host = 1;"],
      ["tests/leak.test.ts", 'rs.stubGlobal("test", 1);'],
    ]),
  );
  expect(violations.join("\n")).toMatch(/app cannot import electron/);
  expect(violations.join("\n")).toMatch(/core cannot import solid-js/);
  expect(violations.join("\n")).toMatch(/core cannot import electron/);
  expect(violations.join("\n")).toMatch(/Circular dependency/);
  expect(violations.join("\n")).toMatch(/static cn/);
  expect(violations.join("\n")).toMatch(/requires unstubAllGlobals/);
});
