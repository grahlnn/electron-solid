import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "@babel/parser";

const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const builtins = new Set(builtinModules);
const allowed = {
  shared: ["shared"],
  core: ["shared", "core"],
  desktop: ["shared", "desktop"],
  ui: ["shared", "desktop", "ui"],
  app: ["shared", "core", "desktop", "ui", "app"],
  electron: ["shared", "electron"],
};
const layer = (file) =>
  file.startsWith("electron/")
    ? "electron"
    : file.startsWith("src/")
      ? file.split("/")[1] in allowed
        ? file.split("/")[1]
        : "app"
      : undefined;

function visit(node, check, parent) {
  if (!node || typeof node.type !== "string") return;
  if (check(node, parent) === false) return;
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const item of child) visit(item, check, node);
    } else {
      visit(child, check, node);
    }
  }
}

function imported(node) {
  if (
    [
      "ImportDeclaration",
      "ExportNamedDeclaration",
      "ExportAllDeclaration",
      "ImportExpression",
      "TSImportType",
    ].includes(node.type)
  )
    return node.source?.value ?? node.argument?.value;
  if (node.type === "TSExternalModuleReference") return node.expression.value;
  if (
    node.type === "CallExpression" &&
    (node.callee.type === "Import" || node.callee.name === "require")
  ) {
    return node.arguments[0]?.value;
  }
}

function resolveLocal(file, specifier, files) {
  const base = specifier.startsWith(".")
    ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
    : specifier.replace(/^(@\/|\/)/, "");
  const suffix = path.posix.extname(base);
  const mapped = extensions.includes(suffix)
    ? [base.slice(0, -suffix.length)]
    : [base, base + "/index"];
  return [base, ...mapped.flatMap((name) => extensions.map((extension) => name + extension))].find(
    (candidate) => files.has(candidate),
  );
}

function components(graph) {
  const stack = [];
  const indices = new Map();
  const low = new Map();
  const active = new Set();
  const cycles = [];
  const search = (file) => {
    indices.set(file, indices.size);
    low.set(file, indices.get(file));
    stack.push(file);
    active.add(file);
    for (const child of graph.get(file)) {
      if (!indices.has(child)) {
        search(child);
        low.set(file, Math.min(low.get(file), low.get(child)));
      } else if (active.has(child)) {
        low.set(file, Math.min(low.get(file), indices.get(child)));
      }
    }
    if (low.get(file) !== indices.get(file)) return;
    const group = [];
    let member;
    do {
      member = stack.pop();
      active.delete(member);
      group.push(member);
    } while (member !== file);
    if (group.length > 1 || graph.get(file).has(file)) cycles.push(group.sort());
  };
  for (const file of graph.keys()) if (!indices.has(file)) search(file);
  return cycles;
}

export function checkArchitecture(files) {
  const violations = [];
  const graph = new Map();
  for (const [file, contents] of files) {
    const current = layer(file);
    const edges = new Set();
    if (current) graph.set(file, edges);
    const tree = parse(contents, {
      sourceType: "unambiguous",
      createImportExpressions: true,
      plugins: file.endsWith(".tsx")
        ? ["typescript", "jsx"]
        : file.endsWith(".jsx")
          ? ["jsx"]
          : ["typescript"],
    });
    let stub;
    let unstub = false;
    const fail = (node, message) =>
      violations.push(file + ":" + node.loc.start.line + " " + message);
    visit(tree, (node) => {
      const source = imported(node);
      if (current && typeof source === "string") {
        const target = resolveLocal(file, source, files);
        const destination = target && layer(target);
        if (destination) {
          edges.add(target);
          if (!allowed[current].includes(destination))
            fail(node, current + " cannot import " + destination);
        } else if (!target) {
          const root = source.split("/")[0];
          const native = source.startsWith("node:") || builtins.has(source) || root === "electron";
          const ui =
            root === "solid-js" || root === "@solidjs" || root === "@kobalte" || root === "motion";
          const unresolvedLocal =
            source.startsWith(".") && !source.includes("?") && !/\.(png|css|svg|ico)$/.test(source);
          if (unresolvedLocal) fail(node, "Unresolved local import " + source);
          if (current === "shared" && (native || ui))
            fail(node, "shared must be runtime-independent");
          if (current === "core" && (native || ui)) fail(node, "core cannot import " + source);
          if (file.startsWith("src/") && native) fail(node, "renderer cannot import " + source);
          if (current === "electron" && ui) fail(node, "electron cannot import " + source);
        } else if (current) {
          fail(node, "Layer cannot depend on " + target);
        }
      }
      if (node.type !== "CallExpression") return;
      const name =
        node.callee.type === "MemberExpression"
          ? (node.callee.property.name ?? node.callee.property.value)
          : node.callee.name;
      if (
        file.startsWith("src/") &&
        name === "cn" &&
        node.arguments.every(
          (arg) =>
            /Literal$/.test(arg.type) &&
            (arg.type !== "TemplateLiteral" || arg.expressions.length === 0),
        )
      )
        fail(node, "Use a literal class for static cn()");
      if (file.startsWith("tests/")) {
        if (name === "stubGlobal") stub = node;
        if (name === "unstubAllGlobals") unstub = true;
      }
    });
    if (stub && !unstub) fail(stub, "stubGlobal requires unstubAllGlobals");
  }
  for (const cycle of components(graph))
    violations.push("Circular dependency: " + cycle.join(", "));
  return violations;
}

const functionTypes = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);

export function verifyTopbarScript(entry) {
  const tree = parse(entry);
  let hasHeader = false;
  let hasControl = false;
  let focusEffects = 0;
  visit(tree, (node) => {
    if (node.type === "StringLiteral" && node.value.startsWith("<")) {
      if (node.value.includes("data-inka-topbar")) hasHeader = /\bclass=/.test(node.value);
      if (node.value.includes("data-window-control")) hasControl = /\bclass=/.test(node.value);
    }
    if (!functionTypes.has(node.type)) return;
    const attributes = new Set();
    visit(node.body, (child, parent) => {
      if (functionTypes.has(child.type)) return false;
      if (
        child.type === "StringLiteral" &&
        parent?.type === "CallExpression" &&
        parent.arguments[1] === child
      )
        attributes.add(child.value);
      if (
        child.type === "MemberExpression" &&
        ["className", "classList"].includes(child.property.name ?? child.property.value)
      ) {
        attributes.add("class");
      }
    });
    if (!attributes.has("data-unfocused")) return;
    focusEffects++;
    assert(!attributes.has("class"), "Topbar focus updates a runtime class");
  });
  assert(
    hasHeader && hasControl && focusEffects > 0,
    "Missing Topbar static templates or focus binding",
  );
}

function verifyDist() {
  const readAssets = (pattern) =>
    [...new Bun.Glob(pattern).scanSync("dist")]
      .sort()
      .map((name) => readFileSync("dist/" + name, "utf8"));
  const css = readAssets("static/css/*.css").join("\n");
  const masks = css.match(/(?:^|[;{])(?:-webkit-)?mask-image:linear-gradient\(/g)?.length ?? 0;
  assert(masks > 0, "Missing the compiled Topbar mask-image gradient");
  assert(
    !/ink-app-region-|after\\:(?:from-transparent|via-transparent|to-white)/.test(css),
    "Found dead Topbar CSS utilities",
  );
  const entry = readAssets("static/js/*.js").find((script) => script.includes("data-inka-topbar"));
  assert(entry, "Missing compiled Topbar");
  verifyTopbarScript(entry);
  console.log(
    "Renderer assets: " +
      masks +
      " mask gradients, static Topbar classes, no class writes in the focus binding",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const files = new Map();
  for (const directory of ["src", "electron", "tests"]) {
    for (const name of new Bun.Glob("**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}").scanSync(directory)) {
      const file = directory + "/" + name.replaceAll("\\", "/");
      files.set(file, readFileSync(file, "utf8"));
    }
  }
  const violations = checkArchitecture(files);
  assert.equal(violations.join("\n"), "", "Architecture violations");
  console.log("Architecture: " + files.size + " modules, no layer violations or cycles");
  if (process.argv.includes("--dist")) verifyDist();
}
