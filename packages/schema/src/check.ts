import { PR_MAP_SCHEMA_VERSION, type PrMap } from "./types.js";

export class MapFormatError extends Error {
  override name = "MapFormatError";
}

/** Checks that data from outside is a map of the supported schema version. */
export function checkPrMap(data: unknown): PrMap {
  const map = data as Partial<PrMap> | null;
  if (typeof map !== "object" || map === null || !Array.isArray(map.files) || !Array.isArray(map.edges)) {
    throw new MapFormatError("The data is not a diffscape change map");
  }
  if (map.schema !== PR_MAP_SCHEMA_VERSION) {
    throw new MapFormatError(`Change map schema ${JSON.stringify(map.schema)} is not supported, expected ${PR_MAP_SCHEMA_VERSION}`);
  }
  return { ...map, groups: map.groups ?? [] } as PrMap;
}
