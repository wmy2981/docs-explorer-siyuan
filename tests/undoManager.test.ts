// @vitest-environment node
import {describe, expect, it} from "vitest";
import {
    UndoManager,
    extractParentTargetId,
    sortHistoryPathsForRollback,
    type ExplorerUndoAction,
} from "../src/state/undoManager";

function makeRenameAction(idx: number): ExplorerUndoAction {
    return {
        kind: "rename-doc",
        docId: `doc-${idx}`,
        notebookId: "nb-1",
        docPath: `/doc-${idx}.sy`,
        oldTitle: `Old ${idx}`,
        newTitle: `New ${idx}`,
        label: `Rename ${idx}`,
    };
}

describe("undoManager", () => {
    it("pushes, peeks, and pops actions in LIFO order", () => {
        const manager = new UndoManager(3);
        expect(manager.canUndo()).toBe(false);
        expect(manager.pop()).toBeNull();

        manager.push(makeRenameAction(1));
        manager.push(makeRenameAction(2));
        expect(manager.canUndo()).toBe(true);
        expect(manager.size()).toBe(2);
        expect(manager.peek()?.label).toBe("Rename 2");

        expect(manager.pop()?.label).toBe("Rename 2");
        expect(manager.pop()?.label).toBe("Rename 1");
        expect(manager.canUndo()).toBe(false);
    });

    it("evicts oldest actions when exceeding maxSize", () => {
        const manager = new UndoManager(2);
        manager.push(makeRenameAction(1));
        manager.push(makeRenameAction(2));
        manager.push(makeRenameAction(3));

        expect(manager.size()).toBe(2);
        expect(manager.pop()?.label).toBe("Rename 3");
        expect(manager.pop()?.label).toBe("Rename 2");
        expect(manager.pop()).toBeNull();
    });

    it("extracts parent target ID for root docs and nested child docs", () => {
        expect(extractParentTargetId("nb-1", "/20260101-root.sy")).toBe("nb-1");
        expect(extractParentTargetId("nb-1", "20260101-root.sy")).toBe("nb-1");
        expect(extractParentTargetId("nb-1", "/")).toBe("nb-1");
        expect(extractParentTargetId("nb-1", "/parent-id/child-id.sy")).toBe("parent-id");
        expect(extractParentTargetId("nb-1", "/grand/parent-id/child-id.sy")).toBe("parent-id");
    });

    it("sorts history paths shallowest-first so parent docs roll back before children", () => {
        const ordered = sortHistoryPathsForRollback([
            "2026/nb-1/p1/p2/c2.sy",
            "2026/nb-1/p1.sy",
            "2026/nb-1/p1/p2.sy",
            "2026/nb-1/p1.sy",
        ]);
        expect(ordered).toEqual([
            "2026/nb-1/p1.sy",
            "2026/nb-1/p1/p2.sy",
            "2026/nb-1/p1/p2/c2.sy",
        ]);
    });

    it("stores and pops duplicate-docs, change-doc-icon, and change-notebook-icon actions", () => {
        const manager = new UndoManager(10);
        manager.push({
            kind: "duplicate-docs",
            createdIds: ["copy-1", "copy-2"],
            label: "Duplicate 2 document(s)",
        });
        manager.push({
            kind: "change-doc-icon",
            docId: "doc-1",
            previousIcon: "1f4dd",
            label: "Change icon",
        });
        manager.push({
            kind: "change-notebook-icon",
            notebookId: "nb-1",
            previousIcon: "1f4d6",
            label: "Change nb icon",
        });

        expect(manager.size()).toBe(3);
        expect(manager.pop()).toMatchObject({kind: "change-notebook-icon", notebookId: "nb-1", previousIcon: "1f4d6"});
        expect(manager.pop()).toMatchObject({kind: "change-doc-icon", docId: "doc-1", previousIcon: "1f4dd"});
        expect(manager.pop()).toMatchObject({kind: "duplicate-docs", createdIds: ["copy-1", "copy-2"]});
        expect(manager.pop()).toBeNull();
        expect(manager.canUndo()).toBe(false);
    });

    it("supports peek, clear, zero capacity clamping, and edge cases in rollback path helpers", () => {
        const tiny = new UndoManager(0);
        tiny.push(makeRenameAction(1));
        tiny.push(makeRenameAction(2));
        expect(tiny.size()).toBe(1);
        expect(tiny.peek()).toMatchObject({docId: "doc-2"});
        tiny.clear();
        expect(tiny.canUndo()).toBe(false);
        expect(tiny.peek()).toBeNull();

        expect(extractParentTargetId("nb-1", "/")).toBe("nb-1");
        expect(extractParentTargetId("nb-1", "root.sy")).toBe("nb-1");
        expect(extractParentTargetId("nb-1", "/parent/child/leaf.sy")).toBe("child");
        expect(extractParentTargetId("nb-1", "/parent/child.SY")).toBe("parent");

        expect(sortHistoryPathsForRollback([
            "/nb/a/b/c.sy",
            "/nb/a",
            "/nb/a/b.sy",
            "/nb/a.sy",
        ])).toEqual([
            "/nb/a",
            "/nb/a.sy",
            "/nb/a/b.sy",
            "/nb/a/b/c.sy",
        ]);

        // Windows backslash paths sort shallowest-first too
        expect(sortHistoryPathsForRollback([
            "2026\\nb-1\\p1\\p2\\c2.sy",
            "2026\\nb-1\\p1.sy",
            "2026\\nb-1\\p1\\p2.sy",
        ])).toEqual([
            "2026\\nb-1\\p1.sy",
            "2026\\nb-1\\p1\\p2.sy",
            "2026\\nb-1\\p1\\p2\\c2.sy",
        ]);
    });
});
