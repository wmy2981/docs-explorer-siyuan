import {showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import {getLocationIcon, getLocationLabel} from "../../state/explorerLogic";
import type {ExplorerLocation, ExplorerTabState} from "../../types";
import {
    copyPlainText,
    createSvgIcon,
    escapeHtml,
    renderFileTreeIconElement,
    type FileTreeDefaultIconKind,
} from "../../utils/format";
import {closeAllTrackedMenus, createTrackedMenu, SafeMenuBuilder} from "../contextMenu/helpers";
import type {ExplorerContext} from "./context";

const MAX_CLOSED_TAB_HISTORY = 20;
const TAB_FLIP_DURATION_MS = 180;
const TAB_FLIP_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const TAB_EXIT_FALLBACK_MS = 220;

interface TabRectSnapshot {
    rect: DOMRect;
    clone: HTMLElement;
}

function prefersReducedMotion(doc: Document): boolean {
    try {
        return Boolean(doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    } catch {
        return false;
    }
}

function animateTranslateX(el: HTMLElement, dx: number): void {
    if (Math.abs(dx) < 0.5 || typeof el.animate !== "function") {
        return;
    }
    try {
        el.animate(
            [{transform: `translateX(${dx}px)`}, {transform: "translateX(0)"}],
            {duration: TAB_FLIP_DURATION_MS, easing: TAB_FLIP_EASING},
        );
    } catch {
        // 忽略不支持 Web Animations API 的宿主环境
    }
}

function recordClosedTabLocation(ctx: ExplorerContext, location: ExplorerLocation): void {
    ctx.closedTabLocations.push({...location});
    if (ctx.closedTabLocations.length > MAX_CLOSED_TAB_HISTORY) {
        ctx.closedTabLocations.splice(0, ctx.closedTabLocations.length - MAX_CLOSED_TAB_HISTORY);
    }
}

function finalizeTabMutation(ctx: ExplorerContext, nextActiveId: string, switchedTab: boolean): void {
    closeAllTrackedMenus();
    ctx.cancelSearchDebounce();
    ctx.activeTabId = nextActiveId;
    if (switchedTab) {
        ctx.addressNavSeq += 1;
        ctx.pendingContentTransition = "tab";
        ctx.editingAddress = false;
        ctx.editingAddressDraft = null;
        ctx.renamingId = null;
    }
    const activeTab = ctx.getActiveTab();
    ctx.syncOuterTabTitle();
    if (!activeTab.loaded && !activeTab.loading) {
        ctx.emitStateChange();
        void ctx.loadTabContent(activeTab);
        return;
    }
    ctx.renderAll();
    ctx.emitStateChange();
    if (switchedTab) {
        void ctx.refreshDetailsForSelection();
    }
}

export function duplicateExplorerTab(ctx: ExplorerContext, tabId: string): void {
    const idx = ctx.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) {
        return;
    }
    const source = ctx.tabs[idx];
    const cloned = ctx.createTabState({...source.location});
    cloned.viewMode = source.viewMode;
    cloned.compactMode = source.compactMode;
    cloned.sortField = source.sortField;
    cloned.sortOrder = source.sortOrder;
    cloned.groupBy = source.groupBy;
    cloned.searchQuery = source.searchQuery;
    cloned.searchRecursive = source.searchRecursive;
    ctx.tabs.splice(idx + 1, 0, cloned);
    ctx.lastAddedTabId = cloned.id;
    finalizeTabMutation(ctx, cloned.id, true);
}

export function closeOtherExplorerTabs(ctx: ExplorerContext, keepTabId: string): void {
    const keepTab = ctx.tabs.find((t) => t.id === keepTabId);
    if (!keepTab || ctx.tabs.length <= 1) {
        return;
    }
    for (const tab of ctx.tabs) {
        if (tab.id !== keepTabId) {
            recordClosedTabLocation(ctx, tab.location);
            ctx.cleanupTabState(tab.id);
        }
    }
    const switched = ctx.activeTabId !== keepTabId;
    ctx.tabs = [keepTab];
    finalizeTabMutation(ctx, keepTabId, switched);
}

export function closeExplorerTabsBySide(ctx: ExplorerContext, tabId: string, side: "left" | "right"): void {
    const idx = ctx.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) {
        return;
    }
    const toClose = side === "left" ? ctx.tabs.slice(0, idx) : ctx.tabs.slice(idx + 1);
    if (toClose.length === 0) {
        return;
    }
    for (const tab of toClose) {
        recordClosedTabLocation(ctx, tab.location);
        ctx.cleanupTabState(tab.id);
    }
    const closedIds = new Set(toClose.map((t) => t.id));
    ctx.tabs = ctx.tabs.filter((t) => !closedIds.has(t.id));
    const activeClosed = closedIds.has(ctx.activeTabId);
    finalizeTabMutation(ctx, activeClosed ? tabId : ctx.activeTabId, activeClosed);
}

export function moveExplorerTab(ctx: ExplorerContext, tabId: string, direction: -1 | 1): void {
    const idx = ctx.tabs.findIndex((t) => t.id === tabId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ctx.tabs.length) {
        return;
    }
    const [tab] = ctx.tabs.splice(idx, 1);
    ctx.tabs.splice(targetIdx, 0, tab);
    ctx.renderTabBar();
    ctx.emitStateChange();
}

export function reopenClosedExplorerTab(ctx: ExplorerContext): void {
    const lastLocation = ctx.closedTabLocations.pop();
    if (!lastLocation) {
        return;
    }
    ctx.openNewExplorerTab(lastLocation);
}

function openSingleTabContextMenu(ctx: ExplorerContext, tab: ExplorerTabState, position: {x: number; y: number}): void {
    const idx = ctx.tabs.findIndex((t) => t.id === tab.id);
    if (idx < 0) {
        return;
    }
    const menu = createTrackedMenu("docs-explorer-tab-menu", ctx.doc);
    const builder = new SafeMenuBuilder(menu, ctx.doc);

    builder.addItem({
        icon: "iconAdd",
        label: ctx.t("newTab"),
        accelerator: "Ctrl+T",
        click: () => ctx.openNewExplorerTab(ctx.getDefaultLocation()),
    });
    builder.addItem({
        icon: "iconCopy",
        label: ctx.t("duplicateTab"),
        click: () => duplicateExplorerTab(ctx, tab.id),
    });
    builder.addItem({
        icon: "iconRefresh",
        label: ctx.t("refreshTab"),
        accelerator: tab.id === ctx.activeTabId ? "F5" : undefined,
        click: () => {
            if (tab.id === ctx.activeTabId) {
                ctx.refreshActiveTab();
            } else {
                void ctx.loadTabContent(tab);
            }
        },
    });

    if (tab.location.kind === "doc" || tab.location.kind === "notebook") {
        const loc = tab.location;
        builder.addSeparator();
        if (loc.kind === "doc") {
            const primary = ctx.getPrimaryOpenMeta();
            builder.addItem({
                icon: primary.icon,
                label: ctx.t("openDoc"),
                click: () => ctx.openDocById(loc.docId, primary.mode),
            });
            builder.addItem({
                icon: "iconFocus",
                label: ctx.t("locateInFileTree"),
                click: () => void ctx.revealInDocTree(loc.docId),
            });
        }
        builder.addItem({
            icon: "iconCopy",
            label: ctx.t("copyTabPath"),
            click: () => {
                const pathText = ctx.formatLocationPathString(loc);
                void copyPlainText(ctx.doc, pathText).then((ok) => {
                    if (ok) {
                        showMessage(ctx.t("msgCopiedGeneric"), 2000);
                    }
                });
            },
        });
        builder.addItem({
            icon: "iconAttr",
            label: ctx.t("properties"),
            click: () => void ctx.openProperties(loc),
        });
    }

    builder.addSeparator();
    builder.addItem({
        icon: "iconLeft",
        label: ctx.t("moveTabLeft"),
        disabled: idx <= 0,
        click: () => moveExplorerTab(ctx, tab.id, -1),
    });
    builder.addItem({
        icon: "iconRight",
        label: ctx.t("moveTabRight"),
        disabled: idx >= ctx.tabs.length - 1,
        click: () => moveExplorerTab(ctx, tab.id, 1),
    });

    builder.addSeparator();
    builder.addItem({
        icon: "iconClose",
        label: ctx.t("closeTab"),
        accelerator: "Ctrl+W",
        disabled: ctx.tabs.length <= 1,
        click: () => ctx.closeExplorerTab(tab.id),
    });
    builder.addItem({
        icon: "iconClose",
        label: ctx.t("closeOtherTabs"),
        disabled: ctx.tabs.length <= 1,
        click: () => closeOtherExplorerTabs(ctx, tab.id),
    });
    builder.addItem({
        icon: "iconClose",
        label: ctx.t("closeLeftTabs"),
        disabled: idx <= 0,
        click: () => closeExplorerTabsBySide(ctx, tab.id, "left"),
    });
    builder.addItem({
        icon: "iconClose",
        label: ctx.t("closeRightTabs"),
        disabled: idx >= ctx.tabs.length - 1,
        click: () => closeExplorerTabsBySide(ctx, tab.id, "right"),
    });

    if (ctx.closedTabLocations.length > 0) {
        builder.addSeparator();
        builder.addItem({
            icon: "iconUndo",
            label: ctx.t("reopenClosedTab"),
            click: () => reopenClosedExplorerTab(ctx),
        });
    }

    menu.open(position);
}

function openTabBarBlankContextMenu(ctx: ExplorerContext, position: {x: number; y: number}): void {
    const menu = createTrackedMenu("docs-explorer-tabbar-menu", ctx.doc);
    const builder = new SafeMenuBuilder(menu, ctx.doc);

    if (ctx.settings.showTabBar) {
        builder.addItem({
            icon: "iconAdd",
            label: ctx.t("newTab"),
            accelerator: "Ctrl+T",
            click: () => ctx.openNewExplorerTab(ctx.getDefaultLocation()),
        });
        builder.addItem({
            icon: "iconUndo",
            label: ctx.t("reopenClosedTab"),
            disabled: ctx.closedTabLocations.length === 0,
            click: () => reopenClosedExplorerTab(ctx),
        });
        builder.addSeparator();
    }

    builder.addItem({
        icon: "iconRefresh",
        label: ctx.t("refresh"),
        accelerator: "F5",
        click: () => ctx.refreshActiveTab(),
    });

    if (ctx.settings.showTabBar && ctx.tabs.length > 1) {
        builder.addItem({
            icon: "iconClose",
            label: ctx.t("closeOtherTabs"),
            click: () => closeOtherExplorerTabs(ctx, ctx.activeTabId),
        });
    }

    if (ctx.mode === "window" && ctx.onToggleAlwaysOnTop) {
        const pinned = ctx.isAlwaysOnTop?.() ?? false;
        builder.addSeparator();
        builder.addItem({
            icon: pinned ? "iconUnpin" : "iconPin",
            label: ctx.t(pinned ? "unpinWindow" : "pinWindow"),
            click: () => {
                ctx.onToggleAlwaysOnTop?.();
                ctx.renderTabBar();
            },
        });
    }

    menu.open(position);
}

/** 参考思源原生页签栏下拉菜单，展示全部已打开页签并支持一键切换与关闭。 */
function openTabListMenu(ctx: ExplorerContext, anchor: HTMLElement): void {
    if (ctx.tabs.length === 0) {
        return;
    }
    const menu = createTrackedMenu("docs-explorer-tab-list", ctx.doc);
    const builder = new SafeMenuBuilder(menu, ctx.doc);
    const missingDocIds: string[] = [];
    const canClose = ctx.tabs.length > 1;

    for (const tab of ctx.tabs) {
        const title = ctx.getTabTitle(tab);
        const isActive = tab.id === ctx.activeTabId;
        const isNodeLoc = tab.location.kind === "notebook" || tab.location.kind === "doc";
        let iconHTML: string | undefined;
        let icon: string | undefined;
        if (isNodeLoc) {
            const iconEl = getTabIconDescriptor(ctx, tab, missingDocIds).build();
            iconHTML = `<span class="b3-menu__icon de-tabbar__menu-icon">${iconEl.outerHTML}</span>`;
        } else {
            icon = getLocationIcon(tab.location);
        }

        builder.addRawItem({
            label: escapeHtml(title),
            icon,
            iconHTML,
            current: isActive,
            action: canClose ? "iconCloseRound" : undefined,
            bind: canClose
                ? (element) => {
                      element.addEventListener("click", (ev) => {
                          const target = ev.target as Element | null;
                          if (target?.closest?.(".b3-menu__action")) {
                              ev.preventDefault();
                              ev.stopPropagation();
                              ctx.closeExplorerTab(tab.id);
                              menu.close();
                              return;
                          }
                          ev.preventDefault();
                          ev.stopPropagation();
                          ctx.activateExplorerTab(tab.id);
                          menu.close();
                      });
                  }
                : undefined,
            click: canClose ? undefined : () => ctx.activateExplorerTab(tab.id),
        });
    }

    hydrateMissingDocIcons(ctx, missingDocIds);
    const rect = anchor.getBoundingClientRect();
    menu.open({
        x: rect.left,
        y: rect.bottom + 4,
        w: rect.width,
        h: rect.height,
    });
}

function getTabIconDescriptor(
    ctx: ExplorerContext,
    tab: ExplorerTabState,
    missingDocIds: string[],
): {key: string; build: () => HTMLElement | SVGSVGElement} {
    const loc = tab.location;
    if (loc.kind === "notebook") {
        const nb = ctx.notebooks.find((item) => item.id === loc.notebookId);
        const defaultKind: FileTreeDefaultIconKind = nb?.closed && nb?.encrypted ? "lock" : "notebook";
        const iconVal = nb?.icon ?? "";
        return {
            key: `nb:${loc.notebookId}:${iconVal}:${defaultKind}`,
            build: () =>
                renderFileTreeIconElement(
                    ctx.doc,
                    nb?.icon,
                    defaultKind,
                    "de-tabbar__node-icon",
                    loc.notebookId,
                ),
        };
    }
    if (loc.kind === "doc") {
        if (!ctx.docIconCache.has(loc.docId) && !ctx.pendingDocIconIds.has(loc.docId)) {
            missingDocIds.push(loc.docId);
        }
        const icon = ctx.docIconCache.get(loc.docId);
        const defaultKind: FileTreeDefaultIconKind = tab.loaded && tab.entries.length === 0 ? "file" : "folder";
        return {
            key: `doc:${loc.docId}:${icon ?? ""}:${defaultKind}`,
            build: () =>
                renderFileTreeIconElement(
                    ctx.doc,
                    icon,
                    defaultKind,
                    "de-tabbar__node-icon",
                    loc.docId,
                ),
        };
    }
    const svgId = getLocationIcon(loc);
    return {
        key: `loc:${svgId}`,
        build: () => createSvgIcon(ctx.doc, svgId, "de-tabbar__icon"),
    };
}

function scrollTabIntoStrip(tabsStrip: HTMLElement, activeTabEl: HTMLElement | null): void {
    if (!activeTabEl || tabsStrip.clientWidth <= 0) {
        return;
    }
    const tabLeft = activeTabEl.offsetLeft;
    const tabRight = tabLeft + activeTabEl.offsetWidth;
    const viewLeft = tabsStrip.scrollLeft;
    const viewRight = viewLeft + tabsStrip.clientWidth;
    if (tabLeft < viewLeft) {
        tabsStrip.scrollLeft = tabLeft;
    } else if (tabRight > viewRight) {
        tabsStrip.scrollLeft = Math.max(0, tabRight - tabsStrip.clientWidth);
    }
}

function patchTabBarInPlace(
    ctx: ExplorerContext,
    showTabs: boolean,
    isNativeWindow: boolean,
    renderCustomWindowButtons: boolean,
): boolean {
    const tabsStrip = ctx.tabbarEl.querySelector<HTMLElement>(":scope > .de-tabbar__strip");
    if (!tabsStrip) {
        return false;
    }
    if (showTabs) {
        const existingTabs = Array.from(tabsStrip.querySelectorAll<HTMLElement>(":scope > .de-tabbar__tab[data-tab-id]"));
        if (existingTabs.length !== ctx.tabs.length) {
            return false;
        }
        const missingDocIds: string[] = [];
        let activeTabEl: HTMLElement | null = null;
        for (let i = 0; i < ctx.tabs.length; i++) {
            const tab = ctx.tabs[i];
            const tabEl = existingTabs[i];
            if (tabEl.dataset.tabId !== tab.id) {
                return false;
            }
            const isActive = tab.id === ctx.activeTabId;
            tabEl.classList.toggle("de-tabbar__tab--active", isActive);
            tabEl.setAttribute("aria-selected", String(isActive));
            const nextTitle = ctx.getTabTitle(tab);
            if (tabEl.title !== nextTitle) {
                tabEl.title = nextTitle;
            }
            const titleEl = tabEl.querySelector<HTMLElement>(".de-tabbar__title");
            if (titleEl && titleEl.textContent !== nextTitle) {
                titleEl.textContent = nextTitle;
            }
            const iconDesc = getTabIconDescriptor(ctx, tab, missingDocIds);
            if (tabEl.dataset.iconKey !== iconDesc.key) {
                const oldIcon = tabEl.firstElementChild;
                const nextIcon = iconDesc.build();
                if (oldIcon && oldIcon !== titleEl) {
                    oldIcon.replaceWith(nextIcon);
                } else {
                    tabEl.prepend(nextIcon);
                }
                tabEl.dataset.iconKey = iconDesc.key;
            }
            if (isActive) {
                activeTabEl = tabEl;
            }
        }
        hydrateMissingDocIcons(ctx, missingDocIds);
        scrollTabIntoStrip(tabsStrip, activeTabEl);
    }

    if (isNativeWindow && ctx.onToggleAlwaysOnTop) {
        const pinBtn = ctx.tabbarEl.querySelector<HTMLButtonElement>(".de-tabbar__win-btn--pin");
        if (pinBtn) {
            const pinned = ctx.isAlwaysOnTop?.() ?? false;
            const pinLabel = ctx.t(pinned ? "unpinWindow" : "pinWindow");
            pinBtn.classList.toggle("de-tabbar__win-btn--active", pinned);
            pinBtn.title = pinLabel;
            pinBtn.setAttribute("aria-label", pinLabel);
            pinBtn.replaceChildren(createSvgIcon(ctx.doc, pinned ? "iconUnpin" : "iconPin", "de-tabbar__win-icon"));
        }
    }

    if (renderCustomWindowButtons) {
        const maxBtn = ctx.tabbarEl.querySelector<HTMLButtonElement>(".de-tabbar__win-btn--max");
        if (maxBtn) {
            const maximized = ctx.isMaximized?.() ?? false;
            const maxLabel = ctx.t(maximized ? "restoreWindow" : "maximize");
            maxBtn.title = maxLabel;
            maxBtn.setAttribute("aria-label", maxLabel);
            maxBtn.replaceChildren(
                createSvgIcon(
                    ctx.doc,
                    maximized ? "iconFullscreenExit" : "iconMax",
                    maximized ? "de-tabbar__win-icon" : "de-tabbar__win-icon de-tabbar__win-icon--max",
                ),
            );
        }
    }

    return true;
}

export function hydrateMissingDocIcons(ctx: ExplorerContext, docIds: string[]): void {
    const unique = [...new Set(docIds.filter((id) => !ctx.pendingDocIconIds.has(id) && !ctx.docIconCache.has(id)))];
    if (unique.length === 0) {
        return;
    }
    for (const id of unique) {
        ctx.pendingDocIconIds.add(id);
    }
    void api
        .getDocIcons(unique)
        .then((icons) => {
            if (ctx.destroyed) {
                return;
            }
            let updated = false;
            const updatedIds = new Set<string>();
            for (const id of unique) {
                ctx.pendingDocIconIds.delete(id);
                const nextIcon = icons.get(id) ?? "";
                if (ctx.docIconCache.get(id) !== nextIcon) {
                    ctx.docIconCache.set(id, nextIcon);
                    if (nextIcon) {
                        updated = true;
                        updatedIds.add(id);
                    }
                }
            }
            if (updated) {
                ctx.renderTabBar();
                const activeTab = ctx.getActiveTab();
                if (activeTab.location.kind === "doc" && updatedIds.has(activeTab.location.docId)) {
                    const parentBar = ctx.mainEl.querySelector<HTMLElement>(".de-parent-bar");
                    if (parentBar && parentBar.dataset.docId === activeTab.location.docId) {
                        const existingIcon = parentBar.querySelector<HTMLElement>(".de-parent-bar__icon");
                        if (existingIcon) {
                            const defaultKind: FileTreeDefaultIconKind =
                                activeTab.loaded && activeTab.entries.length === 0 ? "file" : "folder";
                            existingIcon.replaceWith(
                                renderFileTreeIconElement(
                                    ctx.doc,
                                    ctx.docIconCache.get(activeTab.location.docId),
                                    defaultKind,
                                    "de-parent-bar__icon",
                                    activeTab.location.docId,
                                ),
                            );
                        }
                    }
                }
            }
        })
        .catch(() => {
            for (const id of unique) {
                ctx.pendingDocIconIds.delete(id);
            }
        });
}

export function getTabTitle(ctx: ExplorerContext, tab: ExplorerTabState): string {
    return getLocationLabel(tab.location, {
        home: ctx.t("home"),
        workspace: ctx.t("workspace"),
        searchPrefix: ctx.t("searchPrefix"),
    });
}

export function renderTabBar(ctx: ExplorerContext): void {
    if (ctx.mode === "tab") {
        delete ctx.tabbarEl.dataset.structureKey;
        ctx.tabbarEl.classList.add("fn__none");
        ctx.tabbarEl.classList.remove(
            "de-tabbar--native",
            "de-tabbar--native-overlay",
            "de-tabbar--native-mac",
            "de-tabbar--native-custom",
        );
        ctx.tabbarEl.replaceChildren();
        return;
    }
    const isNativeWindow = ctx.mode === "window";
    const nativeMode = isNativeWindow ? ctx.nativeTitleBarMode : "none";
    const showTabs = ctx.settings.showTabBar;
    const renderCustomWindowButtons = !isNativeWindow || nativeMode === "custom";
    const structureKey = JSON.stringify({
        mode: ctx.mode,
        nativeMode,
        showTabs,
        tabIds: showTabs ? ctx.tabs.map((t) => t.id) : [],
        hasPin: Boolean(isNativeWindow && ctx.onToggleAlwaysOnTop),
        renderCustomWindowButtons,
        hasMin: Boolean(isNativeWindow && ctx.onMinimizeWindow),
    });

    // 标签结构未变化时原位增量更新，避免新建/加载过程中重建 DOM 打断入场与 FLIP 动画导致标签栏跳动
    if (
        !ctx.lastAddedTabId
        && ctx.tabbarEl.dataset.structureKey === structureKey
        && patchTabBarInPlace(ctx, showTabs, isNativeWindow, renderCustomWindowButtons)
    ) {
        return;
    }
    ctx.tabbarEl.dataset.structureKey = structureKey;

    ctx.tabbarEl.classList.remove(
        "fn__none",
        "de-tabbar--native",
        "de-tabbar--native-overlay",
        "de-tabbar--native-mac",
        "de-tabbar--native-custom",
    );
    if (isNativeWindow) {
        ctx.tabbarEl.classList.add("de-tabbar--native", `de-tabbar--native-${nativeMode}`);
    }

    const animateTabs = showTabs && !prefersReducedMotion(ctx.doc);
    const prevTabSnapshots = new Map<string, TabRectSnapshot>();
    let prevAddLeft: number | null = null;
    let prevMoreLeft: number | null = null;
    const preservedGhosts: HTMLElement[] = [];

    if (animateTabs) {
        for (const ghost of Array.from(ctx.tabbarEl.querySelectorAll<HTMLElement>(":scope > .de-tabbar__tab-ghost"))) {
            preservedGhosts.push(ghost);
        }
        for (const existingTab of Array.from(ctx.tabbarEl.querySelectorAll<HTMLElement>(".de-tabbar__tab[data-tab-id]"))) {
            const tabId = existingTab.dataset.tabId;
            if (!tabId) {
                continue;
            }
            const rect = existingTab.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                prevTabSnapshots.set(tabId, {
                    rect,
                    clone: existingTab.cloneNode(true) as HTMLElement,
                });
            }
        }
        const prevAddEl = ctx.tabbarEl.querySelector<HTMLElement>(".de-tabbar__add");
        const prevAddRect = prevAddEl?.getBoundingClientRect();
        if (prevAddRect && prevAddRect.width > 0) {
            prevAddLeft = prevAddRect.left;
        }
        const prevMoreEl = ctx.tabbarEl.querySelector<HTMLElement>(".de-tabbar__more");
        const prevMoreRect = prevMoreEl?.getBoundingClientRect();
        if (prevMoreRect && prevMoreRect.width > 0) {
            prevMoreLeft = prevMoreRect.left;
        }
    }

    const prevStripScrollLeft = ctx.tabbarEl.querySelector<HTMLElement>(".de-tabbar__strip")?.scrollLeft ?? 0;
    ctx.tabbarEl.replaceChildren();

    const tabsStrip = ctx.doc.createElement("div");
    tabsStrip.className = "de-tabbar__strip";
    if (showTabs) {
        tabsStrip.setAttribute("role", "tablist");
    }
    let addBtn: HTMLButtonElement | null = null;
    let moreBtn: HTMLButtonElement | null = null;
    let activeTabEl: HTMLElement | null = null;
    const nextTabElements = new Map<string, HTMLElement>();

    if (showTabs) {
        const enteringTabId = ctx.lastAddedTabId;
        ctx.lastAddedTabId = null;

        const missingDocIds: string[] = [];
        for (const tab of ctx.tabs) {
            const isActive = tab.id === ctx.activeTabId;
            const isEntering = enteringTabId === tab.id;
            const tabEl = ctx.doc.createElement("div");
            tabEl.className = `de-tabbar__tab${isActive ? " de-tabbar__tab--active" : ""}${isEntering ? " de-tabbar__tab--enter" : ""}`;
            if (isEntering) {
                tabEl.addEventListener("animationend", () => {
                    tabEl.classList.remove("de-tabbar__tab--enter");
                }, {once: true});
            }
            tabEl.setAttribute("role", "tab");
            tabEl.setAttribute("aria-selected", String(isActive));
            tabEl.dataset.tabId = tab.id;
            tabEl.title = ctx.getTabTitle(tab);
            if (isActive) {
                activeTabEl = tabEl;
            }
            nextTabElements.set(tab.id, tabEl);

            const iconDesc = getTabIconDescriptor(ctx, tab, missingDocIds);
            tabEl.dataset.iconKey = iconDesc.key;
            const iconEl = iconDesc.build();
            const titleEl = ctx.doc.createElement("span");
            titleEl.className = "de-tabbar__title";
            titleEl.textContent = ctx.getTabTitle(tab);

            tabEl.append(iconEl, titleEl);

            if (ctx.tabs.length > 1) {
                const closeBtn = ctx.doc.createElement("button");
                closeBtn.type = "button";
                closeBtn.className = "de-tabbar__close";
                closeBtn.title = ctx.t("closeTab");
                closeBtn.setAttribute("aria-label", ctx.t("closeTab"));
                closeBtn.appendChild(createSvgIcon(ctx.doc, "iconClose", "de-tabbar__close-icon"));
                closeBtn.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    ctx.closeExplorerTab(tab.id);
                });
                tabEl.appendChild(closeBtn);
            }

            tabEl.addEventListener("click", () => {
                ctx.activateExplorerTab(tab.id);
            });
            tabEl.addEventListener("auxclick", (ev) => {
                if (ev.button === 1 && ctx.tabs.length > 1) {
                    ev.preventDefault();
                    ctx.closeExplorerTab(tab.id);
                }
            });
            tabEl.addEventListener("contextmenu", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                openSingleTabContextMenu(ctx, tab, {x: ev.clientX, y: ev.clientY});
            });

            tabsStrip.appendChild(tabEl);
        }
        ctx.lastAddedTabId = null;

        addBtn = ctx.doc.createElement("button");
        addBtn.type = "button";
        addBtn.className = "de-tabbar__add";
        addBtn.title = ctx.t("newTab");
        addBtn.setAttribute("aria-label", ctx.t("newTab"));
        addBtn.appendChild(createSvgIcon(ctx.doc, "iconAdd", "de-tabbar__add-icon"));
        addBtn.addEventListener("click", () => {
            ctx.openNewExplorerTab(ctx.getDefaultLocation());
        });

        moreBtn = ctx.doc.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "de-tabbar__more";
        moreBtn.title = ctx.t("switchTab");
        moreBtn.setAttribute("aria-label", ctx.t("switchTab"));
        moreBtn.appendChild(createSvgIcon(ctx.doc, "iconDown", "de-tabbar__more-icon"));
        moreBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            openTabListMenu(ctx, moreBtn!);
        });
        tabsStrip.addEventListener(
            "wheel",
            (ev) => {
                if (tabsStrip.scrollWidth <= tabsStrip.clientWidth) {
                    return;
                }
                const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
                if (delta !== 0) {
                    ev.preventDefault();
                    tabsStrip.scrollLeft += delta;
                }
            },
            {passive: false},
        );
        hydrateMissingDocIcons(ctx, missingDocIds);
    } else {
        const titleLabel = ctx.doc.createElement("div");
        titleLabel.className = "de-tabbar__window-title";
        titleLabel.appendChild(createSvgIcon(ctx.doc, "iconFolder", "de-tabbar__icon"));
        const text = ctx.doc.createElement("span");
        text.textContent = ctx.t("pluginTitle");
        titleLabel.appendChild(text);
        tabsStrip.appendChild(titleLabel);
    }

    ctx.tabbarEl.appendChild(tabsStrip);
    if (prevStripScrollLeft > 0) {
        tabsStrip.scrollLeft = prevStripScrollLeft;
    }
    if (addBtn) {
        ctx.tabbarEl.appendChild(addBtn);
    }
    if (moreBtn) {
        ctx.tabbarEl.appendChild(moreBtn);
    }

    // 弹性空白拖动手柄：浮窗模式使用思源 resize__move，独立原生窗口使用 -webkit-app-region: drag
    const dragSpacer = ctx.doc.createElement("div");
    dragSpacer.className = isNativeWindow ? "de-tabbar__drag de-tabbar__drag--native" : "de-tabbar__drag resize__move";
    if (!isNativeWindow) {
        dragSpacer.addEventListener("dblclick", () => {
            ctx.onToggleMaximize?.();
            ctx.renderTabBar();
        });
    }
    dragSpacer.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openTabBarBlankContextMenu(ctx, {x: ev.clientX, y: ev.clientY});
    });
    tabsStrip.addEventListener("contextmenu", (ev) => {
        if ((ev.target as HTMLElement | null)?.closest(".de-tabbar__tab")) {
            return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        openTabBarBlankContextMenu(ctx, {x: ev.clientX, y: ev.clientY});
    });
    ctx.tabbarEl.appendChild(dragSpacer);

    const controls = ctx.doc.createElement("div");
    controls.className = "de-tabbar__controls";

    if (isNativeWindow && ctx.onToggleAlwaysOnTop) {
        const pinned = ctx.isAlwaysOnTop?.() ?? false;
        const pinBtn = ctx.doc.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = `de-tabbar__win-btn de-tabbar__win-btn--pin${pinned ? " de-tabbar__win-btn--active" : ""}`;
        const pinLabel = ctx.t(pinned ? "unpinWindow" : "pinWindow");
        pinBtn.title = pinLabel;
        pinBtn.setAttribute("aria-label", pinLabel);
        pinBtn.appendChild(createSvgIcon(ctx.doc, pinned ? "iconUnpin" : "iconPin", "de-tabbar__win-icon"));
        pinBtn.addEventListener("click", () => {
            ctx.onToggleAlwaysOnTop?.();
            ctx.renderTabBar();
        });
        controls.appendChild(pinBtn);
    }

    if (renderCustomWindowButtons) {
        if (isNativeWindow && ctx.onMinimizeWindow) {
            const minBtn = ctx.doc.createElement("button");
            minBtn.type = "button";
            minBtn.className = "de-tabbar__win-btn";
            minBtn.title = ctx.t("minimizeWindow");
            minBtn.setAttribute("aria-label", ctx.t("minimizeWindow"));
            minBtn.appendChild(createSvgIcon(ctx.doc, "iconMin", "de-tabbar__win-icon"));
            minBtn.addEventListener("click", () => {
                ctx.onMinimizeWindow?.();
            });
            controls.appendChild(minBtn);
        }

        const maxBtn = ctx.doc.createElement("button");
        maxBtn.type = "button";
        maxBtn.className = "de-tabbar__win-btn de-tabbar__win-btn--max";
        const maximized = ctx.isMaximized?.() ?? false;
        const maxLabel = ctx.t(maximized ? "restoreWindow" : "maximize");
        maxBtn.title = maxLabel;
        maxBtn.setAttribute("aria-label", maxLabel);
        maxBtn.appendChild(
            createSvgIcon(
                ctx.doc,
                maximized ? "iconFullscreenExit" : "iconMax",
                maximized ? "de-tabbar__win-icon" : "de-tabbar__win-icon de-tabbar__win-icon--max",
            ),
        );
        maxBtn.addEventListener("click", () => {
            ctx.onToggleMaximize?.();
            ctx.renderTabBar();
        });

        const closeWinBtn = ctx.doc.createElement("button");
        closeWinBtn.type = "button";
        closeWinBtn.className = "de-tabbar__win-btn de-tabbar__win-btn--close";
        closeWinBtn.title = ctx.t("closeWindow");
        closeWinBtn.setAttribute("aria-label", ctx.t("closeWindow"));
        closeWinBtn.appendChild(createSvgIcon(ctx.doc, "iconClose", "de-tabbar__win-icon"));
        closeWinBtn.addEventListener("click", () => {
            ctx.onRequestClose?.();
        });

        controls.append(maxBtn, closeWinBtn);
    }

    if (controls.childElementCount > 0) {
        ctx.tabbarEl.appendChild(controls);
    }

    if (isNativeWindow && nativeMode === "overlay") {
        const overlaySpacer = ctx.doc.createElement("div");
        overlaySpacer.className = "de-tabbar__overlay-spacer";
        ctx.tabbarEl.appendChild(overlaySpacer);
    }

    scrollTabIntoStrip(tabsStrip, activeTabEl);

    if (animateTabs && prevTabSnapshots.size > 0) {
        for (const ghost of preservedGhosts) {
            ctx.tabbarEl.appendChild(ghost);
        }

        const tabbarRect = ctx.tabbarEl.getBoundingClientRect();
        for (const [tabId, snap] of prevTabSnapshots) {
            if (nextTabElements.has(tabId)) {
                continue;
            }
            const ghost = snap.clone;
            ghost.classList.remove("de-tabbar__tab--enter", "de-tabbar__tab--active");
            ghost.classList.add("de-tabbar__tab-ghost");
            ghost.removeAttribute("data-tab-id");
            ghost.style.left = `${snap.rect.left - tabbarRect.left}px`;
            ghost.style.top = `${snap.rect.top - tabbarRect.top}px`;
            ghost.style.width = `${snap.rect.width}px`;
            ghost.style.height = `${snap.rect.height}px`;
            ctx.tabbarEl.appendChild(ghost);

            const removeGhost = (): void => {
                ghost.remove();
            };
            ghost.addEventListener("animationend", removeGhost, {once: true});
            const win = ctx.doc.defaultView ?? window;
            win.setTimeout(removeGhost, TAB_EXIT_FALLBACK_MS);
        }

        for (const [tabId, nextEl] of nextTabElements) {
            const snap = prevTabSnapshots.get(tabId);
            if (!snap) {
                continue;
            }
            const nextRect = nextEl.getBoundingClientRect();
            if (nextRect.width > 0) {
                animateTranslateX(nextEl, snap.rect.left - nextRect.left);
            }
        }

        if (addBtn && prevAddLeft !== null) {
            const nextAddRect = addBtn.getBoundingClientRect();
            if (nextAddRect.width > 0) {
                animateTranslateX(addBtn, prevAddLeft - nextAddRect.left);
            }
        }
        if (moreBtn && prevMoreLeft !== null) {
            const nextMoreRect = moreBtn.getBoundingClientRect();
            if (nextMoreRect.width > 0) {
                animateTranslateX(moreBtn, prevMoreLeft - nextMoreRect.left);
            }
        }
    }
}

export function openNewExplorerTab(ctx: ExplorerContext, location: ExplorerLocation): void {
    if (ctx.mode === "tab" && ctx.onOpenInNewWorkspaceTab) {
        ctx.onOpenInNewWorkspaceTab(location);
        return;
    }
    ctx.addressNavSeq += 1;
    ctx.cancelSearchDebounce();
    const nextTab = ctx.createTabState(location);
    ctx.tabs.push(nextTab);
    ctx.activeTabId = nextTab.id;
    ctx.lastAddedTabId = nextTab.id;
    ctx.pendingContentTransition = "tab";
    ctx.editingAddress = false;
    ctx.editingAddressDraft = null;
    ctx.renamingId = null;
    ctx.emitStateChange();
    void ctx.loadTabContent(nextTab);
}

export function activateExplorerTab(ctx: ExplorerContext, tabId: string): void {
    if (ctx.activeTabId === tabId) {
        return;
    }
    ctx.addressNavSeq += 1;
    closeAllTrackedMenus();
    ctx.cancelSearchDebounce();
    ctx.activeTabId = tabId;
    ctx.pendingContentTransition = "tab";
    ctx.editingAddress = false;
    ctx.editingAddressDraft = null;
    ctx.renamingId = null;
    const activeTab = ctx.getActiveTab();
    ctx.syncOuterTabTitle();
    if (!activeTab.loaded && !activeTab.loading) {
        ctx.emitStateChange();
        void ctx.loadTabContent(activeTab);
        return;
    }
    ctx.renderAll();
    ctx.emitStateChange();
    void ctx.refreshDetailsForSelection();
}

export function closeExplorerTab(ctx: ExplorerContext, tabId: string): void {
    if (ctx.tabs.length <= 1) {
        return;
    }
    const idx = ctx.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) {
        return;
    }
    recordClosedTabLocation(ctx, ctx.tabs[idx].location);
    ctx.cleanupTabState(tabId);
    ctx.cancelSearchDebounce();
    ctx.tabs.splice(idx, 1);
    const switched = ctx.activeTabId === tabId;
    const nextActiveId = switched
        ? ctx.tabs[Math.min(idx, ctx.tabs.length - 1)].id
        : ctx.activeTabId;
    finalizeTabMutation(ctx, nextActiveId, switched);
}
