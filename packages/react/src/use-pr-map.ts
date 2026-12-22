"use client";
import type { PrMap } from "@diffscape/schema";
import { loadPrMap, type MapSource } from "@diffscape/render/viewer";
import { useCallback, useEffect, useRef, useState } from "react";

export type PrMapState =
  | { status: "loading"; map?: undefined; error?: undefined }
  | { status: "ready"; map: PrMap; error?: undefined }
  | { status: "error"; map?: undefined; error: Error };

/**
 * Loads a published map. Loads again when the source's values change (the object itself may
 * be new on every render; changed headers or fetch alone do not count) and on `reload()`.
 */
export function usePrMap(source: MapSource): PrMapState & { reload: () => void } {
  const [state, setState] = useState<PrMapState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });

  const key =
    "url" in source
      ? source.url
      : JSON.stringify([source.apiUrl, source.owner, source.repo, source.branch, source.number, source.token]);
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    loadPrMap(latest.current, controller.signal).then(
      (map) => {
        if (!controller.signal.aborted) setState({ status: "ready", map });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", error: error instanceof Error ? error : new Error(String(error)) });
      },
    );
    return () => controller.abort();
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  return { ...state, reload };
}
