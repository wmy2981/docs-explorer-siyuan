import {Dialog, showMessage, type IMenu} from "siyuan";
import * as api from "../../api/siyuanApi";
import type {ExplorerEntry, PinnedItem} from "../../types";
import {escapeHtml, formatTimestamp, normalizeDocPath} from "../../utils/format";
import {logger} from "../../utils/logger";
import {bindInputContextMenu} from "../contextMenu";
import type {ExplorerContext} from "./context";
import {openConfirmDialog} from "./notebookOperations";

interface PluginSubMenuCollector {
    menus: IMenu[];
    addItem: (option: IMenu) => HTMLElement;
    addSeparator: (index?: number) => HTMLElement;
}

function createPluginSubMenuCollector(doc: Document): PluginSubMenuCollector {
    const menus: IMenu[] = [];
    const makeStubEl = (): HTMLElement => doc.createElement("button");
    return {
        menus,
        addItem(option: IMenu): HTMLElement {
            if (option) {
                menus.push(option);
            }
            return makeStubEl();
        },
        addSeparator(index?: number): HTMLElement {
            const sep: IMenu = {type: "separator"};
            if (typeof index === "number" && index >= 0 && index <= menus.length) {
                menus.splice(index, 0, sep);
            } else {
                menus.push(sep);
            }
            return makeStubEl();
        },
    };
}

/**
 * 收集其他思源插件通过 `open-menu-doctree` 注入的文档树右键菜单项。
 * 构造兼容新老插件的 `elements`（离线 DOM 行快照）与 `items` 结构，单个插件异常自动隔离。
 */
export function collectDocTreePluginMenus(
    ctx: ExplorerContext,
    selectedEntries: ExplorerEntry[],
): IMenu[] {
    if (selectedEntries.length === 0) {
        return [];
    }
    const app = ctx.plugin?.app as {
        plugins?: Array<{
            eventBus?: {emit?: (type: string, detail?: unknown) => void};
        }>;
    } | undefined;
    const plugins = app?.plugins;
    if (!Array.isArray(plugins) || plugins.length === 0) {
        return [];
    }

    const docCount = selectedEntries.filter((e) => e.kind === "doc").length;
    let menuType: "doc" | "docs" | "notebook" | "notebooks" | "items";
    if (selectedEntries.length === 1) {
        menuType = selectedEntries[0].kind === "doc" ? "doc" : "notebook";
    } else if (docCount === selectedEntries.length) {
        menuType = "docs";
    } else if (docCount === 0) {
        menuType = "notebooks";
    } else {
        menuType = "items";
    }

    // 构造符合思源文档树 DOM 约定的离屏行快照（支持老插件读取 data-node-id / data-path / closest("[data-url]")）
    const hostRoot = ctx.doc.createElement("div");
    for (const entry of selectedEntries) {
        const ul = ctx.doc.createElement("ul");
        ul.setAttribute("data-url", entry.notebookId);
        const li = ctx.doc.createElement("li");
        li.className = "b3-list-item b3-list-item--focus";
        if (entry.kind === "notebook") {
            li.setAttribute("data-type", "navigation-root");
        } else {
            li.setAttribute("data-type", "navigation-file");
            li.setAttribute("data-node-id", entry.id);
            li.setAttribute("data-path", normalizeDocPath(entry.path));
        }
        const textSpan = ctx.doc.createElement("span");
        textSpan.className = "b3-list-item__text";
        textSpan.textContent = entry.name;
        li.appendChild(textSpan);
        ul.appendChild(li);
        hostRoot.appendChild(ul);
    }
    const elements = hostRoot.querySelectorAll<HTMLElement>("li.b3-list-item");
    const items = selectedEntries.map((entry) => ({
        id: entry.id,
        path: entry.kind === "notebook" ? "/" : normalizeDocPath(entry.path),
        notebookId: entry.notebookId,
        effectiveSortMode: ctx.notebooks.find((n) => n.id === entry.notebookId)?.sortMode ?? 0,
    }));

    const collector = createPluginSubMenuCollector(ctx.doc);
    const detail = {
        menu: collector,
        elements,
        type: menuType,
        items,
    };

    for (const p of plugins) {
        if (!p || p === (ctx.plugin as unknown)) {
            continue;
        }
        try {
            p.eventBus?.emit?.("open-menu-doctree", detail);
        } catch (error) {
            logger.warn("Plugin open-menu-doctree listener failed:", error);
        }
    }

    // 清理首尾多余分隔线
    while (collector.menus.length > 0 && collector.menus[0].type === "separator") {
        collector.menus.shift();
    }
    while (collector.menus.length > 0 && collector.menus[collector.menus.length - 1].type === "separator") {
        collector.menus.pop();
    }
    return collector.menus;
}

export async function setDocSortModeAction(
    ctx: ExplorerContext,
    entry: ExplorerEntry,
    sortMode: number | null,
): Promise<void> {
    try {
        await api.setDocSortMode(entry.id, sortMode);
        ctx.invalidateNavTree(true);
        showMessage(ctx.t("msgDocSortUpdated"), 2000);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
    }
}

export async function setNotebooksSortModeAction(
    ctx: ExplorerContext,
    entries: ExplorerEntry[],
    sortMode: number,
): Promise<void> {
    const openNotebooks = entries.filter((e) => e.kind === "notebook" && !e.closed);
    if (openNotebooks.length === 0) {
        return;
    }
    try {
        for (const nb of openNotebooks) {
            const raw = await api.getNotebookConfRaw(nb.notebookId);
            if (!raw) {
                continue;
            }
            await api.setNotebookConf(nb.notebookId, {...raw, sortMode});
        }
        await ctx.reloadNotebooks();
        ctx.invalidateNavTree(true);
        showMessage(ctx.t("msgNotebookSortUpdated"), 2000);
        await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
    }
}

export function openAddToDatabaseDialog(ctx: ExplorerContext, entries: ExplorerEntry[]): void {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    const docIds = docs.map((d) => d.id);
    let selectedAv: api.AttributeViewCandidate | null = null;
    let searchTimer: number | null = null;
    let reqSeq = 0;

    const dialog = new Dialog({
        title: ctx.t("addToDatabaseTitle"),
        width: "500px",
        content: `<div class="b3-dialog__content de-move-picker">
<input type="text" class="b3-text-field fn__block de-move-picker__search" id="deDbSearchInput">
<div class="de-move-picker__list" id="deDbList" role="listbox"></div>
</div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel" id="deDbCancelBtn"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text" id="deDbConfirmBtn" disabled></button>
</div>`,
        destroyCallback: () => {
            if (searchTimer !== null) {
                window.clearTimeout(searchTimer);
                searchTimer = null;
            }
        },
    });

    const inputEl = dialog.element.querySelector<HTMLInputElement>("#deDbSearchInput");
    bindInputContextMenu(dialog.element, {t: (key) => ctx.t(key)});
    const listEl = dialog.element.querySelector<HTMLElement>("#deDbList");
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>("#deDbCancelBtn");
    const confirmBtn = dialog.element.querySelector<HTMLButtonElement>("#deDbConfirmBtn");

    if (inputEl) {
        inputEl.placeholder = ctx.t("addToDatabasePlaceholder");
    }
    if (cancelBtn) {
        cancelBtn.textContent = ctx.t("cancel");
        cancelBtn.addEventListener("click", () => dialog.destroy());
    }

    const commitAdd = async (cand: api.AttributeViewCandidate): Promise<void> => {
        dialog.destroy();
        try {
            await api.addDocsToAttributeView(cand.avID, docIds);
            showMessage(ctx.t("msgAddedToDatabase", {name: cand.avName}), 2500);
        } catch (error) {
            showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
        }
    };

    if (confirmBtn) {
        confirmBtn.textContent = ctx.t("confirm");
        confirmBtn.addEventListener("click", () => {
            if (selectedAv) {
                void commitAdd(selectedAv);
            }
        });
    }

    const renderList = (candidates: api.AttributeViewCandidate[]): void => {
        if (!listEl) {
            return;
        }
        listEl.replaceChildren();
        selectedAv = null;
        if (confirmBtn) {
            confirmBtn.disabled = true;
        }
        if (candidates.length === 0) {
            const empty = ctx.doc.createElement("div");
            empty.className = "de-move-picker__empty";
            empty.textContent = ctx.t("addToDatabaseEmpty");
            listEl.appendChild(empty);
            return;
        }
        for (const cand of candidates) {
            const row = ctx.doc.createElement("button");
            row.type = "button";
            row.className = "de-move-picker__item";
            row.setAttribute("role", "option");
            row.setAttribute("aria-selected", "false");
            const meta = ctx.doc.createElement("div");
            meta.className = "de-move-picker__meta";
            const title = ctx.doc.createElement("div");
            title.className = "de-move-picker__title";
            title.textContent = cand.avName;
            const sub = ctx.doc.createElement("div");
            sub.className = "de-move-picker__sub";
            sub.textContent = cand.hPath || cand.avID;
            meta.append(title, sub);
            row.appendChild(meta);
            row.addEventListener("click", () => {
                selectedAv = cand;
                listEl.querySelectorAll(".de-move-picker__item").forEach((el) => {
                    el.classList.remove("is-selected");
                    el.setAttribute("aria-selected", "false");
                });
                row.classList.add("is-selected");
                row.setAttribute("aria-selected", "true");
                if (confirmBtn) {
                    confirmBtn.disabled = false;
                }
            });
            row.addEventListener("dblclick", () => {
                void commitAdd(cand);
            });
            listEl.appendChild(row);
        }
    };

    const loadDatabases = (keyword: string): void => {
        const seq = ++reqSeq;
        if (listEl) {
            listEl.textContent = ctx.t("loading");
        }
        void api
            .searchAttributeViews(keyword)
            .then((list) => {
                if (seq === reqSeq && !ctx.destroyed) {
                    renderList(list);
                }
            })
            .catch(() => {
                if (seq === reqSeq && !ctx.destroyed) {
                    renderList([]);
                }
            });
    };

    inputEl?.addEventListener("keydown", (ev) => {
        if (!listEl) {
            return;
        }
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
            const rows = Array.from(listEl.querySelectorAll<HTMLButtonElement>(".de-move-picker__item"));
            if (rows.length === 0) {
                return;
            }
            ev.preventDefault();
            const curIdx = rows.findIndex((r) => r.classList.contains("is-selected"));
            const nextIdx = ev.key === "ArrowDown"
                ? (curIdx < 0 ? 0 : (curIdx + 1) % rows.length)
                : (curIdx <= 0 ? rows.length - 1 : curIdx - 1);
            const targetRow = rows[nextIdx];
            targetRow.click();
            targetRow.scrollIntoView({block: "nearest"});
            return;
        }
        if (ev.key === "Enter" && selectedAv) {
            ev.preventDefault();
            void commitAdd(selectedAv);
        }
    });

    inputEl?.addEventListener("input", () => {
        if (searchTimer !== null) {
            window.clearTimeout(searchTimer);
        }
        searchTimer = window.setTimeout(() => {
            searchTimer = null;
            loadDatabases(inputEl.value.trim());
        }, 180);
    });

    loadDatabases("");
    inputEl?.focus({preventScroll: true});
}

export async function openDocHistoryDialog(ctx: ExplorerContext, entry: ExplorerEntry): Promise<void> {
    if (entry.kind !== "doc") {
        return;
    }
    let selectedSnapshot: api.DocHistorySnapshot | null = null;
    const dialog = new Dialog({
        title: escapeHtml(ctx.t("docHistoryTitle", {name: entry.name})),
        width: "560px",
        content: `<div class="b3-dialog__content de-move-picker">
<div class="de-move-picker__list" id="deHistoryList"></div>
<div class="de-details__preview-text" id="deHistoryPreview" style="margin-top:8px;max-height:180px;"></div>
</div>
<div class="b3-dialog__action de-dialog-action">
<button type="button" class="b3-button b3-button--cancel" id="deHistoryCloseBtn"></button>
<div class="fn__space"></div>
<button type="button" class="b3-button b3-button--text" id="deHistoryRollbackBtn" disabled></button>
</div>`,
    });

    const listEl = dialog.element.querySelector<HTMLElement>("#deHistoryList");
    const previewEl = dialog.element.querySelector<HTMLElement>("#deHistoryPreview");
    const closeBtn = dialog.element.querySelector<HTMLButtonElement>("#deHistoryCloseBtn");
    const rollbackBtn = dialog.element.querySelector<HTMLButtonElement>("#deHistoryRollbackBtn");

    if (closeBtn) {
        closeBtn.textContent = ctx.t("closeWindow");
        closeBtn.addEventListener("click", () => dialog.destroy());
    }
    if (rollbackBtn) {
        rollbackBtn.textContent = ctx.t("docHistoryRollback");
        rollbackBtn.addEventListener("click", () => {
            if (!selectedSnapshot) {
                return;
            }
            const snap = selectedSnapshot;
            const timeLabel = formatTimestamp(Number(snap.created) * 1000) || snap.created;
            openConfirmDialog(ctx, {
                title: ctx.t("docHistory"),
                message: ctx.t("docHistoryConfirmRollback", {time: timeLabel}),
                confirmLabel: ctx.t("docHistoryRollback"),
                onConfirm: async () => {
                    await api.rollbackDocHistoryPath(snap.path);
                    dialog.destroy();
                    showMessage(ctx.t("msgDocHistoryRolledBack"), 2500);
                    ctx.invalidateNavTree(true);
                    await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
                },
            });
        });
    }

    if (listEl) {
        listEl.textContent = ctx.t("loading");
    }
    if (previewEl) {
        previewEl.textContent = ctx.t("detailsNoPreview");
    }

    try {
        const snapshots = await api.listDocHistorySnapshots(entry.id, entry.notebookId);
        if (ctx.destroyed || !listEl) {
            return;
        }
        listEl.replaceChildren();
        if (snapshots.length === 0) {
            const empty = ctx.doc.createElement("div");
            empty.className = "de-move-picker__empty";
            empty.textContent = ctx.t("docHistoryEmpty");
            listEl.appendChild(empty);
            return;
        }
        for (const snap of snapshots) {
            const row = ctx.doc.createElement("button");
            row.type = "button";
            row.className = "de-move-picker__item";
            const meta = ctx.doc.createElement("div");
            meta.className = "de-move-picker__meta";
            const title = ctx.doc.createElement("div");
            title.className = "de-move-picker__title";
            title.textContent = formatTimestamp(Number(snap.created) * 1000) || snap.created;
            const sub = ctx.doc.createElement("div");
            sub.className = "de-move-picker__sub";
            sub.textContent = snap.title;
            meta.append(title, sub);
            row.appendChild(meta);
            row.addEventListener("click", () => {
                selectedSnapshot = snap;
                listEl.querySelectorAll(".is-selected").forEach((el) => el.classList.remove("is-selected"));
                row.classList.add("is-selected");
                if (rollbackBtn) {
                    rollbackBtn.disabled = false;
                }
                if (previewEl) {
                    previewEl.textContent = ctx.t("loading");
                    void api
                        .getDocHistoryContent(snap.path)
                        .then((content) => {
                            if (selectedSnapshot === snap && previewEl.isConnected) {
                                const plain = content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
                                previewEl.textContent = plain || ctx.t("detailsNoPreview");
                            }
                        })
                        .catch(() => {
                            if (selectedSnapshot === snap && previewEl.isConnected) {
                                previewEl.textContent = ctx.t("detailsNoPreview");
                            }
                        });
                }
            });
            listEl.appendChild(row);
        }
    } catch (error) {
        if (listEl) {
            listEl.textContent = ctx.t("msgOperationFailed", {error: String(error)});
        }
    }
}

export async function addDocsToFlashcardAction(ctx: ExplorerContext, entries: ExplorerEntry[]): Promise<void> {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    try {
        await api.addDocsToFlashcard(docs.map((d) => d.id));
        showMessage(ctx.t("msgFlashcardAdded", {count: docs.length}), 2500);
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
    }
}

export async function removeDocsFromFlashcardAction(ctx: ExplorerContext, entries: ExplorerEntry[]): Promise<void> {
    const docs = entries.filter((e) => e.kind === "doc");
    if (docs.length === 0) {
        return;
    }
    try {
        await api.removeDocsFromFlashcard(docs.map((d) => d.id));
        showMessage(ctx.t("msgFlashcardRemoved", {count: docs.length}), 2500);
    } catch (error) {
        showMessage(ctx.t("msgOperationFailed", {error: String(error)}), 4500, "error");
    }
}

export async function pinEntriesBatch(ctx: ExplorerContext, entries: ExplorerEntry[], pin: boolean): Promise<void> {
    if (entries.length === 0) {
        return;
    }
    const previousPinnedItems = ctx.settings.pinnedItems.map((item) => ({...item}));
    let nextPins: PinnedItem[];
    if (pin) {
        nextPins = [...ctx.settings.pinnedItems];
        for (const entry of entries) {
            if (!nextPins.some((p) => p.kind === entry.kind && p.id === entry.id)) {
                nextPins.push({
                    kind: entry.kind,
                    id: entry.id,
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                    name: entry.name,
                    path: normalizeDocPath(entry.path),
                    hPath: entry.hPath,
                    icon: entry.icon,
                });
            }
        }
    } else {
        const removeKeys = new Set(entries.map((e) => `${e.kind}:${e.id}`));
        nextPins = ctx.settings.pinnedItems.filter((p) => !removeKeys.has(`${p.kind}:${p.id}`));
    }
    try {
        const next = await ctx.store.update({pinnedItems: nextPins});
        ctx.settings = next;
        ctx.undoManager.push({
            kind: "toggle-pin",
            previousPinnedItems,
            label: ctx.t("undoActionPin"),
        });
        showMessage(ctx.t(pin ? "msgPinned" : "msgUnpinned"), 2000);
        ctx.renderCommandBar();
        ctx.renderNavPane();
        if (ctx.getActiveTab().location.kind === "home") {
            await ctx.loadTabContent(ctx.getActiveTab(), {silent: true});
        }
    } catch {
        // 写盘失败已在 SettingsStore 提示
    }
}
