export interface Patch {
  readonly file: string;
  readonly diff: string;
  readonly before?: string;
  readonly after?: string;
}

const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u;

// Respect the line counts. Logs may follow the last hunk, and source lines
// inside a hunk can themselves look like file headers.
function patchEnd(lines: readonly string[], start: number): number {
  let cursor = start;
  for (;;) {
    const header = hunk.exec(lines[cursor] ?? "");
    if (header === null) {
      return cursor;
    }
    let removed = Number(header[1] ?? 1);
    let added = Number(header[2] ?? 1);
    cursor += 1;
    while (removed > 0 || added > 0) {
      const sign = lines[cursor]?.[0];
      if (sign === " " || sign === "-") {
        removed -= 1;
      }
      if (sign === " " || sign === "+") {
        added -= 1;
      }
      if (sign !== " " && sign !== "-" && sign !== "+" && sign !== "\\") {
        return start;
      }
      cursor += 1;
    }
    if (lines[cursor]?.startsWith(String.raw`\ `) === true) {
      cursor += 1;
    }
  }
}

export function splitPatches(text: string): Patch[] {
  if (!text.includes("--- ")) {
    return [];
  }
  const lines = text.split(/\r?\n/u);
  const patches: Patch[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const oldFile = lines[i];
    const newFile = lines[i + 1];
    if (oldFile?.startsWith("--- ") !== true || newFile?.startsWith("+++ ") !== true) {
      continue;
    }
    const end = patchEnd(lines, i + 2);
    if (end === i + 2) {
      continue;
    }
    const path = newFile === "+++ /dev/null" ? oldFile : newFile;
    const prefix = lines.slice(offset, i).join("\n");
    patches.push({
      file:
        path
          .slice(4)
          .split("\t")[0]
          ?.replace(/^[ab]\//u, "") ?? "",
      diff: `${lines.slice(i, end).join("\n")}\n`,
      before: prefix.replace(/(?:^|\n)diff --git [^\n]*(?:\nindex [^\n]*)?$/u, ""),
    });
    offset = end;
    i = end - 1;
  }
  const last = patches.at(-1);
  if (last !== undefined && offset < lines.length) {
    patches[patches.length - 1] = { ...last, after: lines.slice(offset).join("\n") };
  }
  return patches;
}

function filePatch(value: unknown): Patch[] {
  if (
    typeof value !== "object" ||
    value === null ||
    !("diff" in value) ||
    typeof value.diff !== "string"
  ) {
    return [];
  }
  const patches = splitPatches(value.diff);
  if (patches.length > 0 || !("path" in value) || typeof value.path !== "string") {
    return patches;
  }
  if (value.diff.startsWith("@@ -")) {
    return [{ file: value.path, diff: `--- a/${value.path}\n+++ b/${value.path}\n${value.diff}` }];
  }
  return [];
}

// Some file calls carry changes in the serialized input and report only
// a completion status as output. Never parse partial arguments.
export function inputPatches(input: string | undefined): Patch[] {
  if (input === undefined) {
    return [];
  }
  const trimmed = input.trimStart();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return splitPatches(input);
  }
  try {
    const decoded: unknown = JSON.parse(input);
    return Array.isArray(decoded)
      ? decoded.flatMap((entry: unknown) => filePatch(entry))
      : filePatch(decoded);
  } catch {
    return [];
  }
}
