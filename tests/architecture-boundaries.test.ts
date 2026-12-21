import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const srcRoot = path.resolve("src");
const storageDir = path.join(srcRoot, "storage");
const hostDir = path.join(srcRoot, "host");
const projectionDir = path.join(srcRoot, "projection");
const tuiDir = path.join(srcRoot, "tui");
const catalogFile = path.join(hostDir, "catalog.ts");

function collectSourceFiles(dir: string): string[] {
  const entries = readdirSync(dir, { recursive: true, encoding: "utf8" });
  return entries
    .filter((name) => /\.[cm]?[jt]sx?$/u.test(name) && !name.endsWith(".d.ts"))
    .map((name) => path.join(dir, name));
}

function getImports(filePath: string): readonly string[] {
  const { importedFiles } = ts.preProcessFile(readFileSync(filePath, "utf8"), true, true);
  return importedFiles.map((ref) => ref.fileName);
}

function resolvesInside(filePath: string, specifier: string, targetDir: string): boolean {
  if (!specifier.startsWith(".")) {
    return false;
  }
  const resolved = path.resolve(path.dirname(filePath), specifier);
  return resolved === targetDir || resolved.startsWith(`${targetDir}${path.sep}`);
}

function rel(filePath: string): string {
  return path.relative(srcRoot, filePath);
}

describe("architecture boundaries", () => {
  test("Layer 1 (storage) does not import host, projection, tui, or @opentui/*", () => {
    const violations = collectSourceFiles(storageDir).flatMap((file) =>
      getImports(file)
        .filter(
          (spec) =>
            resolvesInside(file, spec, hostDir) ||
            resolvesInside(file, spec, projectionDir) ||
            resolvesInside(file, spec, tuiDir) ||
            spec.startsWith("@opentui/"),
        )
        .map((spec) => `${rel(file)} imports ${spec}`),
    );
    expect(violations).toEqual([]);
  });

  test("Layer 2 (host) does not import projection, tui, or @opentui/*", () => {
    const violations = collectSourceFiles(hostDir).flatMap((file) =>
      getImports(file)
        .filter(
          (spec) =>
            resolvesInside(file, spec, projectionDir) ||
            resolvesInside(file, spec, tuiDir) ||
            spec.startsWith("@opentui/"),
        )
        .map((spec) => `${rel(file)} imports ${spec}`),
    );
    expect(violations).toEqual([]);
  });

  test("Layer 3 (projection) stays pure: no storage, tui, @opentui/*, or node:* imports", () => {
    const violations = collectSourceFiles(projectionDir).flatMap((file) =>
      getImports(file)
        .filter(
          (spec) =>
            resolvesInside(file, spec, storageDir) ||
            resolvesInside(file, spec, tuiDir) ||
            spec.startsWith("@opentui/") ||
            spec.startsWith("node:"),
        )
        .map((spec) => `${rel(file)} imports ${spec}`),
    );
    expect(violations).toEqual([]);
  });

  test("only src/host/catalog.ts may import @botiverse/oar/runtimes/*", () => {
    const violations = collectSourceFiles(srcRoot)
      .filter((file) => file !== catalogFile)
      .flatMap((file) =>
        getImports(file)
          .filter((spec) => spec.startsWith("@botiverse/oar/runtimes/"))
          .map((spec) => `${rel(file)} imports ${spec}`),
      );
    expect(violations).toEqual([]);
  });

  test("no value imports from root @botiverse/oar (use explicit subpaths)", () => {
    const violations: string[] = [];
    for (const file of collectSourceFiles(srcRoot)) {
      const sourceText = readFileSync(file, "utf8");
      const sourceFile = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
      for (const stmt of sourceFile.statements) {
        if (
          ts.isImportDeclaration(stmt) &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          stmt.moduleSpecifier.text === "@botiverse/oar"
        ) {
          const clause = stmt.importClause;
          const isTypeOnly =
            clause !== undefined && clause.phaseModifier === ts.SyntaxKind.TypeKeyword;
          if (!isTypeOnly) {
            violations.push(`${rel(file)} has value import from "@botiverse/oar"`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("no runtime.id string hardcoding ('codex' / 'antigravity') outside src/host/catalog.ts", () => {
    const forbiddenRuntimeIds = new Set(["codex", "antigravity"]);
    const violations: string[] = [];

    for (const file of collectSourceFiles(srcRoot)) {
      if (file !== catalogFile) {
        const sourceText = readFileSync(file, "utf8");
        const sourceFile = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);

        const visit = (node: ts.Node): void => {
          if (ts.isStringLiteral(node) && forbiddenRuntimeIds.has(node.text)) {
            violations.push(`${rel(file)} contains literal runtime id "${node.text}"`);
          }
          ts.forEachChild(node, visit);
        };
        visit(sourceFile);
      }
    }

    expect(violations).toEqual([]);
  });
});
