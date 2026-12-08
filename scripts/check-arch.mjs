import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "@babel/parser";

function visit(node, check) {
  if (!node || typeof node.type !== "string") return;
  check(node);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const item of child) visit(item, check);
    } else {
      visit(child, check);
    }
  }
}

const sourceFiles = Array.from(new Bun.Glob("**/*.{ts,tsx,js,jsx}").scanSync("src")).sort();
for (const name of sourceFiles) {
  const tree = parse(await readFile(`src/${name}`, "utf8"), {
    sourceType: "module",
    plugins: name.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
  });
  visit(tree, (node) => {
    if (node.type !== "CallExpression" || node.callee.name !== "cn") return;
    const staticStrings = node.arguments.every(
      (arg) =>
        arg.type === "StringLiteral" ||
        (arg.type === "TemplateLiteral" && arg.expressions.length === 0),
    );
    assert(
      !staticStrings,
      `src/${name}:${node.loc.start.line} use a literal class for static cn()`,
    );
  });
}

if (process.argv.includes("--dist")) {
  const readAssets = async (pattern) =>
    Promise.all(
      Array.from(new Bun.Glob(pattern).scanSync("dist"))
        .sort()
        .map((name) => readFile(`dist/${name}`, "utf8")),
    );
  const css = (await readAssets("static/css/*.css")).join("\n");
  const maskCount = Array.from(
    css.matchAll(/(?:^|[;{])(?:-webkit-)?mask-image:linear-gradient\(/g),
  ).length;
  assert(maskCount > 0, "Missing the compiled topbar mask-image gradient");
  assert(
    !/ink-app-region-|after\\:(?:from-transparent|via-transparent|to-white)/.test(css),
    "Found a dead topbar utility in the production CSS",
  );

  const scripts = await readAssets("static/js/*.js");
  const entry = scripts.find((script) => script.includes("data-ink-topbar"));
  assert(entry, "Missing the compiled Topbar");
  const tree = parse(entry);
  const templates = new Map();
  const focusEffects = [];
  visit(tree, (node) => {
    if (node.type === "StringLiteral") {
      if (/^<(?:header|button|main)\b/.test(node.value)) {
        templates.set(node.value.match(/^<\w+/)[0], node.value);
      }
      assert(node.value !== "class", "Found a runtime write to a static class attribute");
    }
    if (node.type === "MemberExpression") {
      assert(
        !["className", "classList"].includes(node.property.name),
        "Found runtime class updates in the renderer entry",
      );
    }
    if (
      node.type === "CallExpression" &&
      node.arguments.length === 2 &&
      node.arguments.every((arg) => arg.type === "ArrowFunctionExpression")
    ) {
      const attributes = [];
      visit(node.arguments[1].body, (write) => {
        if (write.type === "CallExpression" && write.arguments[1]?.type === "StringLiteral") {
          attributes.push(write.arguments[1].value);
        }
      });
      if (attributes.includes("data-unfocused")) focusEffects.push(attributes.sort());
    }
  });
  const templateCounts = [
    ["<header", 10],
    ["<main", 4],
    ["<button", 1],
  ];
  for (const [tag, count] of templateCounts) {
    const markup = templates.get(tag) ?? "";
    assert.equal(
      Array.from(markup.matchAll(/\bclass=/g)).length,
      count,
      `Expected ${count} literal classes in Solid's ${tag}> template`,
    );
  }
  assert.deepEqual(
    focusEffects,
    [["aria-label", "data-unfocused", "title"], ["data-unfocused"]],
    "Expected the compiled focus effects to write only the button state, labels, and logo focus",
  );
  console.log(
    `Renderer assets: ${maskCount} mask-image declarations, 15 literal classes in Solid templates, 2 localized render effects, 0 runtime class writes`,
  );
}
