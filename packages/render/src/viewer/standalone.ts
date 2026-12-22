// Entry of the single-file HTML page: reads the embedded data and mounts the viewer.
import type { ViewData } from "../model.js";
import { mountChangeMap } from "./mount.js";

const host = document.getElementById("app");
const data = document.getElementById("diffscape-data");
if (host && data?.textContent) {
  mountChangeMap(host, JSON.parse(data.textContent) as ViewData);
}
