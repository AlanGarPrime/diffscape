import type { PrMap } from "@pr-atlas/core";

/** Links shown for a file in the viewer. */
export interface FileLinks {
  /** The file's diff in the pull request. */
  diff?: string;
  /** The file at the compared commit. */
  file?: string;
}

/** Everything the viewer needs: the map plus presentation data computed where Node is available. */
export interface ViewData {
  map: PrMap;
  /** Page / header title. */
  title?: string;
  /** Links by file path. */
  links?: Record<string, FileLinks>;
}
