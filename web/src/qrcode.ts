import { t } from "./i18n";

/**
 * A code to scan, drawn from rows of "1" (dark) and "0" (light) squares as
 * the backend makes them: a white sheet with a margin four squares wide,
 * which a camera needs to find the code, and a dark square for every "1".
 */
export function qrSvg(rows: string[], label: string): SVGSVGElement {
  const n = rows.length;
  const quiet = 4;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${n + 2 * quiet} ${n + 2 * quiet}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t(label));
  let path = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === "1") path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  });
  const sheet = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  sheet.setAttribute("width", "100%");
  sheet.setAttribute("height", "100%");
  sheet.setAttribute("fill", "#fff");
  const dark = document.createElementNS("http://www.w3.org/2000/svg", "path");
  dark.setAttribute("d", path);
  dark.setAttribute("fill", "#000");
  svg.append(sheet, dark);
  return svg;
}
