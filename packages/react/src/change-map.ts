"use client";
import type { PrMap } from "@diffscape/schema";
import { mountChangeMap, type ChangeMapHandle, type FileLinks, type Theme } from "@diffscape/render/viewer";
import { createElement, useEffect, useRef, type CSSProperties, type ReactElement } from "react";

export interface ChangeMapProps {
  /** Keep the same object between renders: a new one redraws the map and drops the selection. */
  map: PrMap;
  title?: string;
  /** Links by file path. Default: links to the code host the map names. Keep the object stable too. */
  links?: Record<string, FileLinks>;
  /** Default `auto`: the system setting. Pass your app's theme if it has its own switch. */
  theme?: Theme;
  className?: string;
  /** The map fills its element; the default is the parent's height, at least 480px. */
  style?: CSSProperties;
}

/** The interactive change map. Draws into a shadow root, so its styles and the app's do not mix. */
export function ChangeMap({ map, title, links, theme = "auto", className, style }: ChangeMapProps): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ChangeMapHandle | null>(null);

  useEffect(() => {
    const handle = mountChangeMap(host.current!, { map, ...(title === undefined ? {} : { title }), ...(links ? { links } : {}) });
    view.current = handle;
    return () => {
      view.current = null;
      handle.destroy();
    };
  }, [map, title, links]);

  // Runs after mounting and after a redraw; a theme change alone keeps the selection.
  useEffect(() => view.current?.setTheme(theme), [theme, map, title, links]);

  return createElement("div", { ref: host, className, style: { height: "100%", minHeight: 480, ...style } });
}
