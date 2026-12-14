import type { StorageNodeDto } from "../types";

export interface TreemapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutTile {
  node: StorageNodeDto;
  rect: TreemapRect;
  depth: number;
  headerHeight: number;
  children: LayoutTile[];
}

export type TreemapPaletteMode = "classic" | "category" | "mono";

export function formatBytes(bytes: number, decimals = 2): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  const d = idx === 0 ? 0 : val >= 100 ? 1 : decimals;
  return `${val.toFixed(d)} ${units[idx]}`;
}

export function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatTimestamp(ts: number): string {
  if (!ts || ts <= 0) return "—";
  try {
    return new Date(ts * 1000).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

interface AreaItem {
  node: StorageNodeDto;
  area: number;
}

function worstAspectRatio(row: AreaItem[], rowSum: number, shortSide: number): number {
  if (row.length === 0 || rowSum <= 0 || shortSide <= 0) return Infinity;
  let maxA = 0;
  let minA = Infinity;
  for (const item of row) {
    if (item.area > maxA) maxA = item.area;
    if (item.area < minA) minA = item.area;
  }
  if (minA <= 0) return Infinity;
  const s2 = shortSide * shortSide;
  const r2 = rowSum * rowSum;
  return Math.max((s2 * maxA) / r2, r2 / (s2 * minA));
}

function squarifyFlat(
  nodes: StorageNodeDto[],
  bounds: TreemapRect
): { node: StorageNodeDto; rect: TreemapRect }[] {
  const valid = nodes.filter((n) => n.sizeBytes > 0);
  if (valid.length === 0 || bounds.w <= 1 || bounds.h <= 1) return [];

  const totalSize = valid.reduce((acc, n) => acc + n.sizeBytes, 0);
  if (totalSize <= 0) return [];

  const totalArea = bounds.w * bounds.h;
  const items: AreaItem[] = valid
    .slice()
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .map((node) => ({
      node,
      area: (node.sizeBytes / totalSize) * totalArea,
    }));

  const results: { node: StorageNodeDto; rect: TreemapRect }[] = [];

  let rx = bounds.x;
  let ry = bounds.y;
  let rw = bounds.w;
  let rh = bounds.h;

  let idx = 0;
  while (idx < items.length && rw > 0.5 && rh > 0.5) {
    const horizontalStrip = rw >= rh; // lay out along left edge (vertical column) when wider
    const shortSide = horizontalStrip ? rh : rw;

    const row: AreaItem[] = [items[idx]];
    let rowSum = items[idx].area;
    let bestWorst = worstAspectRatio(row, rowSum, shortSide);
    idx++;

    while (idx < items.length) {
      const candidate = items[idx];
      const nextSum = rowSum + candidate.area;
      row.push(candidate);
      const nextWorst = worstAspectRatio(row, nextSum, shortSide);
      if (nextWorst <= bestWorst) {
        rowSum = nextSum;
        bestWorst = nextWorst;
        idx++;
      } else {
        row.pop();
        break;
      }
    }

    const stripThickness = shortSide > 0 ? rowSum / shortSide : 0;
    if (horizontalStrip) {
      const colW = Math.min(rw, stripThickness);
      let cy = ry;
      for (const item of row) {
        const ih = colW > 0 ? Math.min(ry + rh - cy, item.area / colW) : 0;
        if (colW >= 1 && ih >= 1) {
          results.push({
            node: item.node,
            rect: { x: rx, y: cy, w: colW, h: ih },
          });
        }
        cy += ih;
      }
      rx += colW;
      rw = Math.max(0, rw - colW);
    } else {
      const rowH = Math.min(rh, stripThickness);
      let cx = rx;
      for (const item of row) {
        const iw = rowH > 0 ? Math.min(rx + rw - cx, item.area / rowH) : 0;
        if (iw >= 1 && rowH >= 1) {
          results.push({
            node: item.node,
            rect: { x: cx, y: ry, w: iw, h: rowH },
          });
        }
        cx += iw;
      }
      ry += rowH;
      rh = Math.max(0, rh - rowH);
    }
  }

  return results;
}

/**
 * Computes a nested SpaceSniffer-style squarified treemap layout.
 * Folders with children reserve a crisp title strip and recursively squarify
 * their contents inside the padded inner rectangle.
 */
export function computeNestedTreemap(
  children: StorageNodeDto[],
  bounds: TreemapRect,
  maxDepth: number,
  depth = 0
): LayoutTile[] {
  const placed = squarifyFlat(children, bounds);
  const gap = depth === 0 ? 3 : 2;

  return placed.map(({ node, rect }) => {
    // Shrink slightly for crisp SpaceSniffer block framing
    const inset = Math.min(gap / 2, rect.w / 6, rect.h / 6);
    const framed: TreemapRect = {
      x: rect.x + inset,
      y: rect.y + inset,
      w: Math.max(0, rect.w - inset * 2),
      h: Math.max(0, rect.h - inset * 2),
    };

    const canNest =
      node.isDir &&
      !node.isGrouped &&
      node.children &&
      node.children.length > 0 &&
      depth + 1 < maxDepth &&
      framed.w >= 72 &&
      framed.h >= 54;

    if (!canNest) {
      return {
        node,
        rect: framed,
        depth,
        headerHeight: 0,
        children: [],
      };
    }

    const headerHeight = depth === 0 ? 22 : 18;
    const pad = depth === 0 ? 4 : 3;
    const innerRect: TreemapRect = {
      x: framed.x + pad,
      y: framed.y + headerHeight,
      w: Math.max(0, framed.w - pad * 2),
      h: Math.max(0, framed.h - headerHeight - pad),
    };

    const nestedChildren =
      innerRect.w >= 16 && innerRect.h >= 16
        ? computeNestedTreemap(node.children, innerRect, maxDepth, depth + 1)
        : [];

    return {
      node,
      rect: framed,
      depth,
      headerHeight,
      children: nestedChildren,
    };
  });
}

export interface TileVisualStyle {
  bg: string;
  border: string;
  headerBg: string;
  titleColor: string;
  sizeColor: string;
  accentDot: string;
}

/**
 * Calibrated SpaceSniffer visual themes tailored to ForgePC's dark obsidian UI.
 */
export function getTileStyle(
  node: StorageNodeDto,
  depth: number,
  mode: TreemapPaletteMode,
  isSelected: boolean,
  isHovered: boolean
): TileVisualStyle {
  if (node.category === "free") {
    return {
      bg: isHovered ? "rgba(16, 185, 129, 0.16)" : "rgba(16, 185, 129, 0.09)",
      border: isSelected
        ? "rgba(255,255,255,0.9)"
        : "rgba(16, 185, 129, 0.35)",
      headerBg: "rgba(16, 185, 129, 0.14)",
      titleColor: "#6ee7b7",
      sizeColor: "#a7f3d0",
      accentDot: "#10b981",
    };
  }

  if (node.isGrouped || node.category === "grouped") {
    return {
      bg: isHovered ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.035)",
      border: isSelected ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.12)",
      headerBg: "transparent",
      titleColor: "#a1a1aa",
      sizeColor: "#71717a",
      accentDot: "#71717a",
    };
  }

  if (mode === "mono") {
    const lum = node.isDir ? (depth === 0 ? 0.085 : 0.055) : 0.12;
    const hoverBoost = isHovered ? 0.06 : 0;
    return {
      bg: `rgba(255, 255, 255, ${lum + hoverBoost})`,
      border: isSelected
        ? "#ffffff"
        : isHovered
          ? "rgba(255,255,255,0.45)"
          : node.isDir
            ? "rgba(255,255,255,0.22)"
            : "rgba(255,255,255,0.14)",
      headerBg: "rgba(255,255,255,0.06)",
      titleColor: "#fafafa",
      sizeColor: "#a1a1aa",
      accentDot: node.isDir ? "#fafafa" : "#a1a1aa",
    };
  }

  // SpaceSniffer Classic Dark: signature warm amber-bronze folders + cool steel-cyan files
  if (mode === "classic") {
    if (node.isDir) {
      const bgAlpha = depth === 0 ? 0.15 : depth === 1 ? 0.11 : 0.08;
      const hoverBoost = isHovered ? 0.07 : 0;
      return {
        bg: `rgba(180, 130, 62, ${bgAlpha + hoverBoost})`,
        border: isSelected
          ? "#ffffff"
          : isHovered
            ? "rgba(245, 198, 118, 0.72)"
            : depth === 0
              ? "rgba(217, 166, 86, 0.42)"
              : "rgba(217, 166, 86, 0.28)",
        headerBg:
          depth === 0
            ? "rgba(180, 130, 62, 0.24)"
            : "rgba(180, 130, 62, 0.16)",
        titleColor: "#fef3c7",
        sizeColor: "#fcd34d",
        accentDot: "#f59e0b",
      };
    }

    // Files in Classic SpaceSniffer Dark: crisp slate-blue with subtle semantic hint
    const fileHue: Record<string, { rgb: string; dot: string; text: string }> = {
      video: { rgb: "56, 189, 248", dot: "#38bdf8", text: "#e0f2fe" },
      game: { rgb: "129, 140, 248", dot: "#818cf8", text: "#e0e7ff" },
      archive: { rgb: "192, 132, 252", dot: "#c084fc", text: "#f3e8ff" },
      installer: { rgb: "52, 211, 153", dot: "#34d399", text: "#d1fae5" },
      cache: { rgb: "251, 146, 60", dot: "#fb923c", text: "#ffedd5" },
      system: { rgb: "244, 114, 182", dot: "#f472b6", text: "#fce7f3" },
      image: { rgb: "45, 212, 191", dot: "#2dd4bf", text: "#ccfbf1" },
      audio: { rgb: "167, 139, 250", dot: "#a78bfa", text: "#ede9fe" },
      code: { rgb: "148, 163, 184", dot: "#94a3b8", text: "#f1f5f9" },
      other: { rgb: "113, 134, 168", dot: "#93c5fd", text: "#e4e4e7" },
    };
    const palette = fileHue[node.category] ?? fileHue.other;
    return {
      bg: `rgba(${palette.rgb}, ${isHovered ? 0.28 : 0.19})`,
      border: isSelected
        ? "#ffffff"
        : isHovered
          ? `rgba(${palette.rgb}, 0.85)`
          : `rgba(${palette.rgb}, 0.36)`,
      headerBg: "transparent",
      titleColor: palette.text,
      sizeColor: "rgba(255,255,255,0.72)",
      accentDot: palette.dot,
    };
  }

  // "category" vibrant mode (color-coded for instant visual spotting of big media/archives/games)
  const catMap: Record<string, { rgb: string; dot: string; text: string }> = {
    folder: { rgb: "63, 63, 70", dot: "#d4d4d8", text: "#fafafa" },
    video: { rgb: "14, 165, 233", dot: "#38bdf8", text: "#f0f9ff" },
    game: { rgb: "99, 102, 241", dot: "#818cf8", text: "#eef2ff" },
    archive: { rgb: "168, 85, 247", dot: "#c084fc", text: "#faf5ff" },
    installer: { rgb: "16, 185, 129", dot: "#34d399", text: "#ecfdf5" },
    cache: { rgb: "245, 158, 11", dot: "#fbbf24", text: "#fffbeb" },
    system: { rgb: "244, 63, 94", dot: "#fb7185", text: "#fff1f2" },
    image: { rgb: "20, 184, 166", dot: "#2dd4bf", text: "#f0fdfa" },
    audio: { rgb: "217, 70, 239", dot: "#e879f9", text: "#fdf4ff" },
    code: { rgb: "100, 116, 139", dot: "#94a3b8", text: "#f8fafc" },
    other: { rgb: "82, 82, 91", dot: "#a1a1aa", text: "#e4e4e7" },
  };
  const p = catMap[node.category] ?? catMap.other;
  if (node.isDir) {
    return {
      bg: `rgba(24, 24, 28, ${depth === 0 ? 0.92 : 0.85})`,
      border: isSelected
        ? "#ffffff"
        : isHovered
          ? "rgba(255,255,255,0.45)"
          : "rgba(255,255,255,0.16)",
      headerBg: "rgba(255,255,255,0.06)",
      titleColor: "#fafafa",
      sizeColor: "#a1a1aa",
      accentDot: "#d4d4d8",
    };
  }
  return {
    bg: `rgba(${p.rgb}, ${isHovered ? 0.34 : 0.24})`,
    border: isSelected
      ? "#ffffff"
      : isHovered
        ? `rgba(${p.rgb}, 0.9)`
        : `rgba(${p.rgb}, 0.45)`,
    headerBg: "transparent",
    titleColor: p.text,
    sizeColor: "rgba(255,255,255,0.78)",
    accentDot: p.dot,
  };
}

export const CATEGORY_DOT_COLORS: Record<string, string> = {
  folder: "#f59e0b",
  video: "#38bdf8",
  game: "#818cf8",
  archive: "#c084fc",
  installer: "#34d399",
  cache: "#fb923c",
  system: "#f472b6",
  image: "#2dd4bf",
  audio: "#a78bfa",
  code: "#94a3b8",
  other: "#71717a",
  free: "#10b981",
};
