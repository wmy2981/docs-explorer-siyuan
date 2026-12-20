import * as api from "../../api/siyuanApi";
import {isSameLocation} from "../../state/explorerLogic";
import type {ExpandedDocNodeRef, ExplorerEntry, ExplorerLocation, NotebookSummary} from "../../types";
import {
    createSvgIcon,
    getSiYuanIconConfigSig,
    renderFileTreeIconElement,
    type FileTreeDefaultIconKind,
} from "../../utils/format";
import {logger} from "../../utils/logger";
import {showEntryContextMenu} from "../contextMenu";
import type {ExplorerContext} from "./context";
import type {NavTreeNodeState} from "./types";

export async function restoreExpandedNavNodes(ctx: ExplorerContext): Promise<void> {
    const epoch = ctx.navTreeEpoch;
    const nextState = new Map<string, NavTreeNodeState>();
    const nbTasks = [...ctx.expandedNotebookIds].map(async (nbId) => {
        const nb = ctx.notebooks.find((n) => n.id === nbId);
        if (!nb || nb.closed) {
            ctx.expandedNotebookIds.delete(nbId);
            return;
        }
        try {
            const res = await api.listDocsByPath(nb.id, nb.name, "/", ctx.settings.showHiddenDocs);
            if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
                return;
            }
            nextState.set(`nb:${nb.id}`, {
                expanded: true,
                loading: false,
                children: res.entries,
            });
        } catch {
            if (!ctx.destroyed && epoch === ctx.navTreeEpoch) {
                ctx.expandedNotebookIds.delete(nbId);
            }
        }
    });

    const docNodes = [...ctx.pendingExpandedDocNodes];
    ctx.pendingExpandedDocNodes = [];
    const docTasks = docNodes.map(async (node) => {
        const nb = ctx.notebooks.find((n) => n.id === node.notebookId);
        if (!nb || nb.closed) {
            return;
        }
        try {
            const res = await api.listDocsByPath(
                nb.id,
                nb.name,
                node.path,
                ctx.settings.showHiddenDocs,
            );
            if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
                return;
            }
            nextState.set(`doc:${node.id}`, {
                expanded: true,
                loading: false,
                children: res.entries,
                meta: {
                    id: node.id,
                    notebookId: nb.id,
                    notebookName: nb.name,
                    path: node.path,
                },
            });
        } catch {
            // 已删除或失效节点静默跳过
        }
    });

    await Promise.allSettled([...nbTasks, ...docTasks]);
    if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
        return;
    }
    ctx.navTreeState = nextState;
}

function buildNavPaneRenderSig(ctx: ExplorerContext, activeLocKey: string): string {
    const pinned = ctx.settings.pinnedItems.map((p) => `${p.kind}:${p.id}:${p.name}:${p.icon}:${p.path}`);
    const notebooks = ctx.notebooks.map(
        (n) => `${n.id}:${n.name}:${n.icon}:${n.closed ? 1 : 0}:${n.encrypted ? 1 : 0}:${n.sort}`,
    );
    const expandedNb = [...ctx.expandedNotebookIds].sort();
    const treeEntries: string[] = [];
    for (const [key, state] of ctx.navTreeState.entries()) {
        if (!state.expanded) {
            continue;
        }
        const childrenSig = (state.children ?? [])
            .map((c) => `${c.id}:${c.name}:${c.icon}:${c.path}:${c.subFileCount}`)
            .join(",");
        treeEntries.push(`${key}:${state.loading ? 1 : 0}:${childrenSig}`);
    }
    treeEntries.sort();
    return JSON.stringify({
        activeLocKey,
        workspaceExpanded: ctx.workspaceExpanded,
        iconSig: getSiYuanIconConfigSig(ctx.doc),
        pinned,
        notebooks,
        expandedNb,
        treeEntries,
    });
}

export function renderNavPane(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const activeLocKey = JSON.stringify(tab.location);
    const renderSig = buildNavPaneRenderSig(ctx, activeLocKey);
    if (
        !ctx.lastExpandedNavKey
        && ctx.navPaneEl.childElementCount > 0
        && ctx.navPaneEl.dataset.renderSig === renderSig
    ) {
        return;
    }
    const animateActive = ctx.navPaneEl.dataset.activeLocKey !== activeLocKey;
    ctx.navPaneEl.dataset.renderSig = renderSig;
    ctx.navPaneEl.dataset.activeLocKey = activeLocKey;

    const prevScrollTop = ctx.navPaneEl.scrollTop;
    ctx.navPaneEl.setAttribute("role", "tree");
    ctx.navPaneEl.replaceChildren();

    // 主页入口
    const homeGroup = ctx.doc.createElement("div");
    homeGroup.className = "de-nav__section";
    homeGroup.appendChild(
        createNavRow(ctx, {
            label: ctx.t("home"),
            icon: "iconStar",
            isActive: tab.location.kind === "home",
            animateActive,
            depth: 0,
            onClick: () => void ctx.navigateTo({kind: "home"}),
        }),
    );
    ctx.navPaneEl.appendChild(homeGroup);

    // 快速访问固定项
    if (ctx.settings.pinnedItems.length > 0) {
        const qaSection = ctx.doc.createElement("div");
        qaSection.className = "de-nav__section";

        const qaTitle = ctx.doc.createElement("div");
        qaTitle.className = "de-nav__heading";
        qaTitle.textContent = ctx.t("quickAccess");
        qaSection.appendChild(qaTitle);

        for (const pin of ctx.settings.pinnedItems) {
            const nb = ctx.notebooks.find((n) => n.id === pin.notebookId);
            const loc: ExplorerLocation =
                pin.kind === "notebook"
                    ? {kind: "notebook", notebookId: pin.notebookId, notebookName: nb?.name || pin.notebookName}
                    : {
                        kind: "doc",
                        notebookId: pin.notebookId,
                        notebookName: nb?.name || pin.notebookName,
                        docId: pin.id,
                        docPath: pin.path,
                        docName: pin.name,
                        hPath: pin.hPath,
                    };
            const entry: ExplorerEntry = {
                id: pin.id,
                kind: pin.kind,
                notebookId: pin.notebookId,
                notebookName: nb?.name || pin.notebookName,
                name: pin.kind === "notebook" ? nb?.name || pin.name : pin.name,
                path: pin.path,
                hPath: pin.hPath,
                icon: pin.kind === "notebook" ? nb?.icon || pin.icon : pin.icon,
                subFileCount: 0,
                size: 0,
                hSize: "",
                mtime: 0,
                ctime: 0,
                hMtime: "",
                hCtime: "",
                sort: 0,
                alias: "",
                memo: "",
                bookmark: "",
                tags: [],
                closed: pin.kind === "notebook" ? nb?.closed : false,
                encrypted: Boolean(nb?.encrypted),
            };
            qaSection.appendChild(
                createNavRow(ctx, {
                    label: entry.name,
                    customIcon: entry.icon,
                    targetId: entry.id,
                    defaultKind: pin.kind === "notebook" ? (nb?.closed && nb?.encrypted ? "lock" : "notebook") : "folder",
                    icon: pin.kind === "notebook" ? "iconNotebook" : "iconFolder",
                    isActive: isSameLocation(tab.location, loc),
                    animateActive,
                    depth: 0,
                    dropTarget: pin.kind === "notebook" && nb?.closed
                        ? undefined
                        : {notebookId: pin.notebookId, docPath: pin.path, docId: pin.id, kind: pin.kind},
                    contextEntry: entry,
                    onClick: () => void ctx.navigateTo(loc),
                    onMiddleClick: () => ctx.openNewExplorerTab(loc),
                    onContextMenu: (ev) => {
                        showEntryContextMenu(
                            ctx.doc,
                            {x: ev.clientX, y: ev.clientY},
                            [entry],
                            ctx.buildContextMenuActions(),
                        );
                    },
                }),
            );
        }
        ctx.navPaneEl.appendChild(qaSection);
    }

    // 此工作空间（全部笔记本 + 懒加载文档树）
    const wsSection = ctx.doc.createElement("div");
    wsSection.className = "de-nav__section";

    wsSection.appendChild(
        createNavRow(ctx, {
            label: ctx.t("thisWorkspace"),
            icon: "iconWorkspace",
            isActive: tab.location.kind === "workspace",
            animateActive,
            depth: 0,
            hasExpander: ctx.notebooks.length > 0,
            expanded: ctx.workspaceExpanded,
            onToggleExpand: () => {
                ctx.workspaceExpanded = !ctx.workspaceExpanded;
                if (ctx.workspaceExpanded) {
                    ctx.lastExpandedNavKey = "workspace";
                }
                ctx.renderNavPane();
                ctx.emitStateChange();
            },
            onClick: () => void ctx.navigateTo({kind: "workspace"}),
            onMiddleClick: () => ctx.openNewExplorerTab({kind: "workspace"}),
        }),
    );

    if (ctx.workspaceExpanded) {
        const wsChildren = ctx.doc.createElement("div");
        const wsEntering = ctx.lastExpandedNavKey === "workspace";
        wsChildren.className = `de-nav__children${wsEntering ? " de-nav__children--enter" : ""}`;
        if (wsEntering) {
            ctx.lastExpandedNavKey = null;
        }
        for (const nb of ctx.notebooks) {
            const expanded = ctx.expandedNotebookIds.has(nb.id);
            const nbLoc: ExplorerLocation = {
                kind: "notebook",
                notebookId: nb.id,
                notebookName: nb.name,
            };
            const nbEntry = api.notebookToEntry(nb);
            const nbKey = `nb:${nb.id}`;
            const nbState = ctx.navTreeState.get(nbKey);

            wsChildren.appendChild(
                createNavRow(ctx, {
                    label: nb.closed ? `${nb.name}` : nb.name,
                    customIcon: nb.icon,
                    targetId: nb.id,
                    defaultKind: nb.closed && nb.encrypted ? "lock" : "notebook",
                    icon: "iconNotebook",
                    isActive: isSameLocation(tab.location, nbLoc),
                    animateActive,
                    depth: 1,
                    muted: nb.closed,
                    hasExpander: !nb.closed,
                    expanded,
                    dropTarget: nb.closed
                        ? undefined
                        : {notebookId: nb.id, docPath: "/", docId: nb.id, kind: "notebook"},
                    contextEntry: nbEntry,
                    onToggleExpand: () => void ctx.toggleNotebookNavNode(nb),
                    onClick: () => void ctx.navigateTo(nbLoc),
                    onMiddleClick: () => ctx.openNewExplorerTab(nbLoc),
                    onContextMenu: (ev) => {
                        showEntryContextMenu(
                            ctx.doc,
                            {x: ev.clientX, y: ev.clientY},
                            [nbEntry],
                            ctx.buildContextMenuActions(),
                        );
                    },
                }),
            );

            if (expanded && !nb.closed && nbState?.children) {
                appendNavDocChildren(ctx, wsChildren, nbKey, nbState.children, 2, animateActive);
            }
        }
        wsSection.appendChild(wsChildren);
    }

    ctx.navPaneEl.appendChild(wsSection);
    ctx.lastExpandedNavKey = null;
    ctx.navPaneEl.scrollTop = prevScrollTop;
}

function appendNavDocChildren(ctx: ExplorerContext, 
    parentEl: HTMLElement,
    parentKey: string,
    children: ExplorerEntry[],
    depth: number,
    animateActive: boolean,
): void {
    const tab = ctx.getActiveTab();
    const wrap = ctx.doc.createElement("div");
    const isEntering = ctx.lastExpandedNavKey === parentKey;
    wrap.className = `de-nav__children${isEntering ? " de-nav__children--enter" : ""}`;
    if (isEntering) {
        ctx.lastExpandedNavKey = null;
    }
    for (const child of children) {
        const nodeKey = `doc:${child.id}`;
        const state = ctx.navTreeState.get(nodeKey);
        const expanded = Boolean(state?.expanded);
        const loc: ExplorerLocation = {
            kind: "doc",
            notebookId: child.notebookId,
            notebookName: child.notebookName,
            docId: child.id,
            docPath: child.path,
            docName: child.name,
            hPath: child.hPath,
        };

        wrap.appendChild(
            createNavRow(ctx, {
                label: child.name,
                customIcon: child.icon,
                targetId: child.id,
                defaultKind: child.subFileCount > 0 ? "folder" : "file",
                icon: child.subFileCount > 0 ? "iconFileText" : "iconFile",
                isActive: isSameLocation(tab.location, loc),
                animateActive,
                depth,
                hasExpander: child.subFileCount > 0,
                expanded,
                dropTarget: {
                    notebookId: child.notebookId,
                    docPath: child.path,
                    docId: child.id,
                    kind: "doc",
                },
                contextEntry: child,
                onToggleExpand: () => void ctx.toggleDocNavNode(child),
                onClick: () => void ctx.navigateTo(loc),
                onMiddleClick: () => ctx.openNewExplorerTab(loc),
                onContextMenu: (ev) => {
                    showEntryContextMenu(
                        ctx.doc,
                        {x: ev.clientX, y: ev.clientY},
                        [child],
                        ctx.buildContextMenuActions(),
                    );
                },
            }),
        );

        if (expanded && state?.children) {
            appendNavDocChildren(ctx, wrap, nodeKey, state.children, depth + 1, animateActive);
        }
    }
    parentEl.appendChild(wrap);
}

function createNavRow(ctx: ExplorerContext, options: {
    label: string;
    icon: string;
    customIcon?: string;
    targetId?: string;
    defaultKind?: FileTreeDefaultIconKind;
    isActive: boolean;
    animateActive?: boolean;
    depth: number;
    muted?: boolean;
    hasExpander?: boolean;
    expanded?: boolean;
    dropTarget?: {notebookId: string; docPath: string; docId: string; kind: "notebook" | "doc"};
    contextEntry?: ExplorerEntry;
    onToggleExpand?: () => void;
    onClick: () => void;
    onMiddleClick?: () => void;
    onContextMenu?: (ev: MouseEvent) => void;
}): HTMLElement {
    const row = ctx.doc.createElement("div");
    const activeCls = options.isActive
        ? (options.animateActive ? " de-nav__row--active de-nav__row--active-enter" : " de-nav__row--active")
        : "";
    row.className = `de-nav__row${activeCls}${options.muted ? " is-muted" : ""}`;
    row.setAttribute("role", "treeitem");
    if (options.hasExpander) {
        row.setAttribute("aria-expanded", String(Boolean(options.expanded)));
    }
    if (options.isActive) {
        row.setAttribute("aria-current", "page");
    }
    row.style.paddingLeft = `${8 + options.depth * 14}px`;
    if (options.contextEntry) {
        row.dataset.navContext = "true";
        ctx.navRowEntries.set(row, options.contextEntry);
    }

    const expander = ctx.doc.createElement("span");
    expander.className = `de-nav__expander${options.expanded ? " is-expanded" : ""}`;
    if (options.hasExpander) {
        expander.appendChild(createSvgIcon(ctx.doc, "iconRight", "de-nav__expander-icon"));
        expander.addEventListener("click", (ev) => {
            ev.stopPropagation();
            options.onToggleExpand?.();
        });
    }
    row.appendChild(expander);

    if (options.defaultKind) {
        row.appendChild(
            renderFileTreeIconElement(
                ctx.doc,
                options.customIcon,
                options.defaultKind,
                "de-nav__icon",
                options.targetId,
            ),
        );
    } else {
        const iconWrap = ctx.doc.createElement("span");
        iconWrap.className = "de-nav__icon";
        iconWrap.appendChild(createSvgIcon(ctx.doc, options.icon, "de-item-icon__svg"));
        row.appendChild(iconWrap);
    }

    const labelEl = ctx.doc.createElement("span");
    labelEl.className = "de-nav__label";
    labelEl.textContent = options.label;
    row.appendChild(labelEl);

    row.addEventListener("click", options.onClick);
    if (options.onMiddleClick) {
        row.addEventListener("auxclick", (ev) => {
            if (ev.button === 1) {
                ev.preventDefault();
                options.onMiddleClick?.();
            }
        });
    }
    if (options.onContextMenu) {
        row.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            options.onContextMenu?.(ev);
        });
    }

    if (options.dropTarget) {
        const dt = options.dropTarget;
        ctx.bindDropTarget(row, dt.notebookId, dt.docPath, dt.docId);
    }

    return row;
}

export async function toggleNotebookNavNode(ctx: ExplorerContext, nb: NotebookSummary): Promise<void> {
    if (nb.closed) {
        return;
    }
    if (ctx.expandedNotebookIds.has(nb.id)) {
        ctx.expandedNotebookIds.delete(nb.id);
        ctx.renderNavPane();
        ctx.emitStateChange();
        return;
    }
    ctx.expandedNotebookIds.add(nb.id);
    ctx.emitStateChange();
    const key = `nb:${nb.id}`;
    ctx.lastExpandedNavKey = key;
    const existing = ctx.navTreeState.get(key);
    if (!existing || existing.children === null) {
        const epoch = ctx.navTreeEpoch;
        ctx.navTreeState.set(key, {expanded: true, loading: true, children: null});
        ctx.renderNavPane();
        try {
            const res = await api.listDocsByPath(nb.id, nb.name, "/", ctx.settings.showHiddenDocs);
            if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
                return;
            }
            ctx.navTreeState.set(key, {expanded: true, loading: false, children: res.entries});
            ctx.lastExpandedNavKey = key;
        } catch (error) {
            logger.warn("Nav notebook expand failed:", error);
            if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
                return;
            }
            ctx.navTreeState.set(key, {expanded: true, loading: false, children: []});
        }
    }
    if (!ctx.destroyed) {
        ctx.renderNavPane();
    }
}

export async function toggleDocNavNode(ctx: ExplorerContext, docEntry: ExplorerEntry): Promise<void> {
    const key = `doc:${docEntry.id}`;
    const current = ctx.navTreeState.get(key);
    const meta: ExpandedDocNodeRef = {
        id: docEntry.id,
        notebookId: docEntry.notebookId,
        notebookName: docEntry.notebookName,
        path: docEntry.path,
    };
    if (current?.expanded) {
        current.expanded = false;
        ctx.renderNavPane();
        ctx.emitStateChange();
        return;
    }
    const state: NavTreeNodeState = current ?? {expanded: true, loading: true, children: null, meta};
    state.expanded = true;
    state.meta = meta;
    ctx.navTreeState.set(key, state);
    ctx.lastExpandedNavKey = key;
    ctx.emitStateChange();
    if (state.children === null) {
        const epoch = ctx.navTreeEpoch;
        state.loading = true;
        ctx.renderNavPane();
        try {
            const res = await api.listDocsByPath(
                docEntry.notebookId,
                docEntry.notebookName,
                docEntry.path,
                ctx.settings.showHiddenDocs,
            );
            if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
                return;
            }
            state.children = res.entries;
            ctx.lastExpandedNavKey = key;
        } catch (error) {
            logger.warn("Nav doc expand failed:", error);
            if (ctx.destroyed || epoch !== ctx.navTreeEpoch) {
                return;
            }
            state.children = [];
        } finally {
            state.loading = false;
        }
    }
    if (!ctx.destroyed) {
        ctx.renderNavPane();
    }
}
