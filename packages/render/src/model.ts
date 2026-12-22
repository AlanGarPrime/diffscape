import type { FileLinks, PrMap } from "@diffscape/schema";

export type Theme = "light" | "dark" | "auto";

/** Everything the viewer needs: the map plus presentation data computed where Node is available. */
export interface ViewData {
  map: PrMap;
  /** Page / header title. */
  title?: string;
  /** Links by file path. Default: computed from the map's repository. */
  links?: Record<string, FileLinks>;
  /** Colours; `auto` (default) follows the system setting. */
  theme?: Theme;
}
