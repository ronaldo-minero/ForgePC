import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Eye,
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileMusic,
  FileVideo,
  Flame,
  Folder,
  FolderOpen,
  FolderSearch,
  HardDrive,
  HeartPulse,
  Home,
  Layers,
  List,
  Lock,
  Minus,
  Package,
  Palette,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  cancelStorageScan,
  deleteStorageItems,
  emptyStorageRecycleBin,
  getStorageSubtree,
  listStorageDrives,
  pickStorageFolderDialog,
  revealStorageInExplorer,
  scanStorageDisk,
  subscribeStorageScanProgress,
} from "../lib/tauriBridge";
import {
  CATEGORY_DOT_COLORS,
  computeNestedTreemap,
  formatBytes,
  formatCompactCount,
  formatTimestamp,
  getTileStyle,
  type LayoutTile,
  type TreemapPaletteMode,
} from "../lib/treemap";
import type {
  StorageDriveInfo,
  StorageNodeDto,
  StorageScanProgress,
  StorageSubtreeResponse,
} from "../types";
import { DiskHealthPanel } from "./DiskHealthPanel";
import { QuickCleanupPanel } from "./QuickCleanupPanel";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";

export const OPEN_DISK_HEALTH_EVENT = "forgepc-open-disk-health";

interface StorageTabProps {
  onNotify: (kind: "success" | "error" | "info", text: string) => void;
}

type StorageSection = "visual" | "smart";

type InspectorView = "inspector" | "largest" | "list";

interface ContextMenuState {
  x: number;
  y: number;
  node: StorageNodeDto;
}

interface PendingDeleteState {
  items: { name: string; path: string; sizeBytes: number; isDir: boolean; protection: string }[];
  permanent: boolean;
}

const QUICK_FILTERS: {
  id: string;
  label: string;
  category?: string;
  minSizeBytes?: number;
}[] = [
  { id: "all", label: "Tudo" },
  { id: "gt1gb", label: "> 1 GB", minSizeBytes: 1_073_741_824 },
  { id: "gt100mb", label: "> 100 MB", minSizeBytes: 104_857_600 },
  { id: "video", label: "Vídeos", category: "video" },
  { id: "game", label: "Jogos", category: "game" },
  { id: "archive", label: "Compactados", category: "archive" },
  { id: "installer", label: "Instaladores", category: "installer" },
  { id: "cache", label: "Cache & Temp", category: "cache" },
];

function CategoryIcon({
  category,
  isDir,
  className = "w-3.5 h-3.5",
}: {
  category: string;
  isDir: boolean;
  className?: string;
}) {
  if (isDir) return <Folder className={className} />;
  switch (category) {
    case "video":
      return <FileVideo className={className} />;
    case "archive":
      return <FileArchive className={className} />;
    case "installer":
      return <Package className={className} />;
    case "image":
      return <FileImage className={className} />;
    case "audio":
      return <FileMusic className={className} />;
    case "code":
      return <FileCode2 className={className} />;
    case "cache":
      return <Flame className={className} />;
    case "system":
      return <Lock className={className} />;
    default:
      return <File className={className} />;
  }
}

function getParentPathLabel(fullPath: string): string {
  const idx = fullPath.lastIndexOf("\\");
  if (idx <= 2) return fullPath;
  return fullPath.slice(0, idx);
}

export function StorageTab({ onNotify }: StorageTabProps) {
  const [section, setSection] = useState<StorageSection>(() => {
    try {
      if (sessionStorage.getItem(OPEN_DISK_HEALTH_EVENT) === "1") {
        sessionStorage.removeItem(OPEN_DISK_HEALTH_EVENT);
        return "smart";
      }
    } catch {
      // ignore SSR/storage errors
    }
    return "visual";
  });

  useEffect(() => {
    const onOpenHealth = () => {
      try {
        sessionStorage.removeItem(OPEN_DISK_HEALTH_EVENT);
      } catch {
        // ignore
      }
      setSection("smart");
    };
    window.addEventListener(OPEN_DISK_HEALTH_EVENT, onOpenHealth);
    return () => window.removeEventListener(OPEN_DISK_HEALTH_EVENT, onOpenHealth);
  }, []);

  const [drives, setDrives] = useState<StorageDriveInfo[]>([]);
  const [loadingDrives, setLoadingDrives] = useState(true);

  const [activeScanRoot, setActiveScanRoot] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [subtree, setSubtree] = useState<StorageSubtreeResponse | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<StorageScanProgress | null>(null);

  // Treemap display controls (SpaceSniffer-inspired)
  const [detailDepth, setDetailDepth] = useState<number>(2);
  const [paletteMode, setPaletteMode] = useState<TreemapPaletteMode>("classic");
  const [showFreeSpace, setShowFreeSpace] = useState<boolean>(false);

  // Filters
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeQuickFilter, setActiveQuickFilter] = useState<string>("all");

  // Selection, hover, context menu, inspector
  const [selectedNode, setSelectedNode] = useState<StorageNodeDto | null>(null);
  const [hoveredNode, setHoveredNode] = useState<StorageNodeDto | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorView>("inspector");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Bulk cleaning selection (for Largest Files & List tabs)
  const [checkedPaths, setCheckedPaths] = useState<Map<string, StorageNodeDto>>(new Map());
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteState | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [emptyingBin, setEmptyingBin] = useState(false);
  const [sessionFreedBytes, setSessionFreedBytes] = useState(0);

  // Treemap container size measurement
  const treemapContainerRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 820, height: 520 });

  // Debounce search text
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Measure treemap container dynamically
  useEffect(() => {
    const el = treemapContainerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setCanvasSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeScanRoot]);

  // Load logical drives on mount
  const refreshDrives = useCallback(async () => {
    setLoadingDrives(true);
    try {
      const list = await listStorageDrives();
      setDrives(list);
    } catch (e) {
      onNotify("error", `Falha ao listar discos: ${String(e)}`);
    } finally {
      setLoadingDrives(false);
    }
  }, [onNotify]);

  useEffect(() => {
    refreshDrives();
  }, [refreshDrives]);

  // Subscribe to real-time SpaceSniffer scan progress events
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    subscribeStorageScanProgress((ev) => {
      setScanProgress(ev);
      if (ev.done) {
        setScanning(false);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Close context menu on any outside click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [contextMenu]);

  // Query cached subtree whenever path, depth, or filters change
  const fetchCurrentSubtree = useCallback(
    async (scanRoot: string, targetPath: string) => {
      const qf = QUICK_FILTERS.find((f) => f.id === activeQuickFilter);
      try {
        const res = await getStorageSubtree({
          scanRoot,
          targetPath,
          maxDepth: detailDepth,
          searchQuery: debouncedSearch || null,
          categoryFilter: qf?.category ?? null,
          minSizeBytes: qf?.minSizeBytes ?? null,
        });
        setSubtree(res);
        setCurrentPath(res.currentPath);
      } catch {
        // Not scanned yet
      }
    },
    [activeQuickFilter, debouncedSearch, detailDepth]
  );

  useEffect(() => {
    if (!activeScanRoot || !currentPath || scanning) return;
    fetchCurrentSubtree(activeScanRoot, currentPath);
  }, [activeScanRoot, currentPath, scanning, fetchCurrentSubtree]);

  // Start scanning a drive or custom folder
  const handleSelectDriveOrFolder = useCallback(
    async (rootPath: string, forceRescan = false) => {
      setContextMenu(null);
      setSelectedNode(null);
      setHoveredNode(null);
      setCheckedPaths(new Map());
      setActiveScanRoot(rootPath);
      setCurrentPath(rootPath);
      setScanning(true);
      setScanProgress(null);

      try {
        const res = await scanStorageDisk(rootPath, forceRescan);
        setSubtree(res);
        setCurrentPath(res.currentPath);
        setScanning(false);
        setScanProgress(null);

        // Apply active filters right away if user had a filter set
        const qf = QUICK_FILTERS.find((f) => f.id === activeQuickFilter);
        if (debouncedSearch || qf?.category || qf?.minSizeBytes || detailDepth !== 2) {
          const filtered = await getStorageSubtree({
            scanRoot: rootPath,
            targetPath: res.currentPath,
            maxDepth: detailDepth,
            searchQuery: debouncedSearch || null,
            categoryFilter: qf?.category ?? null,
            minSizeBytes: qf?.minSizeBytes ?? null,
          });
          setSubtree(filtered);
        }
      } catch (err) {
        setScanning(false);
        const msg = String(err);
        if (!msg.toLowerCase().includes("cancelada")) {
          onNotify("error", msg);
        }
      }
    },
    [activeQuickFilter, debouncedSearch, detailDepth, onNotify]
  );

  const handlePickCustomFolder = async () => {
    const picked = await pickStorageFolderDialog();
    if (!picked) return;
    handleSelectDriveOrFolder(picked, true);
  };

  const handleCancelScan = async () => {
    await cancelStorageScan();
    setScanning(false);
    onNotify("info", "Varredura interrompida.");
  };

  const handleZoomInto = useCallback(
    (node: StorageNodeDto) => {
      if (!node.isDir || node.isGrouped || node.category === "free") return;
      if (scanning) return;
      setContextMenu(null);
      setSelectedNode(null);
      setHoveredNode(null);
      setCheckedPaths(new Map());
      setCurrentPath(node.path);
    },
    [scanning]
  );

  const handleGoUp = useCallback(() => {
    if (!subtree || subtree.breadcrumbs.length <= 1 || scanning) return;
    const parent = subtree.breadcrumbs[subtree.breadcrumbs.length - 2];
    setSelectedNode(null);
    setHoveredNode(null);
    setCheckedPaths(new Map());
    setCurrentPath(parent.path);
  }, [subtree, scanning]);

  const handleGoRoot = useCallback(() => {
    if (!activeScanRoot || scanning) return;
    setSelectedNode(null);
    setHoveredNode(null);
    setCheckedPaths(new Map());
    setCurrentPath(activeScanRoot);
  }, [activeScanRoot, scanning]);

  const handleReveal = useCallback(
    async (path: string) => {
      try {
        await revealStorageInExplorer(path);
      } catch (e) {
        onNotify("error", `Não foi possível abrir no Explorer: ${String(e)}`);
      }
    },
    [onNotify]
  );

  const handleCopyPath = useCallback(
    async (path: string) => {
      try {
        await navigator.clipboard.writeText(path);
        onNotify("info", "Caminho copiado para a área de transferência.");
      } catch {
        onNotify("error", "Falha ao copiar caminho.");
      }
    },
    [onNotify]
  );

  const requestDeleteNodes = useCallback(
    (nodes: StorageNodeDto[], permanent: boolean) => {
      const cleanable = nodes.filter(
        (n) => !n.isGrouped && n.category !== "free" && n.protection !== "protected"
      );
      if (cleanable.length === 0) {
        onNotify("error", "Item protegido pelo Windows — não pode ser excluído por segurança.");
        return;
      }
      setContextMenu(null);
      setPendingDelete({
        permanent,
        items: cleanable.map((n) => ({
          name: n.name,
          path: n.path,
          sizeBytes: n.sizeBytes,
          isDir: n.isDir,
          protection: n.protection,
        })),
      });
    },
    [onNotify]
  );

  const confirmDeleteNow = async () => {
    if (!pendingDelete || !activeScanRoot) return;
    setDeleting(true);
    try {
      const paths = pendingDelete.items.map((i) => i.path);
      const res = await deleteStorageItems(activeScanRoot, paths, pendingDelete.permanent);

      if (res.deletedCount > 0) {
        setSessionFreedBytes((prev) => prev + res.freedBytes);
        onNotify(res.failedCount === 0 ? "success" : "info", res.message);

        // Clear deleted from selection and bulk checks
        const deletedSet = new Set(res.deletedPaths.map((p) => p.toLowerCase()));
        setCheckedPaths((prev) => {
          const next = new Map(prev);
          for (const key of Array.from(next.keys())) {
            if (deletedSet.has(key.toLowerCase())) next.delete(key);
          }
          return next;
        });
        if (selectedNode && deletedSet.has(selectedNode.path.toLowerCase())) {
          setSelectedNode(null);
        }

        // Refresh subtree + drives instantaneously
        if (currentPath) {
          await fetchCurrentSubtree(activeScanRoot, currentPath);
        }
        refreshDrives();
      } else {
        onNotify("error", res.message || "Não foi possível excluir o item.");
      }
    } catch (e) {
      onNotify("error", `Erro ao excluir: ${String(e)}`);
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  const handleEmptyRecycleBin = async () => {
    setEmptyingBin(true);
    try {
      const driveRoot =
        activeScanRoot && activeScanRoot.length <= 3 ? activeScanRoot : null;
      const res = await emptyStorageRecycleBin(driveRoot);
      onNotify(res.ok ? "success" : "error", res.message);
      refreshDrives();
      if (activeScanRoot && currentPath && !scanning) {
        fetchCurrentSubtree(activeScanRoot, currentPath);
      }
    } catch (e) {
      onNotify("error", `Falha ao esvaziar Lixeira: ${String(e)}`);
    } finally {
      setEmptyingBin(false);
    }
  };

  // Keyboard shortcuts (Backspace = up, Delete = Recycle Bin, Shift+Delete = Permanent, Escape = close modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        setContextMenu(null);
        if (!deleting) setPendingDelete(null);
        return;
      }
      if (inInput || pendingDelete) return;

      if (e.key === "Backspace") {
        e.preventDefault();
        handleGoUp();
      } else if (
        e.key === "Delete" &&
        selectedNode &&
        !selectedNode.isGrouped &&
        selectedNode.category !== "free" &&
        selectedNode.protection !== "protected"
      ) {
        e.preventDefault();
        requestDeleteNodes([selectedNode], e.shiftKey);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleting, handleGoUp, pendingDelete, requestDeleteNodes, selectedNode]);

  // Build active root node for the treemap (live preview while scanning, or full subtree when ready)
  const displayRootNode: StorageNodeDto | null = useMemo(() => {
    if (scanning && scanProgress?.previewRoot) {
      return scanProgress.previewRoot;
    }
    if (!subtree) return null;

    const root = subtree.rootNode;
    const isAtScanRoot =
      subtree.currentPath.toLowerCase() === subtree.scanRoot.toLowerCase();

    if (
      showFreeSpace &&
      isAtScanRoot &&
      !subtree.filterApplied &&
      subtree.driveFreeBytes > 0
    ) {
      const freeNode: StorageNodeDto = {
        name: "Espaço Livre",
        path: `${subtree.scanRoot}::__free__`,
        isDir: false,
        sizeBytes: subtree.driveFreeBytes,
        fileCount: 0,
        dirCount: 0,
        ext: "",
        category: "free",
        modifiedTs: 0,
        protection: "protected",
        protectionReason: "Espaço livre disponível no volume.",
        isGrouped: false,
        groupedCount: 0,
        children: [],
      };
      return {
        ...root,
        sizeBytes: root.sizeBytes + subtree.driveFreeBytes,
        children: [...root.children, freeNode],
      };
    }

    return root;
  }, [scanning, scanProgress, subtree, showFreeSpace]);

  // Compute squarified treemap tiles
  const layoutTiles = useMemo(() => {
    if (!displayRootNode || displayRootNode.children.length === 0) return [];
    return computeNestedTreemap(
      displayRootNode.children,
      { x: 0, y: 0, w: canvasSize.width, h: canvasSize.height },
      scanning ? 2 : detailDepth,
      0
    );
  }, [displayRootNode, canvasSize, detailDepth, scanning]);

  // Checked bulk summary
  const checkedList = useMemo(() => Array.from(checkedPaths.values()), [checkedPaths]);
  const checkedTotalBytes = useMemo(
    () => checkedList.reduce((acc, n) => acc + n.sizeBytes, 0),
    [checkedList]
  );

  const toggleCheckNode = (node: StorageNodeDto) => {
    if (node.protection === "protected" || node.isGrouped) return;
    setCheckedPaths((prev) => {
      const next = new Map(prev);
      if (next.has(node.path)) next.delete(node.path);
      else next.set(node.path, node);
      return next;
    });
  };

  // Recursive SpaceSniffer tile renderer
  const renderTile = (tile: LayoutTile) => {
    const { node, rect, depth, headerHeight, children } = tile;
    if (rect.w < 2 || rect.h < 2) return null;

    const isSelected = selectedNode?.path === node.path;
    const isHovered = hoveredNode?.path === node.path;
    const style = getTileStyle(node, depth, paletteMode, isSelected, isHovered);
    const hasNested = children.length > 0 && headerHeight > 0;

    const showHeaderLabel = hasNested && rect.w >= 46;
    const showLeafTitle = !hasNested && rect.w >= 42 && rect.h >= 18;
    const showLeafSize = !hasNested && rect.w >= 48 && rect.h >= 34;
    const showLeafExt = !hasNested && !node.isDir && node.ext && rect.w >= 90 && rect.h >= 56;

    const handleClick = (e: ReactMouseEvent) => {
      e.stopPropagation();
      setContextMenu(null);
      if (node.isGrouped) {
        setInspectorTab("list");
        return;
      }
      setSelectedNode(node);
      setInspectorTab("inspector");
    };

    const handleDoubleClick = (e: ReactMouseEvent) => {
      e.stopPropagation();
      if (node.isDir && !node.isGrouped) {
        handleZoomInto(node);
      } else if (!node.isGrouped && node.category !== "free") {
        handleReveal(node.path);
      }
    };

    const handleContextMenu = (e: ReactMouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (node.isGrouped || node.category === "free") return;
      setSelectedNode(node);
      const menuW = 216;
      const menuH = 210;
      const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
      const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
      setContextMenu({ x, y, node });
    };

    return (
      <div
        key={`${node.path}-${depth}`}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onMouseEnter={(e) => {
          e.stopPropagation();
          setHoveredNode(node);
        }}
        onMouseLeave={(e) => {
          e.stopPropagation();
          setHoveredNode((cur) => (cur?.path === node.path ? null : cur));
        }}
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.h,
          backgroundColor: style.bg,
          borderColor: style.border,
          borderWidth: isSelected ? 1.5 : 1,
        }}
        className={`absolute rounded-[5px] border overflow-hidden select-none transition-[background-color,border-color] duration-100 ${
          node.isGrouped
            ? "cursor-pointer border-dashed"
            : node.category === "free"
              ? "cursor-default"
              : "cursor-pointer"
        }`}
      >
        {hasNested ? (
          <>
            {/* Nested Folder Header Bar (SpaceSniffer style) */}
            <div
              style={{ height: headerHeight, backgroundColor: style.headerBg }}
              className="w-full px-1.5 flex items-center justify-between gap-1.5 border-b border-white/[0.06]"
            >
              {showHeaderLabel && (
                <div className="flex items-center gap-1 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: style.accentDot }}
                  />
                  <span
                    style={{ color: style.titleColor }}
                    className="text-[10.5px] font-semibold truncate leading-none"
                  >
                    {node.name}
                  </span>
                </div>
              )}
              {rect.w >= 115 && (
                <span
                  style={{ color: style.sizeColor }}
                  className="text-[9.5px] font-mono-code tabular-nums shrink-0 leading-none opacity-90"
                >
                  {formatBytes(node.sizeBytes, 1)}
                </span>
              )}
            </div>
            {/* Recursively positioned inner tiles (relative to this tile's origin!) */}
            {children.map((child) =>
              renderTile({
                ...child,
                rect: {
                  x: child.rect.x - rect.x,
                  y: child.rect.y - rect.y,
                  w: child.rect.w,
                  h: child.rect.h,
                },
              })
            )}
          </>
        ) : (
          /* Leaf File or Compact Folder Tile */
          <div className="w-full h-full p-1.5 flex flex-col justify-between overflow-hidden">
            {showLeafTitle && (
              <div className="flex items-start justify-between gap-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  {rect.w >= 65 && (
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0 mt-0.5"
                      style={{ backgroundColor: style.accentDot }}
                    />
                  )}
                  <span
                    style={{ color: style.titleColor }}
                    className="text-[11px] font-medium leading-tight truncate"
                  >
                    {node.name}
                  </span>
                </div>
                {node.protection === "protected" && rect.w >= 82 && node.category !== "free" && (
                  <Lock className="w-2.5 h-2.5 text-white/40 shrink-0 mt-0.5" />
                )}
              </div>
            )}

            {showLeafSize && (
              <div className="flex items-end justify-between gap-1 mt-auto">
                <span
                  style={{ color: style.sizeColor }}
                  className="text-[10px] font-mono-code tabular-nums leading-none"
                >
                  {formatBytes(node.sizeBytes, 1)}
                </span>
                {showLeafExt && (
                  <span className="text-[9px] font-mono-code uppercase px-1 py-0.5 rounded bg-black/30 text-white/60 leading-none">
                    .{node.ext}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const inspectedNode = selectedNode ?? subtree?.rootNode ?? null;
  const activeFilterCount =
    (debouncedSearch ? 1 : 0) + (activeQuickFilter !== "all" ? 1 : 0);

  return (
    <div className="space-y-5 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div className="space-y-1">
          <TabEyebrow tab="storage" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Armazenamento & Saúde S.M.A.R.T.
          </h1>
          <p className="text-[13px] text-zinc-400">
            {section === "smart"
              ? "Diagnóstico estilo CrystalDiskInfo: saúde em %, ciclos de energia, horas executadas, temperatura e sensores S.M.A.R.T. com alerta ou erro."
              : "Selecione um disco para mapear blocos proporcionais ao tamanho, explorar pastas com duplo clique e limpar arquivos pesados."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {section === "visual" && sessionFreedBytes > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-mono-code tabular-nums">
              <Sparkles className="w-3.5 h-3.5" />
              Liberado: +{formatBytes(sessionFreedBytes)}
            </div>
          )}

          {section === "visual" && (
            <>
              <button
                onClick={handleEmptyRecycleBin}
                disabled={emptyingBin}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
                title="Esvaziar a Lixeira do Windows"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {emptyingBin ? "Esvaziando..." : "Esvaziar Lixeira"}
              </button>

              <button
                onClick={handlePickCustomFolder}
                disabled={scanning}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                Analisar Pasta...
              </button>

              <button
                onClick={refreshDrives}
                disabled={loadingDrives}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDrives ? "animate-spin" : ""}`} />
                Discos
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mode Switcher: Visual Cleanup vs S.M.A.R.T. Disk Health (CrystalDiskInfo) */}
      <div
        role="tablist"
        aria-label="Modo da aba Armazenamento"
        className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-[#0A0A0C] border border-white/[0.08] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={section === "visual"}
          onClick={() => setSection("visual")}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer ${
            section === "visual"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-zinc-400 hover:text-white"
          }`}
        >
          <HardDrive className="w-3.5 h-3.5" />
          Mapa Visual & Limpeza
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "smart"}
          onClick={() => setSection("smart")}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer ${
            section === "smart"
              ? "bg-white text-black font-semibold shadow-sm"
              : "text-zinc-400 hover:text-white"
          }`}
        >
          <HeartPulse className="w-3.5 h-3.5" />
          Saúde S.M.A.R.T. (CrystalDisk)
        </button>
      </div>

      {section === "smart" ? (
        <DiskHealthPanel onNotify={onNotify} />
      ) : (
        <>
      {/* Limpeza Rápida: caches conhecidos + pastas mais pesadas */}
      <QuickCleanupPanel
        onNotify={onNotify}
        onMapFolder={(p) => {
          handleSelectDriveOrFolder(p, true);
          window.requestAnimationFrame(() =>
            document
              .getElementById("storage-map-anchor")
              ?.scrollIntoView({ behavior: "smooth", block: "start" })
          );
        }}
        onFreed={(bytes) => {
          setSessionFreedBytes((prev) => prev + bytes);
          refreshDrives();
        }}
      />

      {/* Disk Selector Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
        {loadingDrives && drives.length === 0 ? (
          [1, 2].map((i) => (
            <div
              key={i}
              className="h-[98px] rounded-xl bg-[#0D0D0F] border border-white/[0.06] animate-pulse"
            />
          ))
        ) : (
          drives.map((d) => {
            const pct = d.totalBytes > 0 ? Math.min(100, (d.usedBytes / d.totalBytes) * 100) : 0;
            const isActive =
              activeScanRoot?.toUpperCase() === d.rootPath.toUpperCase();
            const isCritical = pct >= 90;
            const isWarning = pct >= 75 && pct < 90;

            return (
              <SpotlightCard
                key={d.rootPath}
                active={isActive}
                onClick={() => handleSelectDriveOrFolder(d.rootPath, false)}
                className="rounded-xl p-3.5 cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center font-mono-code font-bold text-sm shrink-0 border transition-colors ${
                        isActive
                          ? "bg-white text-black border-white"
                          : "bg-white/[0.05] text-zinc-100 border-white/[0.09] group-hover:border-white/25"
                      }`}
                    >
                      {d.driveLetter}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-white truncate">
                          {d.label}
                        </span>
                        {d.isSystemDrive && (
                          <span className="text-[9px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 shrink-0">
                            SYS
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] font-mono-code text-zinc-500">
                        {d.driveType} · {d.fileSystem}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`text-[11px] font-mono-code tabular-nums font-semibold ${
                      isCritical
                        ? "text-rose-400"
                        : isWarning
                          ? "text-amber-300"
                          : "text-zinc-300"
                    }`}
                  >
                    {pct.toFixed(0)}%
                  </span>
                </div>

                {/* Capacity Bar */}
                <div className="mt-3 h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden relative">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      isCritical
                        ? "bg-rose-400"
                        : isWarning
                          ? "bg-amber-400"
                          : isActive
                            ? "bg-white"
                            : "bg-zinc-400"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                  {isActive && scanning && (
                    <div className="absolute inset-0 w-1/3 bg-gradient-to-r from-transparent via-white/80 to-transparent animate-scan-bar" />
                  )}
                </div>

                <div className="mt-2 flex items-center justify-between text-[10.5px] font-mono-code tabular-nums text-zinc-400">
                  <span>{formatBytes(d.usedBytes, 1)} usados</span>
                  <span className="text-emerald-400/90">
                    {formatBytes(d.freeBytes, 1)} livres
                  </span>
                </div>
              </SpotlightCard>
            );
          })
        )}
      </div>

      {/* Empty prompt before selecting a drive */}
      {!activeScanRoot ? (
        <div className="mono-card rounded-2xl p-10 flex flex-col items-center justify-center text-center gap-3 min-h-[380px]">
          <div className="w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/[0.1] flex items-center justify-center">
            <HardDrive className="w-7 h-7 text-white/85" />
          </div>
          <div className="space-y-1 max-w-md">
            <h2 className="text-base font-semibold text-white">
              Escolha um disco acima para iniciar o mapa visual
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Assim como no SpaceSniffer, os maiores arquivos e pastas aparecem como blocos maiores em tempo real. Dê duplo clique em qualquer pasta para entrar ou clique com o botão direito para limpar.
            </p>
          </div>
          {drives.length > 0 && (
            <button
              onClick={() => handleSelectDriveOrFolder(drives[0].rootPath, false)}
              className="btn-mono-primary mt-2 flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5" />
              Escanear {drives[0].driveLetter} ({drives[0].label}) agora
            </button>
          )}
        </div>
      ) : (
        /* Main SpaceSniffer Workspace */
        <div id="storage-map-anchor" className="space-y-3 scroll-mt-4">
          {/* Toolbar Row 1: Navigation + SpaceSniffer Controls */}
          <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] p-2.5 flex flex-wrap items-center justify-between gap-2.5">
            {/* Back / Root / Breadcrumbs */}
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                onClick={handleGoUp}
                disabled={scanning || !subtree || subtree.breadcrumbs.length <= 1}
                className="btn-mono-secondary p-1.5 rounded-lg cursor-pointer disabled:opacity-30"
                title="Voltar uma pasta (Backspace)"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleGoRoot}
                disabled={scanning || !subtree || subtree.breadcrumbs.length <= 1}
                className="btn-mono-secondary p-1.5 rounded-lg cursor-pointer disabled:opacity-30"
                title="Voltar para a raiz"
              >
                <Home className="w-3.5 h-3.5" />
              </button>

              <div className="flex items-center gap-0.5 overflow-x-auto px-1.5 py-1 rounded-lg bg-black/40 border border-white/[0.06] min-w-0 flex-1">
                {subtree && !scanning ? (
                  subtree.breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === subtree.breadcrumbs.length - 1;
                    return (
                      <div key={crumb.path} className="flex items-center shrink-0">
                        {idx > 0 && (
                          <ChevronRight className="w-3 h-3 text-zinc-600 mx-0.5" />
                        )}
                        <button
                          onClick={() => {
                            if (!isLast) {
                              setSelectedNode(null);
                              setCurrentPath(crumb.path);
                            }
                          }}
                          className={`px-1.5 py-0.5 rounded text-xs font-mono-code transition-colors cursor-pointer ${
                            isLast
                              ? "text-white font-semibold bg-white/[0.08]"
                              : "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
                          }`}
                        >
                          {crumb.name}
                          {isLast && (
                            <span className="ml-1.5 text-[10px] text-zinc-400 font-normal">
                              ({formatBytes(crumb.sizeBytes, 1)})
                            </span>
                          )}
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <span className="text-xs font-mono-code text-zinc-300 px-1 truncate">
                    {activeScanRoot}
                  </span>
                )}
              </div>
            </div>

            {/* Right Controls: Detail Depth, Free Space, Palette, Rescan */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {/* Detail Level (- / +) */}
              <div
                className="flex items-center rounded-lg bg-white/[0.04] border border-white/[0.09] p-0.5"
                title="Nível de detalhamento aninhado (como Less/More Detail do SpaceSniffer)"
              >
                <button
                  onClick={() => setDetailDepth((d) => Math.max(1, d - 1))}
                  disabled={detailDepth <= 1}
                  className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                  title="Menos detalhes"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="px-2 text-[10.5px] font-mono-code text-zinc-300 flex items-center gap-1">
                  <Layers className="w-3 h-3 text-zinc-500" />
                  Nível {detailDepth}
                </span>
                <button
                  onClick={() => setDetailDepth((d) => Math.min(3, d + 1))}
                  disabled={detailDepth >= 3}
                  className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                  title="Mais detalhes"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              {/* Show Free Space Toggle */}
              <button
                onClick={() => setShowFreeSpace((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  showFreeSpace
                    ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                    : "bg-white/[0.04] border-white/[0.09] text-zinc-400 hover:text-white"
                }`}
                title="Mostrar bloco de Espaço Livre no mapa (estilo SpaceSniffer)"
              >
                <Eye className="w-3 h-3" />
                Livre
              </button>

              {/* Palette Cycle */}
              <button
                onClick={() =>
                  setPaletteMode((m) =>
                    m === "classic" ? "category" : m === "category" ? "mono" : "classic"
                  )
                }
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.04] border border-white/[0.09] text-zinc-300 hover:text-white hover:border-white/25 cursor-pointer"
                title="Alternar tema de cores do mapa"
              >
                <Palette className="w-3 h-3 text-amber-400" />
                {paletteMode === "classic"
                  ? "SpaceSniffer"
                  : paletteMode === "category"
                    ? "Por Tipo"
                    : "Mono"}
              </button>

              {/* Rescan / Cancel */}
              {scanning ? (
                <button
                  onClick={handleCancelScan}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/20 border border-rose-400/40 text-rose-200 hover:bg-rose-500/30 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Cancelar
                </button>
              ) : (
                <button
                  onClick={() => handleSelectDriveOrFolder(activeScanRoot, true)}
                  className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                  title="Reescanear este disco do zero"
                >
                  <RefreshCw className="w-3 h-3" />
                  Reescanear
                </button>
              )}
            </div>
          </div>

          {/* Toolbar Row 2: Search & Quick Cleaning Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filtrar nome ou extensão (ex: .mp4, .zip, cache)..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.09] text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-white/35"
              />
              {searchInput && (
                <button
                  onClick={() => setSearchInput("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {QUICK_FILTERS.map((qf) => {
                const active = activeQuickFilter === qf.id;
                return (
                  <button
                    key={qf.id}
                    onClick={() => setActiveQuickFilter(qf.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? "bg-white text-black border-white font-semibold"
                        : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20"
                    }`}
                  >
                    {qf.label}
                  </button>
                );
              })}

              {activeFilterCount > 0 && (
                <button
                  onClick={() => {
                    setSearchInput("");
                    setActiveQuickFilter("all");
                  }}
                  className="px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          </div>

          {/* Live Scanning Telemetry Banner */}
          {scanning && (
            <div className="rounded-xl bg-[#0D0D10] border border-white/[0.12] px-3.5 py-2.5 space-y-1.5 overflow-hidden relative">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <RefreshCw className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                  <span className="font-medium text-white shrink-0">
                    Mapeando {activeScanRoot} em tempo real...
                  </span>
                  {scanProgress?.currentPath && (
                    <span className="text-[11px] font-mono-code text-zinc-500 truncate max-w-[380px]">
                      {scanProgress.currentPath}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono-code tabular-nums text-zinc-300 shrink-0">
                  <span>{formatBytes(scanProgress?.scannedBytes ?? 0)}</span>
                  <span className="text-zinc-500">
                    {formatCompactCount(scanProgress?.scannedFiles ?? 0)} arqs
                  </span>
                  <span className="text-zinc-500">
                    {((scanProgress?.elapsedMs ?? 0) / 1000).toFixed(1)}s
                  </span>
                </div>
              </div>
              <div className="h-1 w-full rounded-full bg-white/[0.07] overflow-hidden relative">
                <div className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-amber-400 to-transparent animate-scan-bar" />
              </div>
            </div>
          )}

          {/* Split View: Treemap Canvas (Left) + Cleaner Inspector Panel (Right) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
            {/* SpaceSniffer Treemap Area */}
            <div className="xl:col-span-8 flex flex-col rounded-2xl bg-[#08080A] border border-white/[0.09] overflow-hidden">
              <div
                ref={treemapContainerRef}
                className="relative w-full h-[520px] bg-[#060608] overflow-hidden"
                onClick={() => {
                  setSelectedNode(null);
                  setContextMenu(null);
                }}
              >
                {layoutTiles.length > 0 ? (
                  layoutTiles.map((tile) => renderTile(tile))
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 gap-2">
                    {scanning ? (
                      <>
                        <RefreshCw className="w-6 h-6 text-amber-400 animate-spin" />
                        <div className="text-xs text-zinc-400">
                          Lendo diretórios iniciais de {activeScanRoot}...
                        </div>
                      </>
                    ) : (
                      <>
                        <FolderOpen className="w-7 h-7 text-zinc-600" />
                        <div className="text-sm font-medium text-zinc-300">
                          Nenhum arquivo corresponde ao filtro atual
                        </div>
                        <div className="text-xs text-zinc-500">
                          Limpe os filtros ou volte para a pasta anterior.
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Live Hover Status Footer Bar (SpaceSniffer style) */}
              <div className="px-3.5 py-2 bg-[#0B0B0D] border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px] min-h-[34px]">
                {hoveredNode ? (
                  <>
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            CATEGORY_DOT_COLORS[hoveredNode.category] ?? "#71717a",
                        }}
                      />
                      <span className="font-mono-code text-zinc-200 truncate">
                        {hoveredNode.isGrouped ? hoveredNode.name : hoveredNode.path}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono-code tabular-nums shrink-0 text-zinc-300">
                      <span className="font-semibold text-white">
                        {formatBytes(hoveredNode.sizeBytes)}
                      </span>
                      {displayRootNode && displayRootNode.sizeBytes > 0 && (
                        <span className="text-zinc-500">
                          {((hoveredNode.sizeBytes / displayRootNode.sizeBytes) * 100).toFixed(1)}%
                        </span>
                      )}
                      {hoveredNode.isDir && (
                        <span className="text-zinc-500">
                          {formatCompactCount(hoveredNode.fileCount)} arqs
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-zinc-500 flex items-center gap-2 flex-wrap">
                      <span>Clique: inspecionar</span>
                      <span>·</span>
                      <span>Duplo clique: entrar na pasta</span>
                      <span>·</span>
                      <span>Botão direito: limpar / Explorer</span>
                    </div>
                    {subtree && (
                      <div className="font-mono-code text-zinc-500 tabular-nums">
                        {formatCompactCount(subtree.totalScannedFiles)} arquivos ·{" "}
                        {(subtree.scanDurationMs / 1000).toFixed(1)}s
                        {subtree.skippedDirs > 0
                          ? ` · ${subtree.skippedDirs} pastas restritas`
                          : ""}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Right Cleaner & Inspector Panel */}
            <div className="xl:col-span-4 flex flex-col rounded-2xl bg-[#0A0A0C] border border-white/[0.09] overflow-hidden h-[555px]">
              {/* Panel Tabs */}
              <div className="grid grid-cols-3 border-b border-white/[0.07] bg-[#0D0D10] p-1 gap-1">
                <button
                  onClick={() => setInspectorTab("inspector")}
                  className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    inspectorTab === "inspector"
                      ? "bg-white text-black font-semibold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Inspetor
                </button>
                <button
                  onClick={() => setInspectorTab("largest")}
                  className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 ${
                    inspectorTab === "largest"
                      ? "bg-white text-black font-semibold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Flame className="w-3 h-3" />
                  Maiores
                </button>
                <button
                  onClick={() => setInspectorTab("list")}
                  className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 ${
                    inspectorTab === "list"
                      ? "bg-white text-black font-semibold"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <List className="w-3 h-3" />
                  Lista
                </button>
              </div>

              {/* Panel Body */}
              <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
                {inspectorTab === "inspector" && (
                  <>
                    {inspectedNode ? (
                      <div className="space-y-3.5">
                        {/* Selected Item Header */}
                        <div className="flex items-start gap-2.5">
                          <div className="w-9 h-9 rounded-lg bg-white/[0.06] border border-white/[0.1] flex items-center justify-center shrink-0 text-amber-300">
                            <CategoryIcon
                              category={inspectedNode.category}
                              isDir={inspectedNode.isDir}
                              className="w-4 h-4"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-white break-all leading-snug">
                              {inspectedNode.name}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-300">
                                {inspectedNode.isDir
                                  ? "Pasta"
                                  : inspectedNode.ext
                                    ? `.${inspectedNode.ext}`
                                    : "Arquivo"}
                              </span>

                              {inspectedNode.protection === "protected" ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-400/25">
                                  <Lock className="w-2.5 h-2.5" />
                                  Protegido
                                </span>
                              ) : inspectedNode.protection === "caution" ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                                  <ShieldAlert className="w-2.5 h-2.5" />
                                  Atenção
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                                  <ShieldCheck className="w-2.5 h-2.5" />
                                  Limpável
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Key Metrics */}
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-2.5">
                            <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                              Tamanho
                            </div>
                            <div className="text-base font-bold font-mono-code tabular-nums text-white mt-0.5">
                              {formatBytes(inspectedNode.sizeBytes)}
                            </div>
                          </div>
                          <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-2.5">
                            <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                              % da Pasta Atual
                            </div>
                            <div className="text-base font-bold font-mono-code tabular-nums text-zinc-200 mt-0.5">
                              {subtree && subtree.rootNode.sizeBytes > 0
                                ? `${Math.min(
                                    100,
                                    (inspectedNode.sizeBytes / subtree.rootNode.sizeBytes) * 100
                                  ).toFixed(1)}%`
                                : "—"}
                            </div>
                          </div>
                        </div>

                        <div className="rounded-xl bg-black/40 border border-white/[0.06] p-2.5 space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between text-zinc-400">
                            <span>Caminho completo</span>
                            <button
                              onClick={() => handleCopyPath(inspectedNode.path)}
                              className="text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              Copiar
                            </button>
                          </div>
                          <div className="font-mono-code text-[10.5px] text-zinc-300 break-all select-text">
                            {inspectedNode.path}
                          </div>
                          <div className="pt-1.5 border-t border-white/[0.05] flex items-center justify-between text-[10.5px] font-mono-code text-zinc-500">
                            <span>
                              {inspectedNode.isDir
                                ? `${formatCompactCount(inspectedNode.fileCount)} arqs · ${formatCompactCount(inspectedNode.dirCount)} pastas`
                                : "Arquivo individual"}
                            </span>
                            <span>Mod: {formatTimestamp(inspectedNode.modifiedTs)}</span>
                          </div>
                        </div>

                        {inspectedNode.protectionReason && (
                          <div
                            className={`rounded-lg px-2.5 py-2 text-[11px] flex items-start gap-2 border ${
                              inspectedNode.protection === "protected"
                                ? "bg-rose-500/10 border-rose-400/25 text-rose-200"
                                : "bg-amber-500/10 border-amber-400/25 text-amber-200"
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{inspectedNode.protectionReason}</span>
                          </div>
                        )}

                        {/* Quick Action Buttons */}
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            {inspectedNode.isDir &&
                              inspectedNode.path !== subtree?.currentPath && (
                                <button
                                  onClick={() => handleZoomInto(inspectedNode)}
                                  className="btn-mono-secondary flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-medium cursor-pointer"
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                  Abrir Pasta
                                </button>
                              )}
                            <button
                              onClick={() => handleReveal(inspectedNode.path)}
                              className={`btn-mono-secondary flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-medium cursor-pointer ${
                                !inspectedNode.isDir ||
                                inspectedNode.path === subtree?.currentPath
                                  ? "col-span-2"
                                  : ""
                              }`}
                            >
                              <FolderSearch className="w-3.5 h-3.5" />
                              Mostrar no Explorer
                            </button>
                          </div>

                          {inspectedNode.protection !== "protected" &&
                            inspectedNode.category !== "free" &&
                            !inspectedNode.isGrouped && (
                              <div className="grid grid-cols-2 gap-2 pt-1">
                                <button
                                  onClick={() =>
                                    requestDeleteNodes([inspectedNode], false)
                                  }
                                  className="btn-mono-primary flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Mover p/ Lixeira
                                </button>
                                <button
                                  onClick={() =>
                                    requestDeleteNodes([inspectedNode], true)
                                  }
                                  className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-medium bg-rose-500/15 border border-rose-400/35 text-rose-200 hover:bg-rose-500/25 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Excluir Direto
                                </button>
                              </div>
                            )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-zinc-500 text-center py-8">
                        Clique em qualquer bloco do mapa para inspecionar e limpar.
                      </div>
                    )}

                    {/* Category Breakdown for Current Folder */}
                    {subtree && subtree.categoryStats.length > 0 && (
                      <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                            Por Tipo nesta Pasta
                          </span>
                          <span className="text-[10px] font-mono-code text-zinc-500">
                            Clique p/ filtrar
                          </span>
                        </div>
                        <div className="space-y-2">
                          {subtree.categoryStats.slice(0, 6).map((stat) => {
                            const dot =
                              CATEGORY_DOT_COLORS[stat.category] ?? "#71717a";
                            const canFilter = QUICK_FILTERS.some(
                              (q) => q.category === stat.category
                            );
                            return (
                              <button
                                key={stat.category}
                                onClick={() => {
                                  if (canFilter) {
                                    setActiveQuickFilter((cur) =>
                                      cur === stat.category ? "all" : stat.category
                                    );
                                  }
                                }}
                                className={`w-full text-left space-y-1 rounded-lg p-1.5 -mx-1.5 transition-colors ${
                                  canFilter
                                    ? "hover:bg-white/[0.04] cursor-pointer"
                                    : "cursor-default"
                                }`}
                              >
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="flex items-center gap-1.5 text-zinc-200 truncate">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: dot }}
                                    />
                                    {stat.label}
                                  </span>
                                  <span className="font-mono-code tabular-nums text-zinc-400 shrink-0">
                                    {formatBytes(stat.sizeBytes, 1)} ({stat.percent.toFixed(0)}%)
                                  </span>
                                </div>
                                <div className="h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${Math.max(2, stat.percent)}%`,
                                      backgroundColor: dot,
                                    }}
                                  />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {inspectorTab === "largest" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 pb-1">
                      <span>Top maiores arquivos nesta pasta</span>
                      {checkedList.length > 0 && (
                        <button
                          onClick={() => setCheckedPaths(new Map())}
                          className="text-zinc-400 hover:text-white cursor-pointer"
                        >
                          Limpar seleção
                        </button>
                      )}
                    </div>

                    {subtree && subtree.largestFiles.length > 0 ? (
                      subtree.largestFiles.map((file) => {
                        const checked = checkedPaths.has(file.path);
                        const locked = file.protection === "protected";
                        const dot = CATEGORY_DOT_COLORS[file.category] ?? "#71717a";
                        return (
                          <div
                            key={file.path}
                            onClick={() => setSelectedNode(file)}
                            className={`rounded-lg border p-2 transition-colors flex items-start gap-2 cursor-pointer ${
                              checked
                                ? "bg-white/[0.08] border-white/35"
                                : selectedNode?.path === file.path
                                  ? "bg-white/[0.05] border-white/20"
                                  : "bg-white/[0.02] border-white/[0.06] hover:border-white/15"
                            }`}
                          >
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCheckNode(file);
                              }}
                              disabled={locked}
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                locked
                                  ? "border-white/10 bg-white/[0.02] opacity-40 cursor-not-allowed"
                                  : checked
                                    ? "bg-white border-white text-black cursor-pointer"
                                    : "border-white/25 hover:border-white/60 cursor-pointer"
                              }`}
                              title={locked ? "Protegido pelo Windows" : "Marcar para limpeza"}
                            >
                              {locked ? (
                                <Lock className="w-2.5 h-2.5 text-zinc-500" />
                              ) : (
                                checked && <Check className="w-3 h-3 stroke-[3]" />
                              )}
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11.5px] font-medium text-zinc-100 truncate flex items-center gap-1.5">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: dot }}
                                  />
                                  {file.name}
                                </span>
                                <span className="text-[11px] font-mono-code tabular-nums font-semibold text-white shrink-0">
                                  {formatBytes(file.sizeBytes, 1)}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-2">
                                <span
                                  className="text-[10px] font-mono-code text-zinc-500 truncate"
                                  title={file.path}
                                >
                                  {getParentPathLabel(file.path)}
                                </span>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleReveal(file.path);
                                  }}
                                  className="text-[10px] text-zinc-500 hover:text-white shrink-0 cursor-pointer"
                                  title="Mostrar no Explorer"
                                >
                                  Explorer
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="text-xs text-zinc-500 text-center py-8">
                        Nenhum arquivo encontrado neste escopo.
                      </div>
                    )}
                  </div>
                )}

                {inspectorTab === "list" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 pb-1">
                      <span>
                        Itens diretos ({subtree?.directChildren.length ?? 0})
                      </span>
                      <span className="text-[10px] text-zinc-500">
                        Duplo clique abre pasta
                      </span>
                    </div>

                    {subtree && subtree.directChildren.length > 0 ? (
                      subtree.directChildren.map((item) => {
                        const checked = checkedPaths.has(item.path);
                        const locked = item.protection === "protected";
                        const pct =
                          subtree.rootNode.sizeBytes > 0
                            ? Math.min(
                                100,
                                (item.sizeBytes / subtree.rootNode.sizeBytes) * 100
                              )
                            : 0;
                        return (
                          <div
                            key={item.path}
                            onClick={() => setSelectedNode(item)}
                            onDoubleClick={() =>
                              item.isDir ? handleZoomInto(item) : handleReveal(item.path)
                            }
                            className={`rounded-lg border p-2 transition-colors cursor-pointer space-y-1.5 ${
                              checked
                                ? "bg-white/[0.08] border-white/35"
                                : selectedNode?.path === item.path
                                  ? "bg-white/[0.05] border-white/20"
                                  : "bg-white/[0.02] border-white/[0.06] hover:border-white/15"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleCheckNode(item);
                                }}
                                disabled={locked}
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  locked
                                    ? "border-white/10 opacity-35 cursor-not-allowed"
                                    : checked
                                      ? "bg-white border-white text-black cursor-pointer"
                                      : "border-white/25 hover:border-white/60 cursor-pointer"
                                }`}
                              >
                                {locked ? (
                                  <Lock className="w-2.5 h-2.5 text-zinc-500" />
                                ) : (
                                  checked && <Check className="w-3 h-3 stroke-[3]" />
                                )}
                              </button>

                              <CategoryIcon
                                category={item.category}
                                isDir={item.isDir}
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  item.isDir ? "text-amber-400" : "text-sky-300"
                                }`}
                              />
                              <span className="text-[11.5px] font-medium text-zinc-100 truncate flex-1">
                                {item.name}
                              </span>
                              <span className="text-[11px] font-mono-code tabular-nums text-zinc-200 shrink-0">
                                {formatBytes(item.sizeBytes, 1)}
                              </span>
                            </div>
                            <div className="h-1 w-full rounded-full bg-white/[0.05] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  item.isDir ? "bg-amber-400/80" : "bg-sky-400/80"
                                }`}
                                style={{ width: `${Math.max(1.5, pct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="text-xs text-zinc-500 text-center py-8">
                        Pasta vazia.
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sticky Bulk Clean Footer when items are checked */}
              {checkedList.length > 0 && (
                <div className="p-3 border-t border-white/[0.1] bg-[#111114] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 font-medium">
                      {checkedList.length} selecionado(s)
                    </span>
                    <span className="font-mono-code font-bold text-white tabular-nums">
                      {formatBytes(checkedTotalBytes)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => requestDeleteNodes(checkedList, false)}
                      className="btn-mono-primary py-1.5 px-2.5 rounded-lg text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Lixeira
                    </button>
                    <button
                      onClick={() => requestDeleteNodes(checkedList, true)}
                      className="py-1.5 px-2.5 rounded-lg text-[11px] font-medium bg-rose-500/20 border border-rose-400/40 text-rose-200 hover:bg-rose-500/30 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Excluir Direto
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl bg-[#111115]/98 border border-white/[0.16] shadow-[0_18px_48px_rgba(0,0,0,0.85)] backdrop-blur-xl p-1.5 space-y-0.5 text-xs"
        >
          <div className="px-2.5 py-1.5 border-b border-white/[0.08] mb-1">
            <div className="font-semibold text-white truncate">
              {contextMenu.node.name}
            </div>
            <div className="text-[10.5px] font-mono-code text-zinc-400">
              {formatBytes(contextMenu.node.sizeBytes)}
            </div>
          </div>

          {contextMenu.node.isDir && (
            <button
              onClick={() => handleZoomInto(contextMenu.node)}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:bg-white/[0.08] hover:text-white cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              Entrar na pasta
            </button>
          )}

          <button
            onClick={() => {
              handleReveal(contextMenu.node.path);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <FolderSearch className="w-3.5 h-3.5 text-zinc-400" />
            Mostrar no Explorer
          </button>

          <button
            onClick={() => {
              handleCopyPath(contextMenu.node.path);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            Copiar caminho
          </button>

          <div className="my-1 border-t border-white/[0.08]" />

          {contextMenu.node.protection === "protected" ? (
            <div className="px-2.5 py-1.5 text-[11px] text-rose-300/90 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Protegido pelo Windows
            </div>
          ) : (
            <>
              <button
                onClick={() => requestDeleteNodes([contextMenu.node], false)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-100 hover:bg-white/[0.1] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-amber-300" />
                Mover para a Lixeira
              </button>
              <button
                onClick={() => requestDeleteNodes([contextMenu.node], true)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-rose-300 hover:bg-rose-500/20 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                Excluir permanentemente
              </button>
            </>
          )}
        </div>
      )}

      {/* Safe Deletion Confirmation Modal */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !deleting && setPendingDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#0E0E12] border border-white/[0.15] shadow-[0_24px_80px_rgba(0,0,0,0.9)] p-5 space-y-4 animate-view-enter"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                  pendingDelete.permanent
                    ? "bg-rose-500/15 border-rose-400/35 text-rose-400"
                    : "bg-amber-500/15 border-amber-400/35 text-amber-300"
                }`}
              >
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-base font-semibold text-white">
                  {pendingDelete.permanent
                    ? "Excluir permanentemente?"
                    : "Mover para a Lixeira?"}
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {pendingDelete.permanent
                    ? "Esta ação não passa pela Lixeira e não pode ser desfeita."
                    : "Os itens serão enviados para a Lixeira do Windows e podem ser restaurados se precisar."}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-black/50 border border-white/[0.08] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs pb-1.5 border-b border-white/[0.07]">
                <span className="text-zinc-400">
                  {pendingDelete.items.length} item(ns) selecionado(s)
                </span>
                <span className="font-mono-code font-bold text-emerald-300 tabular-nums">
                  Liberar ~
                  {formatBytes(
                    pendingDelete.items.reduce((a, b) => a + b.sizeBytes, 0)
                  )}
                </span>
              </div>

              <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                {pendingDelete.items.slice(0, 8).map((item) => (
                  <div
                    key={item.path}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-zinc-200 font-medium truncate">
                        {item.name}
                      </div>
                      <div className="text-[10px] font-mono-code text-zinc-500 truncate">
                        {item.path}
                      </div>
                    </div>
                    <span className="font-mono-code text-zinc-400 shrink-0 tabular-nums">
                      {formatBytes(item.sizeBytes, 1)}
                    </span>
                  </div>
                ))}
                {pendingDelete.items.length > 8 && (
                  <div className="text-[10.5px] font-mono-code text-zinc-500 pt-1">
                    + {pendingDelete.items.length - 8} outro(s) item(ns)
                  </div>
                )}
              </div>
            </div>

            {pendingDelete.items.some((i) => i.protection === "caution") && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Um ou mais itens estão em pastas de sistema ou aplicativos instalados. Confirme que não são necessários antes de apagar.
                </span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
                className="btn-mono-secondary px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                Cancelar
              </button>
              <button
                onClick={confirmDeleteNow}
                disabled={deleting}
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  pendingDelete.permanent
                    ? "bg-rose-500 text-white hover:bg-rose-400"
                    : "btn-mono-primary"
                }`}
              >
                {deleting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Limpando...
                  </>
                ) : pendingDelete.permanent ? (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir Permanentemente
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Enviar para a Lixeira
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
