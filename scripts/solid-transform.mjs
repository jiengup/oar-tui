import { transformAsync } from "@babel/core";
import presetTypescript from "@babel/preset-typescript";
import babelPresetSolid from "babel-preset-solid";

/**
 * Compiles `.tsx` source using OpenTUI's universal SolidJS preset so JSX
 * renders directly into `@opentui/solid` retained-mode nodes.
 *
 * @param {string} code
 * @param {string} filename
 * @returns {Promise<{ code: string; map: unknown } | null>}
 */
export async function transformOpenTuiTsx(code, filename) {
  const transformed = await transformAsync(code, {
    filename,
    configFile: false,
    babelrc: false,
    presets: [
      [babelPresetSolid, { moduleName: "@opentui/solid", generate: "universal" }],
      [presetTypescript],
    ],
  });
  if (transformed?.code === undefined || transformed.code === null) {
    return null;
  }
  return {
    code: transformed.code,
    map: transformed.map ?? null,
  };
}
