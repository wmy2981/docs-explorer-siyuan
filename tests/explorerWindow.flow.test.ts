// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {
    expandDocTree,
    fetchSyncPost,
    getFrontend,
    openEmoji,
    openInputDialog,
    openTab,
    openWindow,
    Plugin,
    showMessage,
} from "siyuan";
import en from "../src/i18n/en.json";
import {DEFAULT_SETTINGS, SettingsStore, type SettingsHost} from "../src/state/settings";
import {ExplorerWindow} from "../src/ui/explorerWindow";
import type {ExplorerLocation, ExplorerSessionState} from "../src/types";
import {mockDialogs, mockMenus, resetAllSiyuanMocks} from "./mocks/siyuan";

interface FakeDocNode {
    id: string;
    box: string;
    path: string;
    parentPath: string;
    name: string;
    hPath: string;
    icon: string;
    size: number;
    subFileCount: number;
    updated: string;
    created: string;
}

interface FakeNotebook {
    id: string;
    name: string;
    icon: string;
    closed: boolean;
    sort: number;
    sortMode: number;
    conf: Record<string, unknown>;
}

async function flushAsync(ms = 25): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function createFakeBackend() {
    const notebooks: FakeNotebook[] = [
        {
            id: "nb-1",
            name: "Notes",
            icon: "1f4d6",
            closed: false,
            sort: 1,
            sortMode: 0,
            conf: {
                name: "Notes",
                closed: false,
                docCreateSavePath: "/Inbox/{{title}}",
                docCreateTemplatePath: "",
                refCreateSavePath: "/Refs/",
                dailyNoteSavePath: "/Daily/{{now}}",
                dailyNoteTemplatePath: "",
                sortMode: 0,
            },
        },
        {
            id: "nb-2",
            name: "Archive",
            icon: "1f512",
            closed: true,
            sort: 2,
            sortMode: 0,
            conf: {name: "Archive", closed: true},
        },
    ];

    const docs: FakeDocNode[] = [
        {
            id: "d-folder",
            box: "nb-1",
            path: "/d-folder.sy",
            parentPath: "/",
            name: "Folder",
            hPath: "/Folder",
            icon: "",
            size: 2048,
            subFileCount: 1,
            updated: "20260310120000",
            created: "20260301100000",
        },
        {
            id: "d-leaf",
            box: "nb-1",
            path: "/d-leaf.sy",
            parentPath: "/",
            name: "LeafNote",
            hPath: "/LeafNote",
            icon: "1f4c4",
            size: 512,
            subFileCount: 0,
            updated: "20260311153000",
            created: "20260302090000",
        },
        {
            id: "d-child",
            box: "nb-1",
            path: "/d-folder/d-child.sy",
            parentPath: "/d-folder.sy",
            name: "ChildNote",
            hPath: "/Folder/ChildNote",
            icon: "1f4dd",
            size: 1024,
            subFileCount: 0,
            updated: "20260311160000",
            created: "20260303090000",
        },
    ];

    const deletedSnapshots: Array<{created: string; doc: FakeDocNode}> = [];
    const calls: Array<{endpoint: string; payload: Record<string, unknown>}> = [];
    let templateSavedCount = 0;

    const handler = vi.fn(async (endpoint: string, payload: Record<string, unknown> = {}) => {
        calls.push({endpoint, payload});

        if (endpoint === "/api/notebook/lsNotebooks") {
            return {code: 0, msg: "", data: {notebooks}};
        }
        if (endpoint === "/api/filetree/listDocsByPath") {
            const box = String(payload.notebook || "");
            const path = String(payload.path || "/");
            const files = docs
                .filter((d) => d.box === box && d.parentPath === path)
                .map((d) => ({
                    id: d.id,
                    name: `${d.name}.sy`,
                    path: d.path,
                    icon: d.icon,
                    subFileCount: d.subFileCount,
                    size: d.size,
                    mtime: 1_773_200_000,
                    ctime: 1_772_400_000,
                    hMtime: "2026-03-11 15:30",
                    hCtime: "2026-03-02 09:00",
                    hSize: `${d.size} B`,
                    sort: 0,
                }));
            return {code: 0, msg: "", data: {box, path, files}};
        }
        if (endpoint === "/api/bookmark/getBookmark") {
            return {code: 0, msg: "", data: []};
        }
        if (endpoint === "/api/query/sql") {
            const stmt = String(payload.stmt || "");
            if (stmt.includes("20260303090000-child01")) {
                const target = docs.find((d) => d.id === "d-child");
                return {
                    code: 0,
                    msg: "",
                    data: target
                        ? [
                            {
                                id: target.id,
                                box: target.box,
                                path: target.path,
                                hpath: target.hPath,
                                content: target.name,
                                created: target.created,
                                updated: target.updated,
                                ial: `{: id="${target.id}"}`,
                                tag: "",
                                alias: "",
                                memo: "",
                            },
                        ]
                        : [],
                };
            }
            let filtered = docs;
            const likeMatch = stmt.match(/LIKE '%([^']+)%'/);
            if (likeMatch) {
                const token = likeMatch[1].toLowerCase();
                filtered = docs.filter(
                    (d) => d.name.toLowerCase().includes(token) || d.hPath.toLowerCase().includes(token),
                );
            }
            return {
                code: 0,
                msg: "",
                data: filtered.map((d) => ({
                    id: d.id,
                    box: d.box,
                    path: d.path,
                    hpath: d.hPath,
                    content: d.name,
                    created: d.created,
                    updated: d.updated,
                    ial: d.icon ? `{: id="${d.id}" icon="${d.icon}"}` : `{: id="${d.id}"}`,
                    tag: "",
                    alias: "",
                    memo: "",
                })),
            };
        }
        if (endpoint === "/api/block/getDocInfo") {
            const doc = docs.find((d) => d.id === payload.id);
            return {
                code: 0,
                msg: "",
                data: doc
                    ? {name: doc.name, icon: doc.icon, subFileCount: doc.subFileCount, refCount: 1, ial: {}}
                    : null,
            };
        }
        if (endpoint === "/api/export/exportMdContent") {
            const doc = docs.find((d) => d.id === payload.id);
            return {
                code: 0,
                msg: "",
                data: doc ? {content: `# ${doc.name}\nSummary body`, hPath: doc.hPath} : {content: ""},
            };
        }
        if (endpoint === "/api/filetree/renameDoc") {
            const doc = docs.find((d) => d.box === payload.notebook && d.path === payload.path);
            if (doc) {
                doc.name = String(payload.title || doc.name);
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/filetree/renameDocByID") {
            const doc = docs.find((d) => d.id === payload.id);
            if (doc) {
                doc.name = String(payload.title || doc.name);
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/filetree/duplicateDoc") {
            const source = docs.find((d) => d.id === payload.id);
            const copyId = "d-copy-1";
            if (source) {
                docs.push({
                    ...source,
                    id: copyId,
                    path: `/${copyId}.sy`,
                    parentPath: "/",
                    name: `${source.name} (Copy)`,
                    hPath: `/${source.name} (Copy)`,
                    subFileCount: 0,
                });
            }
            return {
                code: 0,
                msg: "",
                data: {id: copyId, notebook: source?.box || "nb-1", path: `/${copyId}.sy`, hPath: `/${copyId}`},
            };
        }
        if (endpoint === "/api/filetree/moveDocsByID") {
            const fromIDs = (payload.fromIDs as string[]) || [];
            const toID = String(payload.toID || "");
            const targetDoc = docs.find((d) => d.id === toID);
            const targetNb = notebooks.find((n) => n.id === toID);
            for (const id of fromIDs) {
                const item = docs.find((d) => d.id === id);
                if (!item) continue;
                if (targetDoc) {
                    const stem = targetDoc.path.replace(/\.sy$/, "");
                    item.box = targetDoc.box;
                    item.parentPath = targetDoc.path;
                    item.path = `${stem}/${item.id}.sy`;
                    item.hPath = `${targetDoc.hPath}/${item.name}`;
                    targetDoc.subFileCount += 1;
                } else if (targetNb) {
                    item.box = targetNb.id;
                    item.parentPath = "/";
                    item.path = `/${item.id}.sy`;
                    item.hPath = `/${item.name}`;
                }
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/filetree/changeSort") {
            const box = String(payload.notebook || "");
            const paths = (payload.paths as string[]) || [];
            const orderMap = new Map(paths.map((p, idx) => [p, idx]));
            const matching = docs.filter((d) => d.box === box && orderMap.has(d.path));
            matching.sort((a, b) => (orderMap.get(a.path) ?? 0) - (orderMap.get(b.path) ?? 0));
            let cursor = 0;
            for (let i = 0; i < docs.length; i++) {
                if (docs[i].box === box && orderMap.has(docs[i].path)) {
                    docs[i] = matching[cursor++];
                }
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/notebook/changeSortNotebook") {
            const ids = (payload.notebooks as string[]) || [];
            const orderMap = new Map(ids.map((id, idx) => [id, idx]));
            notebooks.sort((a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999));
            notebooks.forEach((nb, idx) => {
                nb.sort = idx + 1;
            });
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/filetree/removeDocByID") {
            const id = String(payload.id || "");
            const idx = docs.findIndex((d) => d.id === id);
            if (idx >= 0) {
                docs.splice(idx, 1);
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/filetree/removeDoc") {
            const idx = docs.findIndex((d) => d.box === payload.notebook && d.path === payload.path);
            if (idx >= 0) {
                const [removed] = docs.splice(idx, 1);
                deletedSnapshots.push({
                    created: String(Math.floor(Date.now() / 1000)),
                    doc: {...removed},
                });
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/history/searchHistory") {
            return {
                code: 0,
                msg: "",
                data: {histories: deletedSnapshots.map((s) => s.created)},
            };
        }
        if (endpoint === "/api/history/getHistoryItems") {
            const query = String(payload.query || "");
            const matched = deletedSnapshots
                .filter((s) => !query || s.doc.id === query)
                .map((s) => ({path: `/${s.doc.box}${s.doc.path}`}));
            return {code: 0, msg: "", data: {items: matched}};
        }
        if (endpoint === "/api/history/rollbackDocHistory") {
            const historyPath = String(payload.historyPath || "");
            const idx = deletedSnapshots.findIndex((s) => `/${s.doc.box}${s.doc.path}` === historyPath);
            if (idx >= 0) {
                docs.push(deletedSnapshots[idx].doc);
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/attr/setBlockAttrs") {
            const doc = docs.find((d) => d.id === payload.id);
            const attrs = (payload.attrs as Record<string, string>) || {};
            if (doc && typeof attrs.icon === "string") {
                doc.icon = attrs.icon;
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/notebook/getNotebookConf") {
            const nb = notebooks.find((n) => n.id === payload.notebook);
            return {code: 0, msg: "", data: {box: payload.notebook, conf: nb?.conf ?? {}}};
        }
        if (endpoint === "/api/notebook/setNotebookConf") {
            const nb = notebooks.find((n) => n.id === payload.notebook);
            if (nb && payload.conf && typeof payload.conf === "object") {
                nb.conf = {...nb.conf, ...(payload.conf as Record<string, unknown>)};
            }
            return {code: 0, msg: "", data: null};
        }
        if (endpoint === "/api/template/docSaveAsTemplate") {
            templateSavedCount += 1;
            if (templateSavedCount === 1 && payload.overwrite === false) {
                return {code: 1, msg: "template exists", data: null};
            }
            return {code: 0, msg: "", data: null};
        }
        return {code: 0, msg: "", data: null};
    });

    vi.mocked(fetchSyncPost).mockImplementation(handler);
    return {docs, notebooks, calls};
}

async function mountExplorer(options?: {
    mode?: "tab" | "dialog" | "window";
    initialLocation?: ExplorerLocation;
    initialSession?: ExplorerSessionState;
    settingsPatch?: Record<string, unknown>;
    onRequestClose?: () => void;
}) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const plugin = new (class extends Plugin {})({} as never);
    const disk = new Map<string, unknown>();
    const host: SettingsHost = {
        data: {},
        async loadData(key) {
            return disk.get(key) ?? null;
        },
        async saveData(key, value) {
            disk.set(key, value);
            return {code: 0};
        },
    };
    const store = new SettingsStore(host);
    if (options?.settingsPatch) {
        await store.update(options.settingsPatch);
    }
    const explorer = new ExplorerWindow({
        container,
        plugin,
        store,
        i18n: en,
        mode: options?.mode ?? "tab",
        initialLocation: options?.initialSession
            ? options.initialLocation
            : (options?.initialLocation ?? {
                kind: "notebook",
                notebookId: "nb-1",
                notebookName: "Notes",
            }),
        initialSession: options?.initialSession,
        onRequestClose: options?.onRequestClose,
        onOpenSettings: vi.fn(),
    });
    await flushAsync(40);
    return {container, explorer, store};
}

function getShell(container: HTMLElement): HTMLElement {
    return container.querySelector<HTMLElement>(".de-shell")!;
}

function dispatchKey(target: EventTarget, key: string, mods?: Partial<KeyboardEventInit>): void {
    target.dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...mods,
        }),
    );
}

function dispatchPointer(
    target: EventTarget,
    type: string,
    init: {clientX?: number; clientY?: number; pointerId?: number; pointerType?: string; button?: number} = {},
): MouseEvent {
    const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: init.clientX ?? 0,
        clientY: init.clientY ?? 0,
        button: init.button ?? 0,
    });
    Object.defineProperty(ev, "pointerId", {value: init.pointerId ?? 1});
    Object.defineProperty(ev, "pointerType", {value: init.pointerType ?? "mouse"});
    target.dispatchEvent(ev);
    return ev;
}

function dispatchTouch(
    target: EventTarget,
    type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
    point: {x: number; y: number; id?: number},
): Event {
    const touchItem = {
        identifier: point.id ?? 1,
        clientX: point.x,
        clientY: point.y,
        pageX: point.x,
        pageY: point.y,
        screenX: point.x,
        screenY: point.y,
        target,
    };
    const ev = new Event(type, {bubbles: true, cancelable: true});
    const active = type === "touchend" || type === "touchcancel" ? [] : [touchItem];
    Object.defineProperty(ev, "touches", {value: active});
    Object.defineProperty(ev, "changedTouches", {value: [touchItem]});
    target.dispatchEvent(ev);
    return ev;
}

describe("ExplorerWindow user interaction flows", () => {
    const activeExplorers: ExplorerWindow[] = [];

    beforeEach(() => {
        document.body.innerHTML = "";
        resetAllSiyuanMocks();
    });

    afterEach(() => {
        while (activeExplorers.length > 0) {
            activeExplorers.pop()?.destroy();
        }
    });

    it("adapts secondary open mode between tab (split-right) and dialog (new-window / browser-desktop fallback) while primary stays in workspace tab", async () => {
        createFakeBackend();

        // 1) Tab mode -> primary opens workspace tab without removing current tab; secondary opens split-right
        const tabMount = await mountExplorer({mode: "tab"});
        activeExplorers.push(tabMount.explorer);

        const leafRowTab = tabMount.container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRowTab.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        expect(openTab).toHaveBeenCalledWith(
            expect.objectContaining({
                doc: {id: "d-leaf"},
                removeCurrentTab: false,
            }),
        );

        const secondaryBtnTab = leafRowTab.querySelectorAll<HTMLButtonElement>(".de-row-actions__btn")[0];
        expect(secondaryBtnTab.title).toBe(en.openRightSplit);
        secondaryBtnTab.click();
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({
                doc: {id: "d-leaf"},
                position: "right",
            }),
        );

        // 2) Dialog mode on desktop -> secondary opens new window WITHOUT closing dialog; primary closes when closeDialogOnOpen=true
        vi.mocked(openTab).mockClear();
        const onRequestClose = vi.fn();
        const dialogMount = await mountExplorer({
            mode: "dialog",
            settingsPatch: {closeDialogOnOpen: true},
            onRequestClose,
        });
        activeExplorers.push(dialogMount.explorer);

        const leafRowDialog = dialogMount.container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        const secondaryBtnDialog = leafRowDialog.querySelectorAll<HTMLButtonElement>(".de-row-actions__btn")[0];
        expect(secondaryBtnDialog.title).toBe(en.openInNewWindow);
        secondaryBtnDialog.click();
        expect(openWindow).toHaveBeenCalledTimes(1);
        expect(onRequestClose).not.toHaveBeenCalled();

        onRequestClose.mockClear();
        leafRowDialog.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        expect(openTab).toHaveBeenCalledWith(expect.objectContaining({doc: {id: "d-leaf"}, removeCurrentTab: false}));
        expect(onRequestClose).toHaveBeenCalledTimes(1);

        // 3) Dialog mode on browser-desktop -> cannot open native window, falls back to new-tab
        vi.mocked(getFrontend).mockReturnValue("browser-desktop");
        const browserClose = vi.fn();
        const browserDialogMount = await mountExplorer({
            mode: "dialog",
            settingsPatch: {closeDialogOnOpen: true},
            onRequestClose: browserClose,
        });
        activeExplorers.push(browserDialogMount.explorer);
        const browserRow = browserDialogMount.container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        const browserSecondaryBtn = browserRow.querySelectorAll<HTMLButtonElement>(".de-row-actions__btn")[0];
        expect(browserSecondaryBtn.title).toBe(en.openInNewTab);
        browserSecondaryBtn.click();
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-leaf"}, removeCurrentTab: false}),
        );
        expect(browserClose).toHaveBeenCalledTimes(1);
    });

    it("applies custom primary/secondary doc open modes across double-click, middle-click, command bar, parent bar, details pane, and row actions", async () => {
        createFakeBackend();
        const onRequestClose = vi.fn();
        const {container, explorer} = await mountExplorer({
            mode: "tab",
            settingsPatch: {
                showDetailsPane: true,
                docOpenModes: {
                    tab: {primary: "current-tab", secondary: "preview"},
                    dialog: {primary: "current-tab", secondary: "split-bottom"},
                    window: {primary: "new-window", secondary: "split-right"},
                },
            },
            onRequestClose,
        });
        activeExplorers.push(explorer);

        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;

        // 1) 双击触发第一打开方式（current-tab -> removeCurrentTab: true）
        leafRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-leaf"}, removeCurrentTab: true}),
        );

        // 2) 中键点击同样触发第一打开方式
        vi.mocked(openTab).mockClear();
        leafRow.dispatchEvent(new MouseEvent("auxclick", {bubbles: true, button: 1}));
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-leaf"}, removeCurrentTab: true}),
        );

        // 3) 行内快捷操作按钮触发第二打开方式（preview）
        const rowSecondaryBtn = leafRow.querySelectorAll<HTMLButtonElement>(".de-row-actions__btn")[0];
        expect(rowSecondaryBtn.title).toBe(en.openAsPreview);
        rowSecondaryBtn.click();
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-leaf", mode: "preview"}, removeCurrentTab: false}),
        );

        // 4) 单选后顶部命令栏主打开按钮与详情窗格主/次按钮反映自定义配置
        leafRow.click();
        await flushAsync(40);
        const expectedPrimaryTitle = en.openDocWithMode.replace("${mode}", en.openInCurrentTab);
        const cmdOpenBtn = container.querySelector<HTMLButtonElement>(`.de-cmdbar__btn[title="${expectedPrimaryTitle}"]`);
        expect(cmdOpenBtn).not.toBeNull();
        cmdOpenBtn!.click();
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-leaf"}, removeCurrentTab: true}),
        );

        const detailBtns = container.querySelectorAll<HTMLButtonElement>(".de-details__action-btn");
        expect(detailBtns[0].textContent).toBe(en.openDoc);
        expect(detailBtns[0].title).toBe(expectedPrimaryTitle);
        expect(detailBtns[1].textContent).toBe(en.openAsPreview);
        detailBtns[1].click();
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-leaf", mode: "preview"}, removeCurrentTab: false}),
        );

        // 5) 进入父文档目录，父文档上下文条主/次按钮按配置展示与触发
        const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
        folderRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);
        const parentBtns = container.querySelectorAll<HTMLButtonElement>(".de-parent-bar__btn");
        expect(parentBtns[0].textContent).toBe(en.openCurrentParentDoc);
        expect(parentBtns[0].title).toBe(en.openCurrentParentDocWithMode.replace("${mode}", en.openInCurrentTab));
        expect(parentBtns[1].textContent).toBe(en.openAsPreview);
        parentBtns[0].click();
        expect(openTab).toHaveBeenLastCalledWith(
            expect.objectContaining({doc: {id: "d-folder"}, removeCurrentTab: true}),
        );

        // 6) 动态应用新配置后，界面立即同步刷新
        const updatedSettings = {
            ...DEFAULT_SETTINGS,
            showDetailsPane: true,
            docOpenModes: {
                ...DEFAULT_SETTINGS.docOpenModes,
                tab: {primary: "split-bottom" as const, secondary: "split-right" as const},
            },
        };
        explorer.applySettings(updatedSettings);
        const updatedParentBtns = container.querySelectorAll<HTMLButtonElement>(".de-parent-bar__btn");
        expect(updatedParentBtns[0].title).toBe(
            en.openCurrentParentDocWithMode.replace("${mode}", en.openBottomSplit),
        );
        expect(updatedParentBtns[1].textContent).toBe(en.openRightSplit);
    });

    it("renders each history entry's own icon and follows the SiYuan default icon setting", async () => {
        const win = window as unknown as {siyuan?: unknown};
        const previousSiyuan = win.siyuan;
        win.siyuan = {
            config: {fileTree: {useSVGDefaultIcon: true}},
            storage: {"local-images": {file: "1f4c4", folder: "1f4c1", note: "1f4d4"}},
        };
        try {
            createFakeBackend();
            const {container, explorer} = await mountExplorer({mode: "dialog"});
            activeExplorers.push(explorer);
            const shell = getShell(container);

            // 进入没有自定义图标的文档，再跳到带 Emoji 图标的子文档
            const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
            folderRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
            await flushAsync(40);

            dispatchKey(shell, "l", {ctrlKey: true});
            const addrInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
            addrInput.value = "/Notes/Folder/ChildNote";
            dispatchKey(addrInput, "Enter");
            await flushAsync(40);

            const historyBtn = container.querySelector<HTMLButtonElement>(`.de-navbar__btn[title="${en.history}"]`)!;
            expect(historyBtn.disabled).toBe(false);
            const openHistoryMenu = async () => {
                historyBtn.dispatchEvent(new MouseEvent("click", {bubbles: true}));
                await flushAsync(40);
                return mockMenus[mockMenus.length - 1].items.map((item) => item.iconHTML || "");
            };

            // 开启「默认图标使用 SVG」：无自定义图标的文档回退 SVG，有图标的文档和笔记本用自己的图标
            const svgIcons = await openHistoryMenu();
            expect(svgIcons.some((html) => html.includes("📝"))).toBe(true);
            expect(svgIcons.some((html) => html.includes("#iconFile"))).toBe(true);
            expect(svgIcons.some((html) => html.includes("📖"))).toBe(true);

            // 关闭该设置：回退值必须改用思源配置的 Emoji，而不是写死 SVG
            win.siyuan = {
                config: {fileTree: {useSVGDefaultIcon: false}},
                storage: {"local-images": {file: "1f4c4", folder: "1f4c1", note: "1f4d4"}},
            };
            const emojiIcons = await openHistoryMenu();
            expect(emojiIcons.some((html) => html.includes("📄"))).toBe(true);
            expect(emojiIcons.some((html) => html.includes("#iconFile"))).toBe(false);
        } finally {
            win.siyuan = previousSiyuan;
        }
    });

    it("renders parent bar with real document icon and respects SiYuan default icon setting", async () => {
        const win = window as unknown as {siyuan?: unknown};
        const previousSiyuan = win.siyuan;
        win.siyuan = {
            config: {fileTree: {useSVGDefaultIcon: true}},
            storage: {"local-images": {file: "1f4c4", folder: "1f4c1", note: "1f4d4"}},
        };
        try {
            createFakeBackend();
            const {container, explorer} = await mountExplorer({mode: "dialog"});
            activeExplorers.push(explorer);

            // 1) 无自定义图标的父文档：开启 SVG 默认图标时回退到 #iconFileText
            const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
            folderRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
            await flushAsync(40);
            const folderIconSvg = container.querySelector<HTMLElement>(".de-parent-bar__icon");
            expect(folderIconSvg).not.toBeNull();
            expect(folderIconSvg!.innerHTML).toContain("#iconFileText");

            // 2) 关闭「默认图标使用 SVG」：同位置回退到思源配置的 folder Emoji
            win.siyuan = {
                config: {fileTree: {useSVGDefaultIcon: false}},
                storage: {"local-images": {file: "1f4c4", folder: "1f4c1", note: "1f4d4"}},
            };
            explorer.renderMainPane();
            const folderIconEmoji = container.querySelector<HTMLElement>(".de-parent-bar__icon");
            expect(folderIconEmoji!.textContent).toContain("📁");
            expect(folderIconEmoji!.innerHTML).not.toContain("#iconFileText");

            // 3) 进入带有真实自定义图标的文档：优先展示真实图标
            const shell = getShell(container);
            dispatchKey(shell, "l", {ctrlKey: true});
            const addrInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
            addrInput.value = "/Notes/Folder/ChildNote";
            dispatchKey(addrInput, "Enter");
            await flushAsync(40);
            const childIcon = container.querySelector<HTMLElement>(".de-parent-bar__icon");
            expect(childIcon).not.toBeNull();
            expect(childIcon!.textContent).toContain("📝");
        } finally {
            win.siyuan = previousSiyuan;
        }
    });

    it("expands the collapsed doc tree dock before revealing and closes the dialog afterwards", async () => {
        const win = window as unknown as {siyuan?: unknown};
        const previousSiyuan = win.siyuan;
        const toggleModel = vi.fn();
        const togglePanel = vi.fn();
        const showDock = vi.fn();
        win.siyuan = {layout: {leftDock: {data: {file: {}}, toggleModel, togglePanel, showDock}}};
        const dockBar = document.createElement("div");
        dockBar.innerHTML = '<div class="dock__items"><button class="dock__item" data-type="file"></button></div>';
        document.body.appendChild(dockBar);
        const dockItem = dockBar.querySelector<HTMLElement>(".dock__item")!;
        const onRequestClose = vi.fn();
        try {
            createFakeBackend();
            const {container, explorer} = await mountExplorer({mode: "dialog", onRequestClose});
            activeExplorers.push(explorer);
            const revealBtn = Array.from(
                container.querySelectorAll<HTMLButtonElement>('.de-selectable[data-entry-id="d-leaf"] .de-row-actions__btn'),
            ).find((btn) => btn.title === en.locateInFileTree)!;

            // 文档树停靠页未激活：通过 toggleModel("file", true) 激活并展开，绝不调用 showDock(true) 破坏固定侧栏布局
            revealBtn.dispatchEvent(new MouseEvent("click", {bubbles: true}));
            await flushAsync(20);
            expect(toggleModel).toHaveBeenCalledWith("file", true);
            expect(showDock).not.toHaveBeenCalledWith(true);
            expect(expandDocTree).toHaveBeenCalledWith({id: "d-leaf", isSetCurrent: true});
            expect(onRequestClose).toHaveBeenCalledTimes(1);

            // 文档树已激活时再次定位：不能收起，也不能传 showDock(true) 强制偏移固定侧栏
            dockItem.classList.add("dock__item--active");
            toggleModel.mockClear();
            showDock.mockClear();
            revealBtn.dispatchEvent(new MouseEvent("click", {bubbles: true}));
            await flushAsync(20);
            expect(toggleModel).not.toHaveBeenCalled();
            expect(togglePanel).toHaveBeenCalledWith(true);
            expect(showDock).toHaveBeenCalledWith(false);
            expect(showDock).not.toHaveBeenCalledWith(true);
        } finally {
            dockBar.remove();
            win.siyuan = previousSiyuan;
        }
    });

    it("supports folder navigation, history shortcuts, Ctrl+L address bar jumping, and keyboard selection", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({mode: "dialog"});
        activeExplorers.push(explorer);
        const shell = getShell(container);

        // Double-click parent doc enters folder
        const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
        folderRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-child"]')).not.toBeNull();

        // Alt+ArrowLeft goes back to nb-1, Alt+ArrowRight goes forward to d-folder
        dispatchKey(shell, "ArrowLeft", {altKey: true});
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-leaf"]')).not.toBeNull();

        dispatchKey(shell, "ArrowRight", {altKey: true});
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-child"]')).not.toBeNull();

        // Backspace goes up one level back to nb-1
        dispatchKey(shell, "Backspace");
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-folder"]')).not.toBeNull();

        // Ctrl+L enters address edit mode and jumps to /Notes/Folder
        dispatchKey(shell, "l", {ctrlKey: true});
        const addrInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
        expect(addrInput).not.toBeNull();
        addrInput.value = "/Notes/Folder";
        dispatchKey(addrInput, "Enter");
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-child"]')).not.toBeNull();

        // Invalid path displays msgAddressNotFound toast and preserves editing input for typo correction
        dispatchKey(shell, "l", {ctrlKey: true});
        const badInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
        badInput.value = "/NoSuchNotebook/NoDoc";
        dispatchKey(badInput, "Enter");
        await flushAsync(40);
        expect(showMessage).toHaveBeenCalledWith(
            en.msgAddressNotFound.replace("${path}", "/NoSuchNotebook/NoDoc"),
            4000,
            "error",
        );
        const keptInput = container.querySelector<HTMLInputElement>(".de-address__input");
        expect(keptInput).not.toBeNull();
        expect(keptInput!.value).toBe("/NoSuchNotebook/NoDoc");
        dispatchKey(keptInput!, "Escape");
        await flushAsync(10);

        // Ctrl+A selects all visible rows
        dispatchKey(shell, "a", {ctrlKey: true});
        await flushAsync(20);
        expect(container.querySelector('.de-selectable[data-entry-id="d-child"]')?.classList.contains("is-selected")).toBe(true);
    });

    it("executes full mutation chains with Ctrl+Z undo: F2 rename, copy/paste, cut/paste move, delete/rollback, and icon change", async () => {
        const backend = createFakeBackend();
        const {container, explorer} = await mountExplorer({mode: "tab"});
        activeExplorers.push(explorer);
        const shell = getShell(container);

        // 1) F2 rename + empty rename guard + Ctrl+Z undo
        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRow.dispatchEvent(new MouseEvent("click", {bubbles: true}));
        dispatchKey(shell, "F2");
        await flushAsync(15);

        const renameInput = container.querySelector<HTMLInputElement>(".de-rename-input")!;
        expect(renameInput).not.toBeNull();
        renameInput.value = "   ";
        dispatchKey(renameInput, "Enter");
        expect(showMessage).toHaveBeenCalledWith(en.msgCannotRenameEmpty, 3000, "error");

        // Trigger F2 again for real rename
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!.dispatchEvent(new MouseEvent("click", {bubbles: true}));
        dispatchKey(shell, "F2");
        await flushAsync(15);
        const renameInput2 = container.querySelector<HTMLInputElement>(".de-rename-input")!;
        renameInput2.value = "RenamedLeaf";
        dispatchKey(renameInput2, "Enter");
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.name).toBe("RenamedLeaf");

        // Ctrl+Z reverts rename
        dispatchKey(shell, "z", {ctrlKey: true});
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.name).toBe("LeafNote");

        // 2) Copy + Paste into Folder + Ctrl+Z deletes pasted copy
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!.dispatchEvent(new MouseEvent("click", {bubbles: true}));
        dispatchKey(shell, "c", {ctrlKey: true});
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);

        dispatchKey(shell, "v", {ctrlKey: true});
        await flushAsync(40);
        expect(backend.docs.some((d) => d.id === "d-copy-1")).toBe(true);

        dispatchKey(shell, "z", {ctrlKey: true});
        await flushAsync(40);
        expect(backend.docs.some((d) => d.id === "d-copy-1")).toBe(false);

        // 3) Back to nb-1: Cut + Paste into Folder + Ctrl+Z restores parent
        dispatchKey(shell, "ArrowLeft", {altKey: true});
        await flushAsync(40);
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!.dispatchEvent(new MouseEvent("click", {bubbles: true}));
        dispatchKey(shell, "x", {ctrlKey: true});
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);

        dispatchKey(shell, "v", {ctrlKey: true});
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.parentPath).toBe("/d-folder.sy");

        dispatchKey(shell, "z", {ctrlKey: true});
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.parentPath).toBe("/");

        // 4) Delete confirmation dialog: cancelBtn is not pre-focused, Escape closes, confirm + Ctrl+Z rollback
        dispatchKey(shell, "ArrowLeft", {altKey: true});
        await flushAsync(40);
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!.dispatchEvent(new MouseEvent("click", {bubbles: true}));
        dispatchKey(shell, "Delete");
        await flushAsync(15);

        const openConfirmDialog = document.querySelector<HTMLElement>(".b3-dialog--open")!;
        const cancelBtn = openConfirmDialog.querySelector<HTMLButtonElement>("#deConfirmCancelBtn")!;
        expect(openConfirmDialog.querySelector(".de-dialog-action")).not.toBeNull();
        expect(document.activeElement).not.toBe(cancelBtn);
        dispatchKey(openConfirmDialog, "Escape");
        await flushAsync(15);
        expect(document.querySelector(".b3-dialog--open")).toBeNull();

        // Trigger Delete again and confirm deletion
        dispatchKey(shell, "Delete");
        await flushAsync(15);
        const deleteConfirmBtn = document.querySelector<HTMLButtonElement>(".b3-dialog--open #deConfirmOkBtn")!;
        expect(deleteConfirmBtn).not.toBeNull();
        deleteConfirmBtn.click();
        await flushAsync(50);
        expect(backend.docs.some((d) => d.id === "d-leaf")).toBe(false);

        dispatchKey(shell, "z", {ctrlKey: true});
        await flushAsync(50);
        expect(backend.docs.some((d) => d.id === "d-leaf")).toBe(true);

        // 5) Change icon via context menu + undo
        const leafAgain = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafAgain.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, clientX: 50, clientY: 80}));
        await flushAsync(20);
        const latestMenu = mockMenus[mockMenus.length - 1];
        const changeIconOpt = latestMenu.items.find((i) => i.label === en.changeIcon);
        expect(changeIconOpt).toBeDefined();
        changeIconOpt!.element!.click();
        const emojiOpts = vi.mocked(openEmoji).mock.calls[0][0] as {selectedCB: (emoji: string) => void};
        emojiOpts.selectedCB("1f680");
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.icon).toBe("1f680");

        dispatchKey(shell, "z", {ctrlKey: true});
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.icon).toBe("1f4c4");
    });

    it("guards closed notebooks, configures open notebooks, moves via picker dialog, and overwrites existing template", async () => {
        const backend = createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "tab",
            initialLocation: {kind: "workspace"},
        });
        activeExplorers.push(explorer);

        // 1) Open closed notebook shows closed tip and refuses paste
        const closedNbRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="nb-2"]')!;
        closedNbRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);
        expect(container.querySelector(".de-empty")?.textContent).toContain(en.notebookClosedTip);

        // Navigate back to workspace & open config dialog for nb-1
        dispatchKey(getShell(container), "Backspace");
        await flushAsync(40);
        const openNbRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="nb-1"]')!;
        openNbRow.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, clientX: 30, clientY: 40}));
        await flushAsync(20);
        const nbMenu = mockMenus[mockMenus.length - 1];
        nbMenu.items.find((i) => i.label === en.notebookConfig)!.element!.click();
        await flushAsync(30);

        const docPathInput = document.querySelector<HTMLInputElement>("#deCfgDocPath")!;
        expect(docPathInput.value).toBe("/Inbox/{{title}}");
        docPathInput.value = "/Notes/{{title}}";
        document.querySelector<HTMLButtonElement>("#deCfgSave")!.click();
        await flushAsync(40);
        expect(backend.notebooks[0].conf.docCreateSavePath).toBe("/Notes/{{title}}");
        expect(showMessage).toHaveBeenCalledWith(en.msgSavedConfig, 2000);

        // 2) Move via picker dialog and save-as-template overwrite flow
        openNbRow.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);

        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRow.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, clientX: 60, clientY: 90}));
        await flushAsync(20);
        const entryMenu = mockMenus[mockMenus.length - 1];
        entryMenu.items.find((i) => i.label === en.moveTo)!.element!.click();
        await flushAsync(30);

        const moveList = document.querySelector<HTMLElement>("#deMoveList")!;
        const filterInput = document.querySelector<HTMLInputElement>("#deMoveFilterInput")!;
        filterInput.value = "Folder";
        filterInput.dispatchEvent(new Event("input", {bubbles: true}));
        const targetItem = [...moveList.querySelectorAll<HTMLButtonElement>(".de-move-picker__item")]
            .find((btn) => btn.textContent?.includes("Folder") && !btn.disabled)!;
        expect(targetItem).toBeDefined();
        targetItem.click();
        document.querySelector<HTMLButtonElement>("#deMoveConfirmBtn")!.click();
        await flushAsync(40);
        expect(backend.docs.find((d) => d.id === "d-leaf")?.parentPath).toBe("/d-folder.sy");

        // Trigger save-as-template via export submenu on d-leaf inside Folder
        container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
        await flushAsync(40);
        const leafInside = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafInside.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, clientX: 40, clientY: 40}));
        await flushAsync(20);
        const leafMenu = mockMenus[mockMenus.length - 1];
        const exportItem = leafMenu.items.find((i) => i.label === en.exportMenu)!;
        const tplSub = exportItem.submenu?.find((s) => s.label === en.exportSaveAsTemplate);
        expect(tplSub).toBeDefined();
        tplSub!.click!(document.createElement("button"), new MouseEvent("click"));

        const inputCfg = vi.mocked(openInputDialog).mock.calls[0][0] as unknown as {
            onConfirm: (value: string, dialog: {destroy: () => void}) => void;
        };
        inputCfg.onConfirm("MyTemplate", {destroy: vi.fn()});
        await flushAsync(30);

        // First call returns code:1 conflict -> confirmation dialog appears -> confirm overwrites
        expect(mockDialogs.length).toBeGreaterThan(0);
        document.querySelector<HTMLButtonElement>(".b3-dialog--open #deConfirmOkBtn")!.click();
        await flushAsync(40);
        expect(showMessage).toHaveBeenCalledWith(en.msgExportedTemplate.replace("${name}", "MyTemplate"), 2500);
    });

    it("respects IME composition in search, toggles recursive SQL search, preserves focus on clear, and snapshots multi-tab state", async () => {
        const backend = createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
            settingsPatch: {showTabBar: true, defaultSearchRecursive: false},
        });
        activeExplorers.push(explorer);

        const searchInput = container.querySelector<HTMLInputElement>(".de-search__input")!;
        const modeBtn = container.querySelector<HTMLButtonElement>(".de-search__mode")!;
        const clearBtn = container.querySelector<HTMLButtonElement>(".de-search__clear")!;

        // IME composing ignores intermediate input until compositionend
        searchInput.dispatchEvent(new Event("compositionstart"));
        searchInput.value = "Fold";
        searchInput.dispatchEvent(new Event("input"));
        expect(container.querySelector('.de-selectable[data-entry-id="d-leaf"]')).not.toBeNull();

        searchInput.dispatchEvent(new Event("compositionend"));
        await flushAsync(20);
        expect(container.querySelector('.de-selectable[data-entry-id="d-leaf"]')).toBeNull();
        expect(container.querySelector('.de-selectable[data-entry-id="d-folder"]')).not.toBeNull();

        // Switch to recursive mode triggers SQL search and finds nested child doc
        searchInput.value = "ChildNote";
        searchInput.dispatchEvent(new Event("input"));
        modeBtn.click();
        await flushAsync(40);
        expect(backend.calls.some((c) => c.endpoint === "/api/query/sql")).toBe(true);
        expect(container.querySelector('.de-selectable[data-entry-id="d-child"]')).not.toBeNull();

        // Clear search button clears input and keeps focus
        clearBtn.click();
        await flushAsync(40);
        expect(searchInput.value).toBe("");
        expect(document.activeElement).toBe(searchInput);

        // Add tab and switch layout view via status bar; snapshot exports both tabs
        container.querySelector<HTMLButtonElement>(".de-tabbar__add")!.click();
        await flushAsync(30);
        const viewBtns = container.querySelectorAll<HTMLButtonElement>(".de-statusbar__view-btn");
        expect(viewBtns).toHaveLength(2);
        viewBtns[1].click();
        await flushAsync(20);

        const snapshot = explorer.exportSessionState();
        expect(snapshot.tabs).toHaveLength(2);
        expect(snapshot.activeTabIndex).toBe(1);
        expect(snapshot.tabs[1].viewMode).toBe("large-icons");
    });

    it("supports resizing details columns via drag and double-click and navigates via address autocomplete and siyuan block URIs", async () => {
        createFakeBackend();
        const {container, explorer, store} = await mountExplorer({mode: "tab"});
        activeExplorers.push(explorer);

        // 1) Details view column width drag + persistence + dblclick reset
        expect(container.querySelector(".de-content")?.classList.contains("de-content--details")).toBe(true);
        const table = container.querySelector<HTMLElement>(".de-details-table")!;
        const mtimeResizer = container.querySelector<HTMLElement>('.de-details-table__resizer[data-col-key="mtime"]')!;
        expect(mtimeResizer).not.toBeNull();
        dispatchPointer(mtimeResizer, "pointerdown", {clientX: 200, pointerId: 11, pointerType: "mouse"});
        dispatchPointer(document, "pointermove", {clientX: 250, pointerId: 11, pointerType: "mouse"});
        dispatchPointer(document, "pointerup", {clientX: 250, pointerId: 11, pointerType: "mouse"});
        await flushAsync(30);

        expect(table.style.getPropertyValue("--de-details-grid-cols")).toContain("198px");
        expect(store.get().detailColumnWidths.mtime).toBe(198);

        // Re-render in same view keeps persisted column width; dblclick resets default width when scrollWidth is 0
        mtimeResizer.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, cancelable: true}));
        await flushAsync(30);
        expect(store.get().detailColumnWidths.mtime).toBeUndefined();
        expect(table.style.getPropertyValue("--de-details-grid-cols")).toContain("148px");

        // 2) Address bar click on current breadcrumb opens editable input with autocomplete & Go button
        const currentCrumb = container.querySelector<HTMLButtonElement>(".de-breadcrumb__btn--current")!;
        currentCrumb.click();
        const addrInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
        expect(addrInput).not.toBeNull();
        expect(addrInput.value).toBe("/Notes");

        // IME composing Enter must not trigger premature navigation
        addrInput.value = "/Notes/";
        addrInput.dispatchEvent(new Event("compositionstart"));
        dispatchKey(addrInput, "Enter");
        expect(container.querySelector(".de-address__input")).toBe(addrInput);

        addrInput.dispatchEvent(new Event("compositionend"));
        await flushAsync(30);
        const suggestItems = container.querySelectorAll<HTMLButtonElement>(".de-address-suggest__item");
        expect(suggestItems.length).toBeGreaterThanOrEqual(2);

        // Tab fills first suggestion (/Notes/Folder/), Go button navigates inside Folder
        dispatchKey(addrInput, "Tab");
        await flushAsync(20);
        expect(addrInput.value).toBe("/Notes/Folder/");
        container.querySelector<HTMLButtonElement>(".de-address__submit")!.click();
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-child"]')).not.toBeNull();

        // siyuan://blocks/<id> direct navigation back out to doc
        dispatchKey(getShell(container), "l", {ctrlKey: true});
        const uriInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
        uriInput.value = "siyuan://blocks/20260303090000-child01";
        dispatchKey(uriInput, "Enter");
        await flushAsync(40);
        expect(container.querySelector(".de-breadcrumb__btn--current")?.textContent).toBe("ChildNote");
    });

    it("eliminates touch drag vs contextmenu conflict and keeps touch context menu open on finger release", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({mode: "tab"});
        activeExplorers.push(explorer);
        const shell = getShell(container);

        vi.useFakeTimers();
        try {
            // 1) Long-press then move -> enters touch drag; native contextmenu is suppressed cleanly
            const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
            dispatchTouch(leafRow, "touchstart", {x: 60, y: 80, id: 1});
            vi.advanceTimersByTime(360);
            expect(leafRow.classList.contains("is-touch-armed")).toBe(true);

            dispatchTouch(shell, "touchmove", {x: 110, y: 120, id: 1});
            expect(document.querySelector(".de-touch-ghost")).not.toBeNull();
            expect(mockMenus).toHaveLength(0);

            const nativeCtxEv = new MouseEvent("contextmenu", {bubbles: true, cancelable: true});
            leafRow.dispatchEvent(nativeCtxEv);
            expect(nativeCtxEv.defaultPrevented).toBe(true);
            expect(mockMenus).toHaveLength(0);

            dispatchTouch(shell, "touchend", {x: 110, y: 120, id: 1});
            expect(document.querySelector(".de-touch-ghost")).toBeNull();

            // 2) Long-press >= 750ms opens menu while holding; releasing finger & trailing synthetic events stay blocked
            const outsideBubbleSpy = vi.fn();
            document.addEventListener("pointerup", outsideBubbleSpy);
            document.addEventListener("click", outsideBubbleSpy);
            try {
                dispatchTouch(leafRow, "touchstart", {x: 60, y: 80, id: 2});
                vi.advanceTimersByTime(760);
                expect(mockMenus).toHaveLength(1);
                const touchMenu = mockMenus[0];
                expect(touchMenu.open).toHaveBeenCalledTimes(1);
                expect(touchMenu.element.isConnected).toBe(true);

                // Release finger and simulate browser's trailing synthetic pointerup/mouseup/click outside menu
                dispatchTouch(shell, "touchend", {x: 60, y: 80, id: 2});
                const blankContent = container.querySelector<HTMLElement>(".de-content")!;
                const trailingPointerUp = dispatchPointer(blankContent, "pointerup", {
                    clientX: 60,
                    clientY: 80,
                    pointerType: "touch",
                });
                const trailingClick = new MouseEvent("click", {bubbles: true, cancelable: true});
                blankContent.dispatchEvent(trailingClick);

                expect(trailingPointerUp.defaultPrevented).toBe(true);
                expect(trailingClick.defaultPrevented).toBe(true);
                expect(outsideBubbleSpy).not.toHaveBeenCalled();
                expect(touchMenu.element.isConnected).toBe(true);
                expect(touchMenu.close).not.toHaveBeenCalled();

                // Starting a fresh touch/pointer gesture removes the shield so a menu item can be tapped immediately
                const menuItem = touchMenu.element.querySelector<HTMLButtonElement>(".b3-menu__item")!;
                dispatchPointer(menuItem, "pointerdown", {pointerType: "touch"});
                const followClick = new MouseEvent("click", {bubbles: true, cancelable: true});
                menuItem.dispatchEvent(followClick);
                expect(followClick.defaultPrevented).toBe(false);
            } finally {
                document.removeEventListener("pointerup", outsideBubbleSpy);
                document.removeEventListener("click", outsideBubbleSpy);
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it("handles Alt+ArrowUp goUp, avoids hijacking Enter on focused buttons, escapes history menu labels, and loads restored inactive tabs", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialSession: {
                tabs: [
                    {
                        location: {
                            kind: "doc",
                            notebookId: "nb-1",
                            notebookName: "Notes",
                            docId: "d-folder",
                            docPath: "/d-folder.sy",
                            docName: "Folder <script>",
                            hPath: "/Folder <script>",
                        },
                        history: [
                            {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
                            {
                                kind: "doc",
                                notebookId: "nb-1",
                                notebookName: "Notes",
                                docId: "d-folder",
                                docPath: "/d-folder.sy",
                                docName: "Folder <script>",
                                hPath: "/Folder <script>",
                            },
                        ],
                        historyIndex: 1,
                        viewMode: "details",
                        compactMode: false,
                        sortField: "sort",
                        sortOrder: "asc",
                        groupBy: "none",
                        searchQuery: "",
                        searchRecursive: true,
                    },
                    {
                        location: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
                        history: [{kind: "notebook", notebookId: "nb-1", notebookName: "Notes"}],
                        historyIndex: 0,
                        viewMode: "details",
                        compactMode: false,
                        sortField: "sort",
                        sortOrder: "asc",
                        groupBy: "none",
                        searchQuery: "",
                        searchRecursive: true,
                    },
                ],
                activeTabIndex: 0,
                showDetailsPane: false,
                workspaceExpanded: true,
                expandedNotebookIds: [],
                expandedDocNodes: [],
                homeCollapsedSections: [],
                dialogMaximized: false,
            },
        });
        activeExplorers.push(explorer);
        const shell = getShell(container);

        // 1) 历史菜单标签应对用户文档标题做 HTML 转义，防止 XSS
        const historyBtn = container.querySelector<HTMLButtonElement>('.de-navbar__btn[data-menu="true"]')!;
        historyBtn.click();
        await flushAsync(40);
        expect(mockMenus).toHaveLength(1);
        expect(mockMenus[0].items.map((item) => item.label)).toContain("Folder &lt;script&gt;");

        // 2) Alt+ArrowUp 应正常触发返回上一级（从子文档返回笔记本）
        shell.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowUp", altKey: true, bubbles: true, cancelable: true}));
        await flushAsync(40);
        expect(explorer.exportSessionState().tabs[0].location.kind).toBe("notebook");

        // 3) 焦点位于按钮上按 Enter 不应拦截并打开当前选中的文档
        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRow.click();
        vi.mocked(openTab).mockClear();
        const refreshBtn = container.querySelector<HTMLButtonElement>(`.de-navbar__btn[title="${en.refresh} (F5)"]`)!;
        refreshBtn.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
        expect(openTab).not.toHaveBeenCalled();

        // 4) 切换到会话恢复时的未激活标签页，应自动触发加载而不是显示空文件夹
        const tabEls = container.querySelectorAll<HTMLElement>(".de-tabbar__tab");
        expect(tabEls).toHaveLength(2);
        tabEls[1].click();
        await flushAsync(40);
        expect(container.querySelector('.de-selectable[data-entry-id="d-leaf"]')).not.toBeNull();
    });

    it("主页跨分区出现同一文档时，选中一个不会同时高亮另一个", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            initialLocation: {kind: "home"},
            settingsPatch: {
                pinnedItems: [
                    {
                        kind: "doc",
                        id: "d-leaf",
                        notebookId: "nb-1",
                        notebookName: "Notes",
                        name: "LeafNote",
                        path: "/d-leaf.sy",
                        hPath: "/LeafNote",
                        icon: "1f4c4",
                    },
                ],
            },
        });
        activeExplorers.push(explorer);

        const duplicatedRows = Array.from(
            container.querySelectorAll<HTMLElement>('.de-home-row[data-entry-id="d-leaf"]'),
        );
        expect(duplicatedRows).toHaveLength(2);

        duplicatedRows[0].click();
        await flushAsync(20);

        const selectedRows = container.querySelectorAll<HTMLElement>(".de-home-row.is-selected");
        expect(selectedRows).toHaveLength(1);
        expect(selectedRows[0]).toBe(duplicatedRows[0]);
        expect(duplicatedRows[1].classList.contains("is-selected")).toBe(false);
    });

    it("详情面板中文档与笔记本 ID 显示为行内代码并带右侧纯图标复制按钮，笔记本显示笔记本 ID 文案", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            initialLocation: {kind: "workspace"},
            settingsPatch: {showDetailsPane: true},
        });
        activeExplorers.push(explorer);

        const nbRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="nb-1"]')!;
        nbRow.click();
        await flushAsync(30);

        const dts = Array.from(container.querySelectorAll<HTMLElement>(".de-details__props dt")).map((el) => el.textContent);
        expect(dts).toContain(en.detailsNotebookId);
        expect(dts).not.toContain(en.detailsDocId);

        const codeEl = container.querySelector<HTMLElement>(".de-details__props code.de-inline-code");
        expect(codeEl?.textContent).toBe("nb-1");
        const copyBtn = container.querySelector<HTMLButtonElement>(".de-details__props .de-prop-copy-btn");
        expect(copyBtn).not.toBeNull();
        expect(copyBtn?.textContent?.trim()).toBe("");
        expect(copyBtn?.querySelector("svg")).not.toBeNull();
    });

    it("弹窗模式页签栏与单个页签支持完整右键菜单（复制、移动、关闭其他/左右、重新打开）", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const triggerMenuItem = (item?: {click?: (el: HTMLElement, ev: MouseEvent) => void}): void => {
            item?.click?.(document.createElement("button"), new MouseEvent("click"));
        };

        // 先通过页签右键菜单“复制标签页”和“新建标签页”制造 3 个页签
        const firstTab = container.querySelector<HTMLElement>(".de-tabbar__tab")!;
        firstTab.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 20, clientY: 12}));
        expect(mockMenus).toHaveLength(1);
        const dupItem = mockMenus[0].items.find((i) => i.label === en.duplicateTab);
        expect(dupItem).toBeDefined();
        triggerMenuItem(dupItem);
        await flushAsync(20);
        expect(container.querySelectorAll(".de-tabbar__tab")).toHaveLength(2);

        // 在页签栏空白处右键新建标签页
        mockMenus.length = 0;
        const dragSpacer = container.querySelector<HTMLElement>(".de-tabbar__drag")!;
        dragSpacer.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 200, clientY: 12}));
        expect(mockMenus).toHaveLength(1);
        triggerMenuItem(mockMenus[0].items.find((i) => i.label === en.newTab));
        await flushAsync(20);
        expect(container.querySelectorAll(".de-tabbar__tab")).toHaveLength(3);

        // 对中间页签右键：关闭右侧
        mockMenus.length = 0;
        const tabs = container.querySelectorAll<HTMLElement>(".de-tabbar__tab");
        tabs[1].dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 80, clientY: 12}));
        expect(mockMenus).toHaveLength(1);
        triggerMenuItem(mockMenus[0].items.find((i) => i.label === en.closeRightTabs));
        await flushAsync(20);
        expect(container.querySelectorAll(".de-tabbar__tab")).toHaveLength(2);

        // 在空白处右键重新打开刚刚关闭的标签页
        mockMenus.length = 0;
        container.querySelector<HTMLElement>(".de-tabbar__drag")!
            .dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 200, clientY: 12}));
        const reopenItem = mockMenus[0].items.find((i) => i.label === en.reopenClosedTab);
        expect(reopenItem?.disabled).toBe(false);
        triggerMenuItem(reopenItem);
        await flushAsync(20);
        expect(container.querySelectorAll(".de-tabbar__tab")).toHaveLength(3);
    });

    it("弹窗与独立窗口页签栏渲染笔记本与文档的自定义图标", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        // nb-1 的自定义图标为 1f4d6 (📖)
        const nbTabIcon = container.querySelector<HTMLElement>(".de-tabbar__tab .de-tabbar__node-icon");
        expect(nbTabIcon).not.toBeNull();
        expect(nbTabIcon?.textContent).toContain("📖");

        // 新建打开文档 d-leaf（自定义图标 1f4c4 📄）的页签，应异步补全并渲染其图标
        explorer.openNewExplorerTab({
            kind: "doc",
            notebookId: "nb-1",
            notebookName: "Notes",
            docId: "d-leaf",
            docPath: "/d-leaf.sy",
            docName: "LeafNote",
            hPath: "/LeafNote",
        });
        await flushAsync(40);

        const tabs = container.querySelectorAll<HTMLElement>(".de-tabbar__tab");
        expect(tabs).toHaveLength(2);
        const docTabIcon = tabs[1].querySelector<HTMLElement>(".de-tabbar__node-icon");
        expect(docTabIcon?.textContent).toContain("📄");
    });

    it("右键菜单打开后，选中其他文档、滚轮滚动外部或按 Esc 均自动关闭菜单", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "tab",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;

        // 1) 右键打开 folderRow 菜单后，左键选中 leafRow，菜单必须立即关闭
        folderRow.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 30, clientY: 40}));
        expect(mockMenus).toHaveLength(1);
        const firstMenu = mockMenus[0];
        leafRow.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true}));
        leafRow.click();
        expect(firstMenu.close).toHaveBeenCalledTimes(1);
        expect(leafRow.classList.contains("is-selected")).toBe(true);

        // 2) 再次打开菜单后，在菜单外按 Escape 也自动关闭
        mockMenus.length = 0;
        leafRow.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 30, clientY: 60}));
        expect(mockMenus).toHaveLength(1);
        document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}));
        expect(mockMenus[0].close).toHaveBeenCalledTimes(1);

        // 3) 再次打开菜单后，在菜单外触发滚轮滚动也自动关闭
        mockMenus.length = 0;
        leafRow.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 30, clientY: 60}));
        expect(mockMenus).toHaveLength(1);
        container.dispatchEvent(new Event("wheel", {bubbles: true}));
        expect(mockMenus[0].close).toHaveBeenCalledTimes(1);
    });

    it("进入重命名与完成重命名后均保持列表滚动位置，不会蹿动或跳回顶部", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "tab",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const contentBefore = container.querySelector<HTMLElement>(".de-content")!;
        contentBefore.scrollTop = 420;

        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRow.click();
        await flushAsync(10);

        // 按 F2 进入原地重命名：滚动位置必须保持 420 且不跳回顶部
        dispatchKey(getShell(container), "F2");
        await flushAsync(10);
        const contentDuringRename = container.querySelector<HTMLElement>(".de-content")!;
        expect(contentDuringRename.scrollTop).toBe(420);

        const renameInput = container.querySelector<HTMLInputElement>(".de-rename-input")!;
        expect(renameInput).not.toBeNull();
        renameInput.value = "LeafNote Renamed";
        renameInput.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
        await flushAsync(40);

        // 重命名完成后滚动位置仍保持 420，且新标题已生效
        const contentAfter = container.querySelector<HTMLElement>(".de-content")!;
        expect(contentAfter.scrollTop).toBe(420);
        expect(container.querySelector('.de-selectable[data-entry-id="d-leaf"] .de-item-name')?.textContent).toBe(
            "LeafNote Renamed",
        );
    });

    it("页签右键菜单打开时标记 de-menu-open，点击页签栏空白处或窗口失焦后自动收起", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "window",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const tabEl = container.querySelector<HTMLElement>(".de-tabbar__tab")!;
        const dragSpacer = container.querySelector<HTMLElement>(".de-tabbar__drag")!;

        // 1) 右键打开页签菜单后，documentElement 带有 de-menu-open（解除独立窗口拖拽区拦截）
        tabEl.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 24, clientY: 16}));
        expect(mockMenus).toHaveLength(1);
        expect(document.documentElement.classList.contains("de-menu-open")).toBe(true);

        // 点击页签栏空白处后菜单关闭并移除 de-menu-open
        dragSpacer.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true}));
        expect(mockMenus[0].close).toHaveBeenCalledTimes(1);
        expect(document.documentElement.classList.contains("de-menu-open")).toBe(false);

        // 2) 再次打开页签菜单后，窗口失焦也自动关闭并清理标记
        mockMenus.length = 0;
        tabEl.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 24, clientY: 16}));
        expect(mockMenus).toHaveLength(1);
        expect(document.documentElement.classList.contains("de-menu-open")).toBe(true);
        window.dispatchEvent(new Event("blur"));
        expect(mockMenus[0].close).toHaveBeenCalledTimes(1);
        expect(document.documentElement.classList.contains("de-menu-open")).toBe(false);
    });

    it("页签栏下拉切换按钮展示全部页签并支持一键切换与关闭", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        explorer.openNewExplorerTab({kind: "home"});
        explorer.openNewExplorerTab({kind: "workspace"});
        await flushAsync(20);

        const moreBtn = container.querySelector<HTMLButtonElement>(".de-tabbar__more")!;
        expect(moreBtn).not.toBeNull();

        mockMenus.length = 0;
        moreBtn.click();
        expect(mockMenus).toHaveLength(1);
        const listMenu = mockMenus[0];
        expect(listMenu.items).toHaveLength(3);
        expect(listMenu.items.map((item) => item.label)).toEqual(["Notes", en.home, en.workspace]);
        expect(listMenu.items[2].current).toBe(true);

        // 点击第一项应切换到 Notes 页签
        listMenu.items[0].element?.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true}));
        await flushAsync(20);
        const tabsAfterSwitch = container.querySelectorAll<HTMLElement>(".de-tabbar__tab");
        expect(tabsAfterSwitch[0].classList.contains("de-tabbar__tab--active")).toBe(true);

        // 点击第二项的关闭按钮应关闭对应页签
        mockMenus.length = 0;
        container.querySelector<HTMLButtonElement>(".de-tabbar__more")!.click();
        const secondItemEl = mockMenus[0].items[1].element!;
        const actionBtn = document.createElement("span");
        actionBtn.className = "b3-menu__action";
        secondItemEl.appendChild(actionBtn);
        actionBtn.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true}));
        await flushAsync(20);
        expect(container.querySelectorAll(".de-tabbar__tab")).toHaveLength(2);
    });

    it("右键菜单的撤销项仅展示简短操作类型，不带长文档名撑宽菜单", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "tab",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const veryLongName = "这是一个非常长非常长非常长非常长用于测试右键菜单不会被撑宽的文档标题名称";
        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRow.click();
        dispatchKey(getShell(container), "F2");
        await flushAsync(10);
        const renameInput = container.querySelector<HTMLInputElement>(".de-rename-input")!;
        renameInput.value = veryLongName;
        renameInput.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
        await flushAsync(40);

        mockMenus.length = 0;
        const mainArea = container.querySelector<HTMLElement>(".de-content")!;
        mainArea.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 40, clientY: 40}));
        expect(mockMenus).toHaveLength(1);
        const labels = mockMenus[0].items.map((item) => item.label);
        expect(labels).toContain(en.undoMenuRename);
        expect(labels.some((label) => typeof label === "string" && label.includes(veryLongName))).toBe(false);
    });

    it("打开与关闭页签时应用一致的入场与退出幽灵过渡动画并在结束后清理", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "home"},
        });
        activeExplorers.push(explorer);

        explorer.openNewExplorerTab({kind: "workspace"});
        const tabs = container.querySelectorAll<HTMLElement>(".de-tabbar__tab");
        expect(tabs).toHaveLength(2);
        expect(tabs[1].classList.contains("de-tabbar__tab--enter")).toBe(true);
        expect(tabs[1].dataset.tabId).toBeTruthy();

        // 异步加载完成后二次 renderTabBar 应原位保留节点，不销毁重建打断入场动画导致标签栏跳动
        const createdTabNode = tabs[1];
        const addBtnNode = container.querySelector<HTMLButtonElement>(".de-tabbar__add");
        await flushAsync(40);
        expect(container.querySelectorAll<HTMLElement>(".de-tabbar__tab")[1]).toBe(createdTabNode);
        expect(container.querySelector<HTMLButtonElement>(".de-tabbar__add")).toBe(addBtnNode);

        // 模拟真实布局几何尺寸，触发关闭页签时的退出幽灵动画
        const tabbarEl = container.querySelector<HTMLElement>(".de-tabbar")!;
        vi.spyOn(tabbarEl, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 36));
        vi.spyOn(tabs[0], "getBoundingClientRect").mockReturnValue(new DOMRect(8, 5, 240, 30));
        vi.spyOn(tabs[1], "getBoundingClientRect").mockReturnValue(new DOMRect(252, 5, 240, 31));

        const closeBtn = tabs[1].querySelector<HTMLButtonElement>(".de-tabbar__close")!;
        closeBtn.click();

        expect(container.querySelectorAll(".de-tabbar__tab[data-tab-id]")).toHaveLength(1);
        const ghost = tabbarEl.querySelector<HTMLElement>(".de-tabbar__tab-ghost");
        expect(ghost).not.toBeNull();
        expect(ghost?.style.width).toBe("240px");

        ghost!.dispatchEvent(new Event("animationend"));
        expect(tabbarEl.querySelector(".de-tabbar__tab-ghost")).toBeNull();
    });

    it("provides native-style context menus on search, address, and inline rename inputs", async () => {
        createFakeBackend();
        const clipboardStore = {text: "PastedText"};
        const writeText = vi.fn(async (text: string) => {
            clipboardStore.text = text;
        });
        const readText = vi.fn(async () => clipboardStore.text);
        const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {writeText, readText},
        });

        try {
            const {container, explorer} = await mountExplorer({mode: "dialog"});
            activeExplorers.push(explorer);

            const clickMenuItem = (label: string): void => {
                const item = mockMenus[0].items.find((entry) => entry.label === label);
                expect(item).toBeDefined();
                item!.click?.(document.createElement("button"), new MouseEvent("click"));
            };

            // 1) 搜索框右键菜单：全选、复制、粘贴、剪切、删除
            const searchInput = container.querySelector<HTMLInputElement>(".de-search__input")!;
            searchInput.value = "Hello World";
            searchInput.focus();
            searchInput.setSelectionRange(0, 5);
            mockMenus.length = 0;
            searchInput.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 20, clientY: 20}));
            expect(mockMenus).toHaveLength(1);
            const searchLabels = mockMenus[0].items.map((item) => item.label);
            expect(searchLabels).toEqual(
                expect.arrayContaining([en.undo, en.redo, en.cut, en.copy, en.paste, en.delete, en.selectAll]),
            );

            // 点击复制 -> 写入选中的 "Hello"
            clickMenuItem(en.copy);
            await flushAsync(20);
            expect(writeText).toHaveBeenCalledWith("Hello");

            // 点击剪切 -> 删除选中区并写入剪贴板
            searchInput.setSelectionRange(0, 5);
            mockMenus.length = 0;
            searchInput.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 20, clientY: 20}));
            clickMenuItem(en.cut);
            await flushAsync(20);
            expect(searchInput.value).toBe(" World");

            // 点击粘贴 -> 插入剪贴板文本
            clipboardStore.text = "SiYuan";
            searchInput.setSelectionRange(0, 0);
            mockMenus.length = 0;
            searchInput.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 20, clientY: 20}));
            clickMenuItem(en.paste);
            await flushAsync(20);
            expect(searchInput.value).toBe("SiYuan World");

            // 清空搜索框并交还焦点给主容器
            searchInput.value = "";
            searchInput.dispatchEvent(new Event("input", {bubbles: true}));
            searchInput.blur();
            getShell(container).focus();
            await flushAsync(40);

            // 2) 地址栏输入框右键：失焦保护且可粘贴
            dispatchKey(getShell(container), "l", {ctrlKey: true});
            await flushAsync(10);
            const addrInput = container.querySelector<HTMLInputElement>(".de-address__input")!;
            expect(addrInput).not.toBeNull();
            addrInput.setSelectionRange(0, addrInput.value.length);
            mockMenus.length = 0;
            addrInput.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 25, clientY: 25}));
            expect(mockMenus).toHaveLength(1);
            expect(mockMenus[0].items.map((item) => item.label)).toContain(en.paste);
            addrInput.dispatchEvent(new Event("blur"));
            expect(container.querySelector(".de-address__input")).toBe(addrInput);
            clipboardStore.text = "/Notes";
            clickMenuItem(en.paste);
            await flushAsync(20);
            expect(addrInput.value).toBe("/Notes");
            dispatchKey(addrInput, "Escape");
            await flushAsync(10);

            // 3) 原地重命名输入框右键：弹出输入框菜单而非文档右键菜单，且失焦时不提前提交
            const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
            leafRow.click();
            getShell(container).focus();
            dispatchKey(getShell(container), "F2");
            await flushAsync(10);
            const renameInput = container.querySelector<HTMLInputElement>(".de-rename-input")!;
            expect(renameInput).not.toBeNull();
            renameInput.setSelectionRange(0, renameInput.value.length);
            mockMenus.length = 0;
            renameInput.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 30, clientY: 30}));
            expect(mockMenus).toHaveLength(1);
            expect(mockMenus[0].items.map((item) => item.label)).toContain(en.paste);
            expect(mockMenus[0].items.map((item) => item.label)).not.toContain(en.openDoc);

            // 打开菜单期间模拟 blur，重命名输入框必须保留在 DOM 中
            renameInput.dispatchEvent(new Event("blur"));
            expect(container.querySelector(".de-rename-input")).toBe(renameInput);

            // 点击粘贴
            clipboardStore.text = "RenamedViaMenu";
            clickMenuItem(en.paste);
            await flushAsync(20);
            expect(renameInput.value).toBe("RenamedViaMenu");
        } finally {
            if (origClipboard) {
                Object.defineProperty(navigator, "clipboard", origClipboard);
            } else {
                Reflect.deleteProperty(navigator, "clipboard");
            }
        }
    });

    it("supports SiYuan-style drag-and-drop sorting in doc tree sort mode and syncs to SiYuan kernel", async () => {
        const backend = createFakeBackend();
        backend.notebooks[0].sortMode = 6;
        backend.notebooks[0].conf.sortMode = 6;

        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const getRowIds = (): string[] =>
            Array.from(container.querySelectorAll<HTMLElement>(".de-selectable[data-entry-id]")).map(
                (el) => el.dataset.entryId || "",
            );
        expect(getRowIds()).toEqual(["d-folder", "d-leaf"]);

        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
        vi.spyOn(folderRow, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 32));

        // 1) 在「文档树顺序」下拖动 d-leaf 到 d-folder 顶部（前 25% 区域）-> 显示上方插线并调用 /api/filetree/changeSort
        leafRow.dispatchEvent(new Event("dragstart", {bubbles: true, cancelable: true}));
        const dragOverTop = new MouseEvent("dragover", {bubbles: true, cancelable: true, clientX: 50, clientY: 103});
        folderRow.dispatchEvent(dragOverTop);
        expect(folderRow.classList.contains("is-drop-before")).toBe(true);
        expect(container.querySelector(".de-drag-tip")?.textContent).toContain("Folder");

        folderRow.dispatchEvent(new MouseEvent("drop", {bubbles: true, cancelable: true, clientX: 50, clientY: 103}));
        await flushAsync(40);

        const sortCall = backend.calls.find((c) => c.endpoint === "/api/filetree/changeSort");
        expect(sortCall?.payload).toEqual({
            notebook: "nb-1",
            paths: ["/d-leaf.sy", "/d-folder.sy"],
        });
        expect(getRowIds()).toEqual(["d-leaf", "d-folder"]);

        // 2) Ctrl+Z 撤销拖动排序 -> 恢复原始顺序并同步至内核
        await explorer.performUndo();
        await flushAsync(40);
        const sortCalls = backend.calls.filter((c) => c.endpoint === "/api/filetree/changeSort");
        expect(sortCalls[sortCalls.length - 1].payload).toEqual({
            notebook: "nb-1",
            paths: ["/d-folder.sy", "/d-leaf.sy"],
        });
        expect(getRowIds()).toEqual(["d-folder", "d-leaf"]);

        // 3) 切换为按名称排序后，不再触发拖动排序，仅保持原有移入子级交互
        const tab = explorer.getActiveTab();
        tab.sortField = "name";
        explorer.renderMainPane();
        const leafRowNameMode = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        const folderRowNameMode = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
        vi.spyOn(folderRowNameMode, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 32));
        leafRowNameMode.dispatchEvent(new Event("dragstart", {bubbles: true, cancelable: true}));
        folderRowNameMode.dispatchEvent(new MouseEvent("dragover", {bubbles: true, cancelable: true, clientX: 50, clientY: 103}));
        expect(folderRowNameMode.classList.contains("is-drop-before")).toBe(false);
        expect(folderRowNameMode.classList.contains("is-drop-target")).toBe(true);
        leafRowNameMode.dispatchEvent(new Event("dragend", {bubbles: true}));

        // 4) 工作空间视图在「文档树顺序」下支持拖动笔记本排序并调用 /api/notebook/changeSortNotebook
        await explorer.navigateTo({kind: "workspace"});
        tab.sortField = "sort";
        explorer.renderMainPane();
        const nb1Row = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="nb-1"]')!;
        const nb2Row = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="nb-2"]')!;
        expect(nb2Row.draggable).toBe(true);
        vi.spyOn(nb1Row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 32));
        nb2Row.dispatchEvent(new Event("dragstart", {bubbles: true, cancelable: true}));
        nb1Row.dispatchEvent(new MouseEvent("dragover", {bubbles: true, cancelable: true, clientX: 50, clientY: 105}));
        expect(nb1Row.classList.contains("is-drop-before")).toBe(true);
        nb1Row.dispatchEvent(new MouseEvent("drop", {bubbles: true, cancelable: true, clientX: 50, clientY: 105}));
        await flushAsync(40);

        const nbSortCall = backend.calls.find((c) => c.endpoint === "/api/notebook/changeSortNotebook");
        expect(nbSortCall?.payload).toEqual({notebooks: ["nb-2", "nb-1"]});
        expect(getRowIds()).toEqual(["nb-2", "nb-1"]);
    });

    it("prompts to switch notebook to custom sort when dragging in a non-custom-sorted notebook", async () => {
        const backend = createFakeBackend();
        backend.notebooks[0].sortMode = 0; // Name ASC (non-custom)
        backend.notebooks[0].conf.sortMode = 0;

        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        const folderRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-folder"]')!;
        vi.spyOn(folderRow, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 500, 32));

        leafRow.dispatchEvent(new Event("dragstart", {bubbles: true, cancelable: true}));
        folderRow.dispatchEvent(new MouseEvent("dragover", {bubbles: true, cancelable: true, clientX: 50, clientY: 102}));
        folderRow.dispatchEvent(new MouseEvent("drop", {bubbles: true, cancelable: true, clientX: 50, clientY: 102}));
        await flushAsync(20);

        // 应弹出切换自定义排序确认弹窗，未确认前不调用 changeSort
        expect(backend.calls.some((c) => c.endpoint === "/api/filetree/changeSort")).toBe(false);
        const okBtn = document.querySelector<HTMLButtonElement>("#deSortSwitchOkBtn");
        expect(okBtn).not.toBeNull();
        okBtn!.click();
        await flushAsync(40);

        // 确认后先将笔记本切换为自定义排序(6)，再调用 /api/filetree/changeSort
        const confCall = backend.calls.find((c) => c.endpoint === "/api/notebook/setNotebookConf");
        expect((confCall?.payload.conf as Record<string, unknown>)?.sortMode).toBe(6);
        const sortCall = backend.calls.find((c) => c.endpoint === "/api/filetree/changeSort");
        expect(sortCall?.payload).toEqual({
            notebook: "nb-1",
            paths: ["/d-leaf.sy", "/d-folder.sy"],
        });
    });

    it("does not flash loading placeholder or collapse expanded nav tree on write ops and ws-main refresh", async () => {
        createFakeBackend();
        const {container, explorer} = await mountExplorer({
            mode: "dialog",
            initialLocation: {kind: "notebook", notebookId: "nb-1", notebookName: "Notes"},
        });
        activeExplorers.push(explorer);

        // 先展开左侧树中的笔记本节点
        const nbExpander = Array.from(container.querySelectorAll<HTMLElement>(".de-nav__row"))
            .find((row) => row.textContent?.includes("Notes"))!
            .querySelector<HTMLElement>(".de-nav__expander")!;
        nbExpander.click();
        await flushAsync(40);
        expect(container.querySelectorAll(".de-nav__row").length).toBeGreaterThanOrEqual(5);

        let sawLoadingPlaceholder = false;
        let sawCollapsedNavTree = false;
        const origRenderMain = explorer.renderMainPane.bind(explorer);
        const origRenderNav = explorer.renderNavPane.bind(explorer);
        vi.spyOn(explorer, "renderMainPane").mockImplementation(() => {
            origRenderMain();
            if (container.querySelector(".de-empty--loading")) {
                sawLoadingPlaceholder = true;
            }
        });
        vi.spyOn(explorer, "renderNavPane").mockImplementation(() => {
            origRenderNav();
            if (!Array.from(container.querySelectorAll(".de-nav__row")).some((r) => r.textContent?.includes("LeafNote"))) {
                sawCollapsedNavTree = true;
            }
        });

        // 1) 执行写入操作（原地重命名）：主窗格不出现加载占位，左侧树已展开节点不塌陷
        const leafRow = container.querySelector<HTMLElement>('.de-selectable[data-entry-id="d-leaf"]')!;
        leafRow.click();
        getShell(container).focus();
        dispatchKey(getShell(container), "F2");
        await flushAsync(10);
        const renameInput = container.querySelector<HTMLInputElement>(".de-rename-input")!;
        renameInput.value = "LeafNoteRenamed";
        renameInput.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
        await flushAsync(40);

        expect(sawLoadingPlaceholder).toBe(false);
        expect(sawCollapsedNavTree).toBe(false);

        // 2) 模拟随后 ws-main 回流触发的 refreshAll：数据一致时主窗格与左侧树 DOM 均原位保留不重建
        const mainContentBefore = container.querySelector(".de-content");
        const navFirstSectionBefore = container.querySelector(".de-nav__section");
        await explorer.refreshAll();
        await flushAsync(40);

        expect(sawLoadingPlaceholder).toBe(false);
        expect(container.querySelector(".de-content")).toBe(mainContentBefore);
        expect(container.querySelector(".de-nav__section")).toBe(navFirstSectionBefore);
    });
});
