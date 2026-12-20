import {describe, expect, it} from "vitest";
import {
    buildBreadcrumbSegments,
    buildRecursiveSearchSql,
    canGoBack,
    canGoForward,
    computeRangeSelection,
    computeReorderedIds,
    filterEntriesLocal,
    getLocationIcon,
    getLocationLabel,
    getParentLocation,
    groupEntries,
    isInvalidMoveTarget,
    isSameLocation,
    parseAddressInput,
    pushTabHistory,
    resolveDropPlacement,
    sortEntries,
} from "../src/state/explorerLogic";
import type {ExplorerEntry, ExplorerLocation} from "../src/types";

function makeEntry(overrides: Partial<ExplorerEntry>): ExplorerEntry {
    return {
        id: "20260101000000-aaaaaaa",
        kind: "doc",
        notebookId: "nb-1",
        notebookName: "Notes",
        name: "Doc",
        path: "/20260101000000-aaaaaaa.sy",
        hPath: "/Doc",
        icon: "",
        subFileCount: 0,
        size: 100,
        hSize: "100 B",
        mtime: 1_700_000_000_000,
        ctime: 1_700_000_000_000,
        hMtime: "2026-01-01 10:00",
        hCtime: "2026-01-01 10:00",
        sort: 0,
        alias: "",
        memo: "",
        bookmark: "",
        tags: [],
        ...overrides,
    };
}

const LABELS = {home: "Home", workspace: "Workspace", searchPrefix: "Search"};

describe("explorerLogic navigation & history", () => {
    it("pushes locations, drops forward stack on branch, and skips duplicate consecutive items", () => {
        const home: ExplorerLocation = {kind: "home"};
        const ws: ExplorerLocation = {kind: "workspace"};
        const nb: ExplorerLocation = {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"};

        let state = pushTabHistory([home], 0, ws);
        expect(state.history).toEqual([home, ws]);
        expect(state.historyIndex).toBe(1);
        expect(canGoBack(state.historyIndex)).toBe(true);
        expect(canGoForward(state.history, state.historyIndex)).toBe(false);

        // 重复推入当前位置不新增栈项
        state = pushTabHistory(state.history, state.historyIndex, ws);
        expect(state.history).toHaveLength(2);

        // 回退后推入新分支应截断前进分支
        state = pushTabHistory(state.history, 0, nb);
        expect(state.history).toEqual([home, nb]);
        expect(state.historyIndex).toBe(1);
    });

    it("computes parent locations accurately across doc hierarchy", () => {
        expect(getParentLocation({kind: "home"})).toBeNull();
        expect(getParentLocation({kind: "workspace"})).toEqual({kind: "home"});
        expect(getParentLocation({kind: "notebook", notebookId: "nb-1", notebookName: "Notes"})).toEqual({
            kind: "workspace",
        });

        const topDoc: ExplorerLocation = {
            kind: "doc",
            notebookId: "nb-1",
            notebookName: "Notes",
            docId: "id1",
            docPath: "/id1.sy",
            docName: "Root",
            hPath: "/Root",
        };
        expect(getParentLocation(topDoc)).toEqual({
            kind: "notebook",
            notebookId: "nb-1",
            notebookName: "Notes",
        });

        const childDoc: ExplorerLocation = {
            kind: "doc",
            notebookId: "nb-1",
            notebookName: "Notes",
            docId: "id2",
            docPath: "/id1/id2.sy",
            docName: "Child",
            hPath: "/Root/Child",
        };
        expect(getParentLocation(childDoc)).toEqual(topDoc);
    });

    it("builds breadcrumb segments with intermediate scopes", () => {
        const childDoc: ExplorerLocation = {
            kind: "doc",
            notebookId: "nb-1",
            notebookName: "Knowledge",
            docId: "id2",
            docPath: "/id1/id2.sy",
            docName: "Child",
            hPath: "/Parent/Child",
        };
        const crumbs = buildBreadcrumbSegments(childDoc, LABELS);
        expect(crumbs.map((c) => c.label)).toEqual(["Workspace", "Knowledge", "Parent", "Child"]);
        expect(crumbs[0].childrenScope).toEqual({kind: "workspace"});
        expect(crumbs[1].childrenScope).toEqual({kind: "notebook", notebookId: "nb-1", docPath: "/"});
        expect(crumbs[2].childrenScope).toEqual({kind: "doc", notebookId: "nb-1", docPath: "/id1.sy"});
        expect(crumbs[3].isCurrent).toBe(true);
        expect(isSameLocation(crumbs[2].location, {
            kind: "doc",
            notebookId: "nb-1",
            notebookName: "Knowledge",
            docId: "id1",
            docPath: "/id1.sy",
            docName: "Parent",
            hPath: "/Parent",
        })).toBe(true);
    });
});

describe("explorerLogic sorting, grouping, and filtering", () => {
    it("sorts folder-like docs ahead of leaf docs when foldersFirst is enabled", () => {
        const entries = [
            makeEntry({id: "leaf", name: "Alpha", subFileCount: 0, sort: 1}),
            makeEntry({id: "folder", name: "Zeta", subFileCount: 3, sort: 2}),
            makeEntry({id: "nb", kind: "notebook", name: "Main", sort: 10}),
        ];
        const sorted = sortEntries(entries, "name", "asc", true);
        expect(sorted.map((e) => e.id)).toEqual(["nb", "folder", "leaf"]);

        const flatSorted = sortEntries(entries, "name", "asc", false);
        expect(flatSorted.map((e) => e.id)).toEqual(["leaf", "nb", "folder"]);
    });

    it("groups entries by kind and by modified date buckets", () => {
        const now = new Date(2026, 11, 6, 15, 0, 0).getTime(); // 2026-12-06 Sunday
        const todayTs = new Date(2026, 11, 6, 9, 0, 0).getTime();
        const earlierTs = new Date(2026, 8, 1, 9, 0, 0).getTime();

        const entries = [
            makeEntry({id: "f1", name: "Folder", subFileCount: 2, mtime: todayTs}),
            makeEntry({id: "d1", name: "Old", subFileCount: 0, mtime: earlierTs}),
        ];
        const groupLabels = {
            notebooks: "Notebooks",
            folders: "Folders",
            docs: "Docs",
            today: "Today",
            thisWeek: "This week",
            thisMonth: "This month",
            earlier: "Earlier",
            unknownDate: "Unknown",
        };
        const byKind = groupEntries(entries, "kind", groupLabels, now);
        expect(byKind.map((g) => g.key)).toEqual(["folders", "docs"]);

        const byDate = groupEntries(entries, "mtime", groupLabels, now);
        expect(byDate.map((g) => g.key)).toEqual(["today", "earlier"]);
    });

    it("filters locally across title, alias, tags, and memo", () => {
        const entries = [
            makeEntry({id: "1", name: "Architecture", alias: "arch", tags: ["system"]}),
            makeEntry({id: "2", name: "Grocery List", memo: "milk eggs"}),
        ];
        expect(filterEntriesLocal(entries, "system arch").map((e) => e.id)).toEqual(["1"]);
        expect(filterEntriesLocal(entries, "milk").map((e) => e.id)).toEqual(["2"]);
    });

    it("builds scoped recursive SQL search safely escaping quotes", () => {
        const docScope: ExplorerLocation = {
            kind: "doc",
            notebookId: "nb'1",
            notebookName: "Test",
            docId: "doc1",
            docPath: "/doc1.sy",
            docName: "Doc1",
            hPath: "/Doc1",
        };
        const sql = buildRecursiveSearchSql("foo'bar baz", docScope, 150);
        expect(sql).toContain("type = 'd'");
        expect(sql).toContain("box = 'nb''1'");
        expect(sql).toContain("path LIKE '/doc1/%'");
        expect(sql).toContain("content LIKE '%foo''bar%'");
        expect(sql).toContain("LIMIT 150");
    });
});

describe("explorerLogic selection & move validation", () => {
    it("computes shift range selection cleanly", () => {
        const ids = ["a", "b", "c", "d", "e"];
        expect(computeRangeSelection(ids, "d", "b")).toEqual(["b", "c", "d"]);
        expect(computeRangeSelection(ids, null, "c")).toEqual(["c"]);
    });

    it("blocks invalid move targets (self, descendant, current parent, notebook source)", () => {
        const parent = makeEntry({id: "p1", notebookId: "nb1", path: "/p1.sy"});
        const nb = makeEntry({id: "nb1", kind: "notebook", notebookId: "nb1", path: "/"});

        // 移动到自身
        expect(isInvalidMoveTarget([parent], "nb1", "/p1.sy")).toBe(true);
        // 移动到子孙下
        expect(isInvalidMoveTarget([parent], "nb1", "/p1/c1.sy")).toBe(true);
        // 移动到当前直接父目录（无意义移动）
        expect(isInvalidMoveTarget([parent], "nb1", "/")).toBe(true);
        // 笔记本条目不可移动
        expect(isInvalidMoveTarget([nb], "nb2", "/")).toBe(true);
        // 跨笔记本合法移动
        expect(isInvalidMoveTarget([parent], "nb2", "/")).toBe(false);
        // 同笔记本移动到其他兄弟文档下合法
        expect(isInvalidMoveTarget([parent], "nb1", "/other.sy")).toBe(false);
        expect(isInvalidMoveTarget([], "nb1", "/")).toBe(true);
        expect(isInvalidMoveTarget([parent], "", "/")).toBe(true);
        expect(isInvalidMoveTarget([parent], "nb1", "/p1/c1/gc1.sy")).toBe(true);
    });

    it("resolves location labels, icons, parent navigation, and search breadcrumbs", () => {
        const labels = {home: "Home", workspace: "Workspace", searchPrefix: "Search"};
        const home: ExplorerLocation = {kind: "home"};
        const workspace: ExplorerLocation = {kind: "workspace"};
        const nb: ExplorerLocation = {kind: "notebook", notebookId: "nb1", notebookName: "Notes"};
        const rootDoc: ExplorerLocation = {
            kind: "doc",
            notebookId: "nb1",
            notebookName: "Notes",
            docId: "d1",
            docPath: "/d1.sy",
            docName: "Root.sy",
            hPath: "/Root",
        };
        const childDoc: ExplorerLocation = {
            kind: "doc",
            notebookId: "nb1",
            notebookName: "Notes",
            docId: "d2",
            docPath: "/d1/d2.sy",
            docName: "Child",
            hPath: "/Root/Child",
        };
        const search: ExplorerLocation = {kind: "search", query: "spec", recursive: true, scope: childDoc};

        expect(getLocationLabel(home, labels)).toBe("Home");
        expect(getLocationLabel(rootDoc, labels)).toBe("Root");
        expect(getLocationLabel(search, labels)).toBe("Search: spec");
        expect(getLocationIcon(home)).toBe("iconStar");
        expect(getLocationIcon(workspace)).toBe("iconWorkspace");
        expect(getLocationIcon(nb)).toBe("iconNotebook");
        expect(getLocationIcon(childDoc)).toBe("iconFolder");
        expect(getLocationIcon(search)).toBe("iconSearch");

        expect(getParentLocation(home)).toBeNull();
        expect(getParentLocation(workspace)).toEqual(home);
        expect(getParentLocation(nb)).toEqual(workspace);
        expect(getParentLocation(rootDoc)).toEqual(nb);
        expect(getParentLocation(childDoc)).toEqual({
            kind: "doc",
            notebookId: "nb1",
            notebookName: "Notes",
            docId: "d1",
            docPath: "/d1.sy",
            docName: "Root",
            hPath: "/Root",
        });
        expect(getParentLocation(search)).toEqual(childDoc);

        expect(buildBreadcrumbSegments(home, labels)).toHaveLength(1);
        expect(buildBreadcrumbSegments(workspace, labels)).toHaveLength(1);
        const searchSegments = buildBreadcrumbSegments(search, labels);
        expect(searchSegments.map((s) => s.label)).toEqual(["Workspace", "Notes", "Root", "Child", "Search: spec"]);
        expect(searchSegments.filter((s) => s.isCurrent).map((s) => s.label)).toEqual(["Search: spec"]);
    });

    it("sorts, groups by kind and mtime buckets, filters locally, and computes range selections", () => {
        const nb = makeEntry({id: "nb1", kind: "notebook", name: "Box", sort: 1, mtime: 0});
        const folder = makeEntry({id: "f1", name: "Alpha", subFileCount: 2, size: 50, sort: 2, ctime: 20, mtime: Date.UTC(2026, 2, 11, 10)});
        const leafWeek = makeEntry({id: "d1", name: "Beta", subFileCount: 0, size: 200, sort: 2, ctime: 10, mtime: Date.UTC(2026, 2, 9, 10)});
        const leafMonth = makeEntry({id: "d2", name: "Gamma", subFileCount: 0, size: 10, sort: 3, ctime: 30, mtime: Date.UTC(2026, 2, 2, 10), alias: "G-Alias", tags: ["release"]});
        const leafOld = makeEntry({id: "d3", name: "Delta", subFileCount: 0, size: 5, sort: 4, ctime: 5, mtime: Date.UTC(2025, 11, 1, 10)});

        expect(sortEntries([leafWeek, folder, nb], "size", "asc", false).map((e) => e.id)).toEqual(["f1", "nb1", "d1"]);
        expect(sortEntries([leafWeek, folder], "sort", "asc", false).map((e) => e.id)).toEqual(["f1", "d1"]);
        expect(sortEntries([leafWeek, leafMonth], "subFileCount", "desc", false).map((e) => e.id)).toEqual(["d1", "d2"]);

        const groupLabels = {
            notebooks: "Notebooks",
            folders: "Folders",
            docs: "Docs",
            today: "Today",
            thisWeek: "This Week",
            thisMonth: "This Month",
            earlier: "Earlier",
            unknownDate: "Unknown",
        };
        expect(groupEntries([folder], "none", groupLabels)).toEqual([{key: "all", label: "", entries: [folder]}]);
        expect(groupEntries([nb, folder, leafWeek], "kind", groupLabels).map((g) => g.key)).toEqual([
            "notebooks",
            "folders",
            "docs",
        ]);

        // 2026-03-11 is Wednesday (UTC vs local safely offset in constructor)
        const now = new Date(2026, 2, 11, 18, 0, 0).getTime();
        const todayEntry = makeEntry({id: "t1", mtime: new Date(2026, 2, 11, 9, 0, 0).getTime()});
        const weekEntry = makeEntry({id: "w1", mtime: new Date(2026, 2, 9, 9, 0, 0).getTime()});
        const monthEntry = makeEntry({id: "m1", mtime: new Date(2026, 2, 2, 9, 0, 0).getTime()});
        const mtimeGroups = groupEntries([nb, todayEntry, weekEntry, monthEntry, leafOld], "mtime", groupLabels, now);
        expect(mtimeGroups.map((g) => g.key)).toEqual(["today", "week", "month", "earlier", "unknown"]);

        expect(filterEntriesLocal([leafMonth, leafOld], "   ")).toHaveLength(2);
        expect(filterEntriesLocal([leafMonth, leafOld], "g-alias release").map((e) => e.id)).toEqual(["d2"]);

        const sql = buildRecursiveSearchSql("a b c d e f g", {kind: "workspace"}, 999);
        expect(sql).toContain("LIMIT 500");
        expect(sql).toContain("'%f%'");
        expect(sql).not.toContain("'%g%'");

        const docSql = buildRecursiveSearchSql("hi", {
            kind: "doc",
            notebookId: "nb1",
            notebookName: "N",
            docId: "d1",
            docPath: "/d1.sy",
            docName: "D",
            hPath: "/D",
        }, 0);
        expect(docSql).toContain("path LIKE '/d1/%' ESCAPE '\\' OR id = 'd1'");
        expect(docSql).toContain("LIMIT 1");

        // SQL LIKE 通配符 %、_、\ 必须转义并附带 ESCAPE
        const wildSql = buildRecursiveSearchSql("100% my_note a\\b", {kind: "workspace"}, 50);
        expect(wildSql).toContain("content LIKE '%100\\%%' ESCAPE '\\'");
        expect(wildSql).toContain("content LIKE '%my\\_note%' ESCAPE '\\'");
        expect(wildSql).toContain("content LIKE '%a\\\\b%' ESCAPE '\\'");

        // 地址栏支持 /<docId>.sy 与非英文 locale 下 /home
        expect(parseAddressInput("/20240101120000-abcdefg.sy", {home: "主页", workspace: "工作空间"})).toEqual({
            kind: "doc-id",
            docId: "20240101120000-abcdefg",
        });
        expect(parseAddressInput("/home", {home: "主页", workspace: "工作空间"})).toEqual({kind: "home"});

        // 面包屑在 hPath 仅含叶标题时按尾部对齐，避免误标根祖先段
        const partialCrumbs = buildBreadcrumbSegments(
            {
                kind: "doc",
                notebookId: "nb1",
                notebookName: "Box",
                docId: "leaf",
                docPath: "/p1/p2/leaf.sy",
                docName: "Leaf",
                hPath: "/Leaf",
            },
            {home: "Home", workspace: "Workspace", searchPrefix: "Search"},
        );
        expect(partialCrumbs.map((c) => c.label)).toEqual(["Workspace", "Box", "p1", "p2", "Leaf"]);

        expect(computeRangeSelection([], "a", "b")).toEqual([]);
        expect(computeRangeSelection(["a", "b", "c"], null, "b")).toEqual(["b"]);
        expect(computeRangeSelection(["a", "b", "c"], "missing", "b")).toEqual(["b"]);
        expect(computeRangeSelection(["a", "b", "c"], "a", "missing")).toEqual([]);
        expect(computeRangeSelection(["a", "b", "c"], "c", "a")).toEqual(["a", "b", "c"]);
    });

    it("parses home, workspace, siyuan block URIs/IDs, and mixed separators in address input", () => {
        const labels = {home: "主页", workspace: "工作空间", thisWorkspace: "此工作空间"};
        expect(parseAddressInput("", labels)).toEqual({kind: "home"});
        expect(parseAddressInput(" / ", labels)).toEqual({kind: "home"});
        expect(parseAddressInput("主页", labels)).toEqual({kind: "home"});
        expect(parseAddressInput("home", labels)).toEqual({kind: "home"});

        expect(parseAddressInput("/工作空间", labels)).toEqual({kind: "workspace"});
        expect(parseAddressInput("Workspace", labels)).toEqual({kind: "workspace"});
        expect(parseAddressInput("此工作空间", labels)).toEqual({kind: "workspace"});

        expect(parseAddressInput("siyuan://blocks/20260301120000-abc1234", labels)).toEqual({
            kind: "doc-id",
            docId: "20260301120000-abc1234",
        });
        expect(parseAddressInput("/20260301120000-abc1234", labels)).toEqual({
            kind: "doc-id",
            docId: "20260301120000-abc1234",
        });

        expect(parseAddressInput("/工作空间/Notes/Folder/Doc.sy", labels)).toEqual({
            kind: "path",
            segments: ["Notes", "Folder", "Doc"],
        });
        expect(parseAddressInput("Notes\\Folder\\Doc", labels)).toEqual({
            kind: "path",
            segments: ["Notes", "Folder", "Doc"],
        });
    });

    it("includes memo in recursive search SQL, guards NaN limit, and allows mixed multi-select moves", () => {
        const sql = buildRecursiveSearchSql("urgent", {kind: "workspace"}, Number.NaN);
        expect(sql).toContain("OR memo LIKE '%urgent%' ESCAPE '\\'");
        expect(sql).toContain("LIMIT 200");

        const alreadyInTarget = makeEntry({id: "d1", notebookId: "nb1", path: "/folder/d1.sy"});
        const fromElsewhere = makeEntry({id: "d2", notebookId: "nb1", path: "/other/d2.sy"});
        expect(isInvalidMoveTarget([alreadyInTarget], "nb1", "/folder.sy")).toBe(true);
        expect(isInvalidMoveTarget([alreadyInTarget, fromElsewhere], "nb1", "/folder.sy")).toBe(false);
    });

    it("resolves drop placement zones and computes reordered ID sequences", () => {
        expect(resolveDropPlacement({pointerCoord: 102, rectStart: 100, rectSize: 40, allowInside: true})).toBe("before");
        expect(resolveDropPlacement({pointerCoord: 120, rectStart: 100, rectSize: 40, allowInside: true})).toBe("inside");
        expect(resolveDropPlacement({pointerCoord: 138, rectStart: 100, rectSize: 40, allowInside: true})).toBe("after");

        expect(resolveDropPlacement({pointerCoord: 115, rectStart: 100, rectSize: 40, allowInside: false})).toBe("before");
        expect(resolveDropPlacement({pointerCoord: 125, rectStart: 100, rectSize: 40, allowInside: false})).toBe("after");

        expect(computeReorderedIds(["a", "b", "c", "d"], ["c"], "a", "before")).toEqual(["c", "a", "b", "d"]);
        expect(computeReorderedIds(["a", "b", "c", "d"], ["a", "c"], "d", "after")).toEqual(["b", "d", "a", "c"]);
        expect(computeReorderedIds(["a", "b", "c"], ["a"], "b", "before")).toBeNull();
        expect(computeReorderedIds(["a", "b", "c"], ["b"], "b", "after")).toBeNull();
    });
});
