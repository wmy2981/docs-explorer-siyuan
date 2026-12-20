import type {
    ExplorerEntry,
    ExplorerLocation,
    GroupBy,
    SortField,
    SortOrder,
} from "../types";
import {escapeSqlLikePattern, escapeSqlString, normalizeDocPath, stripSyExt} from "../utils/format";

export interface BreadcrumbSegment {
    label: string;
    location: ExplorerLocation;
    isCurrent: boolean;
    /** 当前段若为容器级（工作空间/笔记本/文档），可用于在段间 `>` 弹出下拉子项。 */
    childrenScope?: {
        kind: "workspace" | "notebook" | "doc";
        notebookId?: string;
        docPath?: string;
    };
}

export interface EntryGroup {
    key: string;
    label: string;
    entries: ExplorerEntry[];
}

export interface GroupLabels {
    notebooks: string;
    folders: string;
    docs: string;
    today: string;
    thisWeek: string;
    thisMonth: string;
    earlier: string;
    unknownDate: string;
}

export interface LocationLabels {
    home: string;
    workspace: string;
    searchPrefix: string;
}

const COLLATOR = new Intl.Collator(undefined, {numeric: true, sensitivity: "base"});

/** 获取条目在当前视图内的唯一选区键（主页不同分区中的同一文档相互隔离）。 */
export function getEntrySelectionKey(entry: Pick<ExplorerEntry, "id" | "selectionKey">): string {
    return entry.selectionKey || entry.id;
}

/**
 * 裁剪批量文档操作中已被祖先覆盖的冗余子孙文档，并按 id 去重。
 * 保证复制、剪贴或移动同时选中父子文档时维持完整层级、避免重复复制或拆散子文档。
 */
export function pruneDescendantEntries(items: readonly ExplorerEntry[]): ExplorerEntry[] {
    const unique: ExplorerEntry[] = [];
    const seen = new Set<string>();
    for (const item of items) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            unique.push(item);
        }
    }
    const docItems = unique.filter((item) => item.kind === "doc");
    return unique.filter((item) => {
        if (item.kind !== "doc") {
            return true;
        }
        const itemPath = normalizeDocPath(item.path);
        return !docItems.some((other) => {
            if (other.id === item.id || other.notebookId !== item.notebookId) {
                return false;
            }
            const otherStem = stripSyExt(normalizeDocPath(other.path));
            return itemPath.startsWith(`${otherStem}/`);
        });
    });
}

/** 判断两个定位对象是否指向同一视图。 */
export function isSameLocation(a: ExplorerLocation, b: ExplorerLocation): boolean {
    if (a.kind !== b.kind) {
        return false;
    }
    switch (a.kind) {
        case "home":
        case "workspace":
            return true;
        case "notebook":
            return b.kind === "notebook" && a.notebookId === b.notebookId;
        case "doc":
            return b.kind === "doc" && a.notebookId === b.notebookId && a.docId === b.docId;
        case "search":
            return (
                b.kind === "search"
                && a.query === b.query
                && a.recursive === b.recursive
                && isSameLocation(a.scope, b.scope)
            );
    }
}

/** 推入新位置到标签历史栈，裁掉前进分支并避免连续重复入栈。 */
export function pushTabHistory(
    history: ExplorerLocation[],
    historyIndex: number,
    next: ExplorerLocation,
    maxEntries = 50,
): {history: ExplorerLocation[]; historyIndex: number} {
    const current = history[historyIndex];
    if (current && isSameLocation(current, next)) {
        return {history: [...history], historyIndex};
    }
    const truncated = history.slice(0, historyIndex + 1);
    truncated.push(next);
    if (truncated.length > maxEntries) {
        const overflow = truncated.length - maxEntries;
        return {
            history: truncated.slice(overflow),
            historyIndex: truncated.length - overflow - 1,
        };
    }
    return {
        history: truncated,
        historyIndex: truncated.length - 1,
    };
}

export function canGoBack(historyIndex: number): boolean {
    return historyIndex > 0;
}

export function canGoForward(history: ExplorerLocation[], historyIndex: number): boolean {
    return historyIndex >= 0 && historyIndex < history.length - 1;
}

/** 计算当前位置的上一级位置；到达顶层（主页或工作空间根）时返回 null。 */
export function getParentLocation(location: ExplorerLocation): ExplorerLocation | null {
    switch (location.kind) {
        case "home":
            return null;
        case "workspace":
            return {kind: "home"};
        case "notebook":
            return {kind: "workspace"};
        case "search":
            return location.scope;
        case "doc": {
            const cleanPath = normalizeDocPath(location.docPath);
            const parts = cleanPath.split("/").filter(Boolean);
            if (parts.length <= 1) {
                return {
                    kind: "notebook",
                    notebookId: location.notebookId,
                    notebookName: location.notebookName,
                };
            }
            const parentParts = parts.slice(0, -1);
            const parentId = stripSyExt(parentParts[parentParts.length - 1]);
            const parentPath = `/${parentParts.join("/")}.sy`;
            const hParts = location.hPath.split("/").filter(Boolean);
            const hOffset = hParts.length >= parts.length ? 0 : parts.length - hParts.length;
            const parentHIdx = parentParts.length - 1 - hOffset;
            const parentHParts = parentHIdx >= 0 ? hParts.slice(0, parentHIdx + 1) : [];
            const parentName = stripSyExt(parentHParts[parentHParts.length - 1] || parentId);
            return {
                kind: "doc",
                notebookId: location.notebookId,
                notebookName: location.notebookName,
                docId: parentId,
                docPath: parentPath,
                docName: parentName,
                hPath: parentHParts.length > 0 ? `/${parentHParts.join("/")}` : `/${parentId}`,
            };
        }
    }
}

/** 获取定位对应的显示标题。 */
export function getLocationLabel(location: ExplorerLocation, labels: LocationLabels): string {
    switch (location.kind) {
        case "home":
            return labels.home;
        case "workspace":
            return labels.workspace;
        case "notebook":
            return location.notebookName || location.notebookId;
        case "doc":
            return stripSyExt(location.docName) || location.docId;
        case "search":
            return `${labels.searchPrefix}: ${location.query}`;
    }
}

/** 获取定位对应的默认思源内置图标 ID。 */
export function getLocationIcon(location: ExplorerLocation): string {
    switch (location.kind) {
        case "home":
            return "iconStar";
        case "workspace":
            return "iconWorkspace";
        case "notebook":
            return "iconNotebook";
        case "doc":
            return "iconFolder";
        case "search":
            return "iconSearch";
    }
}

/** 将当前位置拆解为 Win11 风格的分段面包屑列表。 */
export function buildBreadcrumbSegments(
    location: ExplorerLocation,
    labels: LocationLabels,
): BreadcrumbSegment[] {
    if (location.kind === "home") {
        return [{label: labels.home, location, isCurrent: true}];
    }
    if (location.kind === "workspace") {
        return [
            {
                label: labels.workspace,
                location,
                isCurrent: true,
                childrenScope: {kind: "workspace"},
            },
        ];
    }
    if (location.kind === "search") {
        const base = buildBreadcrumbSegments(location.scope, labels).map((seg) => ({
            ...seg,
            isCurrent: false,
        }));
        base.push({
            label: `${labels.searchPrefix}: ${location.query}`,
            location,
            isCurrent: true,
        });
        return base;
    }

    const segments: BreadcrumbSegment[] = [
        {
            label: labels.workspace,
            location: {kind: "workspace"},
            isCurrent: false,
            childrenScope: {kind: "workspace"},
        },
        {
            label: location.notebookName || location.notebookId,
            location: {
                kind: "notebook",
                notebookId: location.notebookId,
                notebookName: location.notebookName,
            },
            isCurrent: location.kind === "notebook",
            childrenScope: {kind: "notebook", notebookId: location.notebookId, docPath: "/"},
        },
    ];

    if (location.kind === "doc") {
        const pathParts = normalizeDocPath(location.docPath).split("/").filter(Boolean);
        const hParts = location.hPath.split("/").filter(Boolean);
        // hPath 段数少于 docPath（例如父路径读取失败退化为仅叶标题）时按尾部对齐，避免把叶标题误贴到根祖先段
        const hOffset = hParts.length >= pathParts.length ? 0 : pathParts.length - hParts.length;
        for (let i = 0; i < pathParts.length; i++) {
            const segRaw = pathParts[i];
            const segId = stripSyExt(segRaw);
            const segPath = `/${pathParts.slice(0, i + 1).map((p, idx) => (idx === i ? `${stripSyExt(p)}.sy` : stripSyExt(p))).join("/")}`;
            const hIdx = i - hOffset;
            const segHPath = hIdx >= 0 ? `/${hParts.slice(0, hIdx + 1).join("/")}` : `/${segId}`;
            const segName = (hIdx >= 0 ? hParts[hIdx] : "") || (i === pathParts.length - 1 ? location.docName : segId);
            const isLast = i === pathParts.length - 1;
            segments.push({
                label: stripSyExt(segName),
                location: {
                    kind: "doc",
                    notebookId: location.notebookId,
                    notebookName: location.notebookName,
                    docId: segId,
                    docPath: segPath,
                    docName: stripSyExt(segName),
                    hPath: segHPath,
                },
                isCurrent: isLast,
                childrenScope: {
                    kind: "doc",
                    notebookId: location.notebookId,
                    docPath: segPath,
                },
            });
        }
    }

    return segments;
}

/** 计算条目的分类优先级（笔记本 -> 有子文档的文件夹文档 -> 叶子文档）。 */
function getFolderRank(entry: ExplorerEntry): number {
    if (entry.kind === "notebook") {
        return 0;
    }
    return entry.subFileCount > 0 ? 1 : 2;
}

/** 对资源管理器条目排序（不修改原数组）。 */
export function sortEntries(
    entries: readonly ExplorerEntry[],
    field: SortField,
    order: SortOrder,
    foldersFirst: boolean,
): ExplorerEntry[] {
    const factor = order === "asc" ? 1 : -1;
    return [...entries].sort((a, b) => {
        if (foldersFirst) {
            const rankDiff = getFolderRank(a) - getFolderRank(b);
            if (rankDiff !== 0) {
                return rankDiff;
            }
        }
        let cmp = 0;
        switch (field) {
            case "sort":
                cmp = (a.sort - b.sort) || COLLATOR.compare(a.name, b.name);
                break;
            case "name":
                cmp = COLLATOR.compare(a.name, b.name);
                break;
            case "mtime":
                cmp = a.mtime - b.mtime;
                break;
            case "ctime":
                cmp = a.ctime - b.ctime;
                break;
            case "size":
                cmp = a.size - b.size;
                break;
            case "subFileCount":
                cmp = a.subFileCount - b.subFileCount;
                break;
        }
        if (cmp !== 0) {
            return cmp * factor;
        }
        return COLLATOR.compare(a.name, b.name);
    });
}

/** 按指定维度将有序条目分组。 */
export function groupEntries(
    entries: readonly ExplorerEntry[],
    groupBy: GroupBy,
    labels: GroupLabels,
    nowMs = Date.now(),
): EntryGroup[] {
    if (groupBy === "none") {
        return [{key: "all", label: "", entries: [...entries]}];
    }

    const buckets = new Map<string, EntryGroup>();
    const addToBucket = (key: string, label: string, item: ExplorerEntry): void => {
        let group = buckets.get(key);
        if (!group) {
            group = {key, label, entries: []};
            buckets.set(key, group);
        }
        group.entries.push(item);
    };

    if (groupBy === "kind") {
        for (const item of entries) {
            if (item.kind === "notebook") {
                addToBucket("notebooks", labels.notebooks, item);
            } else if (item.subFileCount > 0) {
                addToBucket("folders", labels.folders, item);
            } else {
                addToBucket("docs", labels.docs, item);
            }
        }
        const kindOrder = ["notebooks", "folders", "docs"];
        return kindOrder
            .map((key) => buckets.get(key))
            .filter((group): group is EntryGroup => Boolean(group));
    }

    const nowDate = new Date(nowMs);
    const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
    const dayOfWeek = (nowDate.getDay() + 6) % 7; // 周一为 0
    const startOfWeek = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - dayOfWeek).getTime();
    const startOfMonth = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();

    for (const item of entries) {
        const ts = item.mtime;
        if (!ts || ts <= 0) {
            addToBucket("unknown", labels.unknownDate, item);
        } else if (ts >= startOfToday) {
            addToBucket("today", labels.today, item);
        } else if (ts >= startOfWeek) {
            addToBucket("week", labels.thisWeek, item);
        } else if (ts >= startOfMonth) {
            addToBucket("month", labels.thisMonth, item);
        } else {
            addToBucket("earlier", labels.earlier, item);
        }
    }
    const timeOrder = ["today", "week", "month", "earlier", "unknown"];
    return timeOrder
        .map((key) => buckets.get(key))
        .filter((group): group is EntryGroup => Boolean(group));
}

/** 在当前层内存中按标题、路径、别名或标签进行快速筛选。 */
export function filterEntriesLocal(entries: readonly ExplorerEntry[], query: string): ExplorerEntry[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
        return [...entries];
    }
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    return entries.filter((entry) => {
        const haystack = [
            entry.name,
            entry.hPath,
            entry.alias,
            entry.memo,
            entry.tags.join(" "),
        ]
            .join(" ")
            .toLowerCase();
        return tokens.every((token) => haystack.includes(token));
    });
}

/** 生成限定范围的文档级递归 SQL 查询语句（严格限定 `type = 'd'` 并防止注入）。 */
export function buildRecursiveSearchSql(
    query: string,
    scope: ExplorerLocation,
    limit = 200,
): string {
    const tokens = query
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6);
    const conditions: string[] = ["type = 'd'"];

    if (scope.kind === "notebook") {
        conditions.push(`box = '${escapeSqlString(scope.notebookId)}'`);
    } else if (scope.kind === "doc") {
        conditions.push(`box = '${escapeSqlString(scope.notebookId)}'`);
        const dirPrefix = `${stripSyExt(normalizeDocPath(scope.docPath))}/`;
        conditions.push(
            `(path LIKE '${escapeSqlLikePattern(dirPrefix)}%' ESCAPE '\\' OR id = '${escapeSqlString(scope.docId)}')`,
        );
    }

    for (const token of tokens) {
        const escaped = escapeSqlLikePattern(token);
        conditions.push(
            `(content LIKE '%${escaped}%' ESCAPE '\\' OR hpath LIKE '%${escaped}%' ESCAPE '\\' OR alias LIKE '%${escaped}%' ESCAPE '\\' OR memo LIKE '%${escaped}%' ESCAPE '\\' OR tag LIKE '%${escaped}%' ESCAPE '\\')`,
        );
    }

    const safeLimit = Math.min(500, Math.max(1, Math.round(Number.isFinite(limit) ? limit : 200)));
    return `SELECT id, box, path, hpath, content, created, updated, ial, tag, alias, memo FROM blocks WHERE ${conditions.join(" AND ")} ORDER BY updated DESC LIMIT ${safeLimit}`;
}

/** 计算 Shift 区间多选结果（保留列表展示顺序）。 */
export function computeRangeSelection(
    orderedIds: readonly string[],
    anchorId: string | null,
    targetId: string,
): string[] {
    if (orderedIds.length === 0) {
        return [];
    }
    const targetIdx = orderedIds.indexOf(targetId);
    if (targetIdx < 0) {
        return [];
    }
    if (!anchorId) {
        return [targetId];
    }
    const anchorIdx = orderedIds.indexOf(anchorId);
    if (anchorIdx < 0) {
        return [targetId];
    }
    const start = Math.min(anchorIdx, targetIdx);
    const end = Math.max(anchorIdx, targetIdx);
    return orderedIds.slice(start, end + 1);
}

/** 检查将源文档移动到目标笔记本/文档路径是否非法（例如移动到自身或自身子孙下）。 */
export function isInvalidMoveTarget(
    sourceItems: readonly ExplorerEntry[],
    targetNotebookId: string,
    targetDocPath: string,
): boolean {
    if (!targetNotebookId || sourceItems.length === 0) {
        return true;
    }
    const normalizedTargetPath = normalizeDocPath(targetDocPath);
    const targetStem = normalizedTargetPath === "/" ? "/" : stripSyExt(normalizedTargetPath);
    const targetPrefix = targetStem === "/" ? "/" : `${targetStem}/`;
    let allAlreadyInTarget = true;

    for (const item of sourceItems) {
        if (item.kind !== "doc") {
            return true;
        }
        if (item.notebookId !== targetNotebookId) {
            allAlreadyInTarget = false;
            continue;
        }
        const sourcePath = normalizeDocPath(item.path);
        const sourceStem = stripSyExt(sourcePath);
        // 目标就是源文档本身
        if (sourceStem === targetStem) {
            return true;
        }
        // 目标位于源文档的子孙路径内
        if (targetPrefix.startsWith(`${sourceStem}/`)) {
            return true;
        }
        // 检查是否已在目标直接父目录下
        const sourceParent = sourcePath.slice(0, sourcePath.lastIndexOf("/")) || "/";
        const sourceParentStem = sourceParent === "/" ? "/" : stripSyExt(sourceParent);
        if (sourceParentStem !== targetStem) {
            allAlreadyInTarget = false;
        }
    }
    return allAlreadyInTarget;
}

export type DropPlacement = "before" | "inside" | "after";

/** 根据指针在目标元素轴向上的相对位置计算拖放意图（插入前方 / 移入子级 / 插入后方）。 */
export function resolveDropPlacement(options: {
    pointerCoord: number;
    rectStart: number;
    rectSize: number;
    allowInside: boolean;
}): DropPlacement {
    const {pointerCoord, rectStart, rectSize, allowInside} = options;
    if (!Number.isFinite(rectSize) || rectSize <= 0) {
        return allowInside ? "inside" : "after";
    }
    if (!allowInside) {
        return pointerCoord < rectStart + rectSize / 2 ? "before" : "after";
    }
    const edgeZone = rectSize * 0.25;
    if (pointerCoord < rectStart + edgeZone) {
        return "before";
    }
    if (pointerCoord > rectStart + rectSize - edgeZone) {
        return "after";
    }
    return "inside";
}

/** 计算将指定 ID 集合移动到目标 ID 之前或之后的新序列；若非法或顺序未变化则返回 null。 */
export function computeReorderedIds(
    currentIds: readonly string[],
    sourceIds: readonly string[],
    targetId: string,
    position: "before" | "after",
): string[] | null {
    if (currentIds.length < 2 || sourceIds.length === 0 || !targetId) {
        return null;
    }
    const sourceSet = new Set(sourceIds);
    if (sourceSet.has(targetId) || !currentIds.includes(targetId)) {
        return null;
    }
    const moving: string[] = [];
    const remaining: string[] = [];
    for (const id of currentIds) {
        if (sourceSet.has(id)) {
            moving.push(id);
        } else {
            remaining.push(id);
        }
    }
    if (moving.length === 0) {
        return null;
    }
    const targetIdx = remaining.indexOf(targetId);
    if (targetIdx < 0) {
        return null;
    }
    const insertIdx = position === "before" ? targetIdx : targetIdx + 1;
    const next = [
        ...remaining.slice(0, insertIdx),
        ...moving,
        ...remaining.slice(insertIdx),
    ];
    let changed = false;
    for (let i = 0; i < currentIds.length; i++) {
        if (next[i] !== currentIds[i]) {
            changed = true;
            break;
        }
    }
    return changed ? next : null;
}

export type ParsedAddressInput =
    | {kind: "home"}
    | {kind: "workspace"}
    | {kind: "doc-id"; docId: string}
    | {kind: "path"; segments: string[]};

const DOC_BLOCK_ID_RE = /^\d{14}-[a-z0-9]{7}$/i;
const SIYUAN_BLOCK_URI_RE = /^siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})(?:[/?#].*)?$/i;

/** 解析路径栏输入（支持主页、工作空间、文档 ID / siyuan://blocks/<id>、`/` 或 `\` 分隔层级及可选 `.sy` 后缀）。 */
export function parseAddressInput(
    raw: string,
    labels: {home: string; workspace: string; thisWorkspace?: string},
): ParsedAddressInput {
    const normalized = raw.trim().replaceAll("\\", "/");
    if (!normalized || normalized === "/") {
        return {kind: "home"};
    }

    const uriMatch = SIYUAN_BLOCK_URI_RE.exec(normalized);
    if (uriMatch) {
        return {kind: "doc-id", docId: uriMatch[1]};
    }

    const strippedLead = normalized.replace(/^\/+/, "");
    const strippedDocId = stripSyExt(strippedLead);
    if (DOC_BLOCK_ID_RE.test(strippedDocId)) {
        return {kind: "doc-id", docId: strippedDocId};
    }

    const lower = normalized.toLowerCase();
    const homeLower = labels.home.trim().toLowerCase();
    const wsLower = labels.workspace.trim().toLowerCase();
    const thisWsLower = labels.thisWorkspace?.trim().toLowerCase();

    if (lower === "home" || (homeLower && lower === homeLower)) {
        return {kind: "home"};
    }

    const parts = strippedLead
        .split("/")
        .map((part) => stripSyExt(part.trim()))
        .filter(Boolean);
    if (parts.length === 0) {
        return {kind: "home"};
    }

    const firstLower = parts[0].toLowerCase();
    const isWsHead =
        firstLower === "workspace"
        || (wsLower && firstLower === wsLower)
        || (thisWsLower && firstLower === thisWsLower);
    if (isWsHead) {
        if (parts.length === 1) {
            return {kind: "workspace"};
        }
        parts.shift();
    } else if ((firstLower === "home" || (homeLower && firstLower === homeLower)) && parts.length === 1) {
        return {kind: "home"};
    }

    return {kind: "path", segments: parts};
}
