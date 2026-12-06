import {describe, expect, it} from "vitest";
import {
    buildBreadcrumbSegments,
    buildRecursiveSearchSql,
    canGoBack,
    canGoForward,
    computeRangeSelection,
    filterEntriesLocal,
    getParentLocation,
    groupEntries,
    isInvalidMoveTarget,
    isSameLocation,
    pushTabHistory,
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
    });
});
