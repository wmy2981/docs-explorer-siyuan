import {getLocationIcon, getLocationLabel} from "../../state/explorerLogic";
import type {ExplorerLocation, ExplorerTabState} from "../../types";
import {createSvgIcon} from "../../utils/format";
import type {ExplorerContext} from "./context";

export function getTabTitle(ctx: ExplorerContext, tab: ExplorerTabState): string {
    return getLocationLabel(tab.location, {
        home: ctx.t("home"),
        workspace: ctx.t("workspace"),
        searchPrefix: ctx.t("searchPrefix"),
    });
}

export function renderTabBar(ctx: ExplorerContext): void {
    if (ctx.mode === "tab") {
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
    ctx.tabbarEl.replaceChildren();

    const tabsStrip = ctx.doc.createElement("div");
    tabsStrip.className = "de-tabbar__strip";

    if (showTabs) {
        for (const tab of ctx.tabs) {
            const isActive = tab.id === ctx.activeTabId;
            const isEntering = tab.id === ctx.lastAddedTabId;
            const tabEl = ctx.doc.createElement("div");
            tabEl.className = `de-tabbar__tab${isActive ? " de-tabbar__tab--active" : ""}${isEntering ? " de-tabbar__tab--enter" : ""}`;
            tabEl.title = ctx.getTabTitle(tab);

            const iconEl = createSvgIcon(ctx.doc, getLocationIcon(tab.location), "de-tabbar__icon");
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

            tabsStrip.appendChild(tabEl);
        }
        ctx.lastAddedTabId = null;

        const addBtn = ctx.doc.createElement("button");
        addBtn.type = "button";
        addBtn.className = "de-tabbar__add";
        addBtn.title = ctx.t("newTab");
        addBtn.setAttribute("aria-label", ctx.t("newTab"));
        addBtn.appendChild(createSvgIcon(ctx.doc, "iconAdd", "de-tabbar__add-icon"));
        addBtn.addEventListener("click", () => {
            ctx.openNewExplorerTab(ctx.getDefaultLocation());
        });
        tabsStrip.appendChild(addBtn);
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

    // 弹性空白拖动手柄：浮窗模式使用思源 resize__move，独立原生窗口使用 -webkit-app-region: drag
    const dragSpacer = ctx.doc.createElement("div");
    dragSpacer.className = isNativeWindow ? "de-tabbar__drag de-tabbar__drag--native" : "de-tabbar__drag resize__move";
    if (!isNativeWindow) {
        dragSpacer.addEventListener("dblclick", () => {
            ctx.onToggleMaximize?.();
            ctx.renderTabBar();
        });
    }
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

    const renderCustomWindowButtons = !isNativeWindow || nativeMode === "custom";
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
        maxBtn.className = "de-tabbar__win-btn";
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
}

export function openNewExplorerTab(ctx: ExplorerContext, location: ExplorerLocation): void {
    if (ctx.mode === "tab" && ctx.onOpenInNewWorkspaceTab) {
        ctx.onOpenInNewWorkspaceTab(location);
        return;
    }
    ctx.cancelSearchDebounce();
    const nextTab = ctx.createTabState(location);
    ctx.tabs.push(nextTab);
    ctx.activeTabId = nextTab.id;
    ctx.lastAddedTabId = nextTab.id;
    ctx.pendingContentTransition = "tab";
    ctx.editingAddress = false;
    ctx.editingAddressDraft = null;
    ctx.renamingId = null;
    ctx.renderAll();
    ctx.emitStateChange();
    void ctx.loadTabContent(nextTab);
}

export function activateExplorerTab(ctx: ExplorerContext, tabId: string): void {
    if (ctx.activeTabId === tabId) {
        return;
    }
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
    ctx.cancelSearchDebounce();
    ctx.tabs.splice(idx, 1);
    if (ctx.activeTabId === tabId) {
        const nextIdx = Math.min(idx, ctx.tabs.length - 1);
        ctx.activeTabId = ctx.tabs[nextIdx].id;
        ctx.pendingContentTransition = "tab";
    }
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
