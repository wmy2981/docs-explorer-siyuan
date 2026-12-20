import {showMessage} from "siyuan";
import {
    filterEntriesLocal,
    getEntrySelectionKey,
    groupEntries,
    sortEntries,
} from "../../state/explorerLogic";
import {DETAIL_COLUMN_LIMITS, clampDetailColumnWidth} from "../../state/settings";
import type {
    DetailColumnKey,
    ExplorerEntry,
    ExplorerTabState,
    HomeData,
    SortOrder,
    ViewMode,
} from "../../types";
import {
    createSvgIcon,
    formatFullHPath,
    getSiYuanIconConfigSig,
    renderFileTreeIconElement,
    type FileTreeDefaultIconKind,
} from "../../utils/format";
import type {ExplorerContext} from "./context";
import {hydrateMissingDocIcons} from "./tabBarRenderer";
import {DEFAULT_DETAIL_COL_ORDER} from "./types";

function buildEntrySig(entry: ExplorerEntry): string {
    return `${getEntrySelectionKey(entry)}|${entry.id}|${entry.kind}|${entry.name}|${entry.path}|${entry.hPath}|${entry.icon}|${entry.subFileCount}|${entry.size}|${entry.hSize}|${entry.mtime}|${entry.hMtime}|${entry.sort}|${entry.closed ? 1 : 0}|${entry.encrypted ? 1 : 0}|${entry.alias}|${entry.memo}|${entry.bookmark}|${entry.tags.join(",")}`;
}

function buildMainPaneRenderSig(ctx: ExplorerContext, tab: ExplorerTabState, locationKey: string): string {
    const primaryOpen = ctx.getPrimaryOpenMeta();
    const secondaryOpen = ctx.getSecondaryOpenMeta();
    const cutIds = ctx.clipboard?.mode === "cut" ? ctx.clipboard.items.map((item) => item.id).sort() : [];
    const parentIcon = tab.location.kind === "doc" ? (ctx.docIconCache.get(tab.location.docId) ?? "") : "";
    const homeCollapsed = tab.location.kind === "home" ? [...ctx.homeCollapsedSections].sort() : [];
    const visibleEntries = tab.loading || tab.error ? [] : ctx.getAllVisibleEntries(tab);
    return JSON.stringify({
        tabId: tab.id,
        locationKey,
        loading: tab.loading,
        loaded: Boolean(tab.loaded),
        error: tab.error,
        viewMode: tab.viewMode,
        compactMode: tab.compactMode,
        sortField: tab.sortField,
        sortOrder: tab.sortOrder,
        groupBy: tab.groupBy,
        searchQuery: tab.searchQuery,
        renamingId: ctx.renamingId,
        cutIds,
        parentIcon,
        iconSig: getSiYuanIconConfigSig(ctx.doc),
        openModes: `${primaryOpen.mode}:${secondaryOpen.mode}`,
        colWidths: tab.viewMode === "details" ? ctx.detailColumnWidths : null,
        homeCollapsed,
        entries: visibleEntries.map(buildEntrySig),
    });
}

export function renderMainPane(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const locationKey = JSON.stringify(tab.location);
    const renderSig = buildMainPaneRenderSig(ctx, tab, locationKey);

    // 写入后的静默/WS 回流刷新若数据与视图状态完全一致，跳过重建 DOM，避免主窗格闪烁
    if (
        ctx.pendingContentTransition === "none"
        && !ctx.lastExpandedHomeSectionKey
        && ctx.mainEl.childElementCount > 0
        && ctx.mainEl.dataset.renderSig === renderSig
    ) {
        ctx.syncSelectionClasses();
        return;
    }
    ctx.mainEl.dataset.renderSig = renderSig;

    // 在重建 DOM 前记录当前真实内容区的滚动位置，防止重命名或同位置刷新跳回顶部
    const prevContent = ctx.mainEl.querySelector<HTMLElement>(".de-content");
    if (prevContent && !prevContent.querySelector(".de-empty--loading")) {
        const prevLocKey = prevContent.dataset.locationKey || "";
        if (prevLocKey === locationKey) {
            ctx.tabScrollPositions.set(tab.id, {
                locationKey,
                top: prevContent.scrollTop,
                left: prevContent.scrollLeft,
            });
        }
    }

    ctx.renamingRendered = false;
    ctx.mainEl.replaceChildren();

    // 若处于父文档目录下，顶部提供"打开当前父文档"便捷上下文条
    if (tab.location.kind === "doc") {
        const loc = tab.location;
        const parentEntering = ctx.lastParentBarDocId !== loc.docId;
        ctx.lastParentBarDocId = loc.docId;
        const parentBar = ctx.doc.createElement("div");
        parentBar.className = `de-parent-bar${parentEntering ? " de-parent-bar--enter" : ""}`;
        parentBar.dataset.docId = loc.docId;

        const info = ctx.doc.createElement("div");
        info.className = "de-parent-bar__info";
        if (!ctx.docIconCache.has(loc.docId) && !ctx.pendingDocIconIds.has(loc.docId)) {
            hydrateMissingDocIcons(ctx, [loc.docId]);
        }
        const parentIcon = ctx.docIconCache.get(loc.docId);
        const defaultKind: FileTreeDefaultIconKind = tab.loaded && tab.entries.length === 0 ? "file" : "folder";
        info.appendChild(
            renderFileTreeIconElement(ctx.doc, parentIcon, defaultKind, "de-parent-bar__icon", loc.docId),
        );
        const title = ctx.doc.createElement("span");
        title.textContent = loc.docName;
        info.appendChild(title);

        const btns = ctx.doc.createElement("div");
        btns.className = "de-parent-bar__actions";

        const primaryOpen = ctx.getPrimaryOpenMeta();
        const openCurrentBtn = ctx.doc.createElement("button");
        openCurrentBtn.type = "button";
        openCurrentBtn.className = "b3-button b3-button--outline b3-button--focus-visible de-parent-bar__btn";
        openCurrentBtn.title = ctx.t("openCurrentParentDocWithMode", {mode: primaryOpen.label});
        openCurrentBtn.appendChild(createSvgIcon(ctx.doc, primaryOpen.icon, "de-btn-icon"));
        const openCurrentLabel = ctx.doc.createElement("span");
        openCurrentLabel.textContent = ctx.t("openCurrentParentDoc");
        openCurrentBtn.appendChild(openCurrentLabel);
        openCurrentBtn.addEventListener("click", () => {
            ctx.openDocById(loc.docId, primaryOpen.mode);
        });

        const secondaryOpen = ctx.getSecondaryOpenMeta();
        const openSecondaryBtn = ctx.doc.createElement("button");
        openSecondaryBtn.type = "button";
        openSecondaryBtn.className = "b3-button b3-button--text b3-button--focus-visible de-parent-bar__btn";
        openSecondaryBtn.textContent = secondaryOpen.label;
        openSecondaryBtn.addEventListener("click", () => {
            ctx.openDocById(loc.docId, secondaryOpen.mode);
        });

        btns.append(openCurrentBtn, openSecondaryBtn);
        parentBar.append(info, btns);
        ctx.mainEl.appendChild(parentBar);
    } else {
        ctx.lastParentBarDocId = null;
    }

    const contentArea = ctx.doc.createElement("div");
    const transition = !tab.loading && ctx.pendingContentTransition !== "none"
        ? ctx.pendingContentTransition
        : "none";
    contentArea.className = `de-content${tab.compactMode ? " is-compact" : ""}${transition !== "none" ? ` de-anim-${transition}` : ""}`;
    contentArea.dataset.locationKey = locationKey;
    contentArea.setAttribute("role", "listbox");
    contentArea.setAttribute("aria-multiselectable", "true");
    ctx.mainEl.appendChild(contentArea);

    const restoreSavedScroll = (): void => {
        const saved = ctx.tabScrollPositions.get(tab.id);
        if (saved && saved.locationKey === locationKey) {
            contentArea.scrollTop = saved.top;
            contentArea.scrollLeft = saved.left;
        }
    };

    // 空白处点击清除选区 + 右键菜单 + 鼠标框选
    ctx.bindMainAreaInteractions(contentArea, tab);

    if (tab.loading) {
        const loading = ctx.doc.createElement("div");
        loading.className = "de-empty de-empty--loading";
        const spinner = ctx.doc.createElement("span");
        spinner.className = "de-spinner";
        spinner.setAttribute("aria-hidden", "true");
        const label = ctx.doc.createElement("span");
        label.textContent = ctx.t("loading");
        loading.append(spinner, label);
        contentArea.appendChild(loading);
        return;
    }

    ctx.pendingContentTransition = "none";

    if (tab.error) {
        const errBox = ctx.doc.createElement("div");
        errBox.className = "de-empty";
        errBox.textContent = tab.error;
        contentArea.appendChild(errBox);
        return;
    }

    if (tab.location.kind === "home" && tab.homeData) {
        renderHomeContent(ctx, contentArea, tab, tab.homeData);
        restoreSavedScroll();
        return;
    }

    const entries = ctx.getAllVisibleEntries(tab);
    if (entries.length === 0) {
        const empty = ctx.doc.createElement("div");
        empty.className = "de-empty";
        empty.textContent = ctx.t(tab.location.kind === "search" || tab.searchQuery ? "emptySearch" : "emptyFolder");
        contentArea.appendChild(empty);
        return;
    }

    const groups = groupEntries(entries, tab.groupBy, {
        notebooks: ctx.t("groupNotebooks"),
        folders: ctx.t("groupFolders"),
        docs: ctx.t("groupDocs"),
        today: ctx.t("groupToday"),
        thisWeek: ctx.t("groupThisWeek"),
        thisMonth: ctx.t("groupThisMonth"),
        earlier: ctx.t("groupEarlier"),
        unknownDate: ctx.t("groupUnknownDate"),
    });

    if (tab.viewMode === "details") {
        renderDetailsTable(ctx, contentArea, tab, groups);
    } else {
        renderGridOrListView(ctx, contentArea, tab, groups);
    }
    restoreSavedScroll();
}

function renderHomeContent(ctx: ExplorerContext, container: HTMLElement, tab: ExplorerTabState, home: HomeData): void {
    const q = tab.searchQuery.trim();
    const shouldCustomSort = tab.sortField !== "sort" || tab.sortOrder !== "asc";
    const prepare = (items: ExplorerEntry[]): ExplorerEntry[] => {
        const filtered = q ? filterEntriesLocal(items, q) : items;
        return shouldCustomSort
            ? sortEntries(filtered, tab.sortField, tab.sortOrder, ctx.settings.foldersFirst)
            : filtered;
    };

    const sections: Array<{key: string; title: string; items: ExplorerEntry[]}> = [
        {
            key: "quickAccess",
            title: ctx.t("quickAccess"),
            items: prepare(home.quickAccess),
        },
        {
            key: "favorites",
            title: ctx.t("favorites"),
            items: prepare(home.favorites),
        },
        {
            key: "recent",
            title: ctx.t("recentDocs"),
            items: prepare(home.recent),
        },
    ];

    const wrap = ctx.doc.createElement("div");
    wrap.className = "de-home";

    for (const section of sections) {
        const collapsed = ctx.homeCollapsedSections.has(section.key);
        const secEl = ctx.doc.createElement("section");
        secEl.className = "de-home__section";

        const header = ctx.doc.createElement("button");
        header.type = "button";
        header.className = "de-home__header";
        const chevron = createSvgIcon(
            ctx.doc,
            "iconRight",
            `de-home__chevron${collapsed ? "" : " is-expanded"}`,
        );
        const title = ctx.doc.createElement("span");
        title.textContent = `${section.title} (${section.items.length})`;
        header.append(chevron, title);
        header.addEventListener("click", () => {
            if (ctx.homeCollapsedSections.has(section.key)) {
                ctx.homeCollapsedSections.delete(section.key);
                ctx.lastExpandedHomeSectionKey = section.key;
            } else {
                ctx.homeCollapsedSections.add(section.key);
            }
            ctx.emitStateChange();
            ctx.renderMainPane();
        });
        secEl.appendChild(header);

        if (!collapsed) {
            const bodyEntering = ctx.lastExpandedHomeSectionKey === section.key;
            if (bodyEntering) {
                ctx.lastExpandedHomeSectionKey = null;
            }
            if (section.items.length === 0) {
                const empty = ctx.doc.createElement("div");
                empty.className = `de-home__empty${bodyEntering ? " de-home__body--enter" : ""}`;
                empty.textContent = ctx.t("emptyHomeSection");
                secEl.appendChild(empty);
            } else if (tab.viewMode === "details") {
                const list = ctx.doc.createElement("div");
                list.className = `de-home__rows${bodyEntering ? " de-home__body--enter" : ""}`;
                for (const item of section.items) {
                    list.appendChild(createHomeDocRow(ctx, item, tab));
                }
                secEl.appendChild(list);
            } else {
                const grid = ctx.doc.createElement("div");
                grid.className = `de-view de-view--${tab.viewMode}${bodyEntering ? " de-home__body--enter" : ""}`;
                for (const item of section.items) {
                    grid.appendChild(createItemCard(ctx, item, tab.viewMode, tab));
                }
                secEl.appendChild(grid);
            }
        }
        wrap.appendChild(secEl);
    }

    ctx.lastExpandedHomeSectionKey = null;
    container.appendChild(wrap);
}

function createHomeDocRow(ctx: ExplorerContext, entry: ExplorerEntry, tab: ExplorerTabState): HTMLElement {
    const selectionKey = getEntrySelectionKey(entry);
    const isSelected = tab.selectedIds.includes(selectionKey);
    const isCut = ctx.isEntryCut(entry);
    const row = ctx.doc.createElement("div");
    row.className = `de-home-row de-selectable${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}`;
    row.dataset.entryId = entry.id;
    row.dataset.selectionKey = selectionKey;

    row.appendChild(
        renderFileTreeIconElement(
            ctx.doc,
            entry.icon,
            ctx.getDefaultIconKind(entry),
            "de-home-row__icon",
            entry.id,
        ),
    );

    const nameCol = ctx.doc.createElement("div");
    nameCol.className = "de-home-row__name";
    nameCol.appendChild(createEntryTitleNode(ctx, entry, "de-home-row__name-text"));

    const pathCol = ctx.doc.createElement("div");
    pathCol.className = "de-home-row__path";
    pathCol.textContent = formatFullHPath(entry.notebookName, entry.hPath);

    const timeCol = ctx.doc.createElement("div");
    timeCol.className = "de-home-row__time";
    timeCol.textContent = entry.hMtime;

    row.append(nameCol, pathCol, timeCol);
    if (entry.kind === "doc" && ctx.settings.showRowQuickActions) {
        row.appendChild(createRowQuickActions(ctx, entry));
    }
    ctx.bindEntryInteractions(row, entry);
    return row;
}

function buildDetailsGridTemplate(ctx: ExplorerContext, isSearch: boolean): string {
    const w = ctx.detailColumnWidths;
    const nameTrack =
        typeof w.name === "number"
            ? `${clampDetailColumnWidth("name", w.name)}px`
            : isSearch
                ? "minmax(180px, 1fr)"
                : "minmax(200px, 1fr)";
    const mtimeTrack = `${clampDetailColumnWidth("mtime", w.mtime ?? DETAIL_COLUMN_LIMITS.mtime.defaultWidth)}px`;
    const typeTrack = `${clampDetailColumnWidth("type", w.type ?? DETAIL_COLUMN_LIMITS.type.defaultWidth)}px`;
    const subTrack = `${clampDetailColumnWidth("subFileCount", w.subFileCount ?? DETAIL_COLUMN_LIMITS.subFileCount.defaultWidth)}px`;
    const sizeTrack = `${clampDetailColumnWidth("size", w.size ?? DETAIL_COLUMN_LIMITS.size.defaultWidth)}px`;
    if (!isSearch) {
        return `${nameTrack} ${mtimeTrack} ${typeTrack} ${subTrack} ${sizeTrack}`;
    }
    const pathTrack =
        typeof w.path === "number"
            ? `${clampDetailColumnWidth("path", w.path)}px`
            : "minmax(160px, 1.2fr)";
    return `${nameTrack} ${mtimeTrack} ${typeTrack} ${subTrack} ${sizeTrack} ${pathTrack}`;
}

function renderDetailsTable(ctx: ExplorerContext, 
    container: HTMLElement,
    tab: ExplorerTabState,
    groups: Array<{key: string; label: string; entries: ExplorerEntry[]}>,
): void {
    container.classList.add("de-content--details");
    const isSearch = tab.location.kind === "search";
    const cols = isSearch
        ? [
            ...DEFAULT_DETAIL_COL_ORDER,
            {key: "path" as const, labelKey: "colPath"},
        ]
        : DEFAULT_DETAIL_COL_ORDER;

    const table = ctx.doc.createElement("div");
    table.className = "de-details-table";
    table.style.setProperty("--de-details-grid-cols", buildDetailsGridTemplate(ctx, isSearch));

    const persistColumnWidths = (): void => {
        void ctx.store
            .update({detailColumnWidths: {...ctx.detailColumnWidths}})
            .then((next) => {
                ctx.settings = next;
            })
            .catch(() => {
                ctx.detailColumnWidths = {...ctx.settings.detailColumnWidths};
                if (table.isConnected) {
                    table.style.setProperty("--de-details-grid-cols", buildDetailsGridTemplate(ctx, isSearch));
                }
            });
    };

    const thead = ctx.doc.createElement("div");
    thead.className = `de-details-table__head${isSearch ? " has-path-col" : ""}`;
    for (const col of cols) {
        const colKey: DetailColumnKey = col.key;
        const wrap = ctx.doc.createElement("div");
        wrap.className = `de-details-table__th-wrap de-col--${colKey}`;

        const cell = ctx.doc.createElement("button");
        cell.type = "button";
        cell.className = "de-details-table__th";
        const span = ctx.doc.createElement("span");
        span.textContent = ctx.t(col.labelKey);
        cell.appendChild(span);

        if (col.field) {
            if (tab.sortField === col.field) {
                cell.classList.add("is-sorted");
                cell.appendChild(
                    createSvgIcon(
                        ctx.doc,
                        tab.sortOrder === "asc" ? "iconUp" : "iconDown",
                        "de-details-table__sort-icon",
                    ),
                );
            }
            const field = col.field;
            cell.addEventListener("click", () => {
                const nextOrder: SortOrder =
                    tab.sortField === field && tab.sortOrder === "asc" ? "desc" : "asc";
                tab.sortField = field;
                tab.sortOrder = nextOrder;
                ctx.pendingContentTransition = "view";
                ctx.emitStateChange();
                ctx.renderMainPane();
            });
        }

        const resizer = ctx.doc.createElement("div");
        resizer.className = "de-details-table__resizer";
        resizer.setAttribute("role", "separator");
        resizer.setAttribute("aria-orientation", "vertical");
        resizer.dataset.colKey = colKey;
        resizer.title = ctx.t("colResizeTooltip");
        resizer.addEventListener("click", (ev) => ev.stopPropagation());
        resizer.addEventListener("touchstart", (ev) => ev.stopPropagation(), {passive: true});
        resizer.addEventListener("pointerdown", (ev) => {
            if (ev.pointerType === "mouse" && ev.button !== 0) {
                return;
            }
            ev.preventDefault();
            ev.stopPropagation();

            const pointerId = ev.pointerId;
            const startX = ev.clientX;
            const measuredWidth = wrap.getBoundingClientRect().width;
            const fallbackWidth =
                ctx.detailColumnWidths[colKey] ?? DETAIL_COLUMN_LIMITS[colKey].defaultWidth;
            const startWidth = clampDetailColumnWidth(
                colKey,
                measuredWidth > 0 ? measuredWidth : fallbackWidth,
            );
            let latestWidth = startWidth;

            resizer.classList.add("is-dragging");
            table.classList.add("is-resizing-col");
            try {
                resizer.setPointerCapture?.(pointerId);
            } catch {
                // 忽略不支持指针捕获的测试/宿主页签环境
            }

            const onPointerMove = (moveEv: PointerEvent): void => {
                if (moveEv.pointerId !== pointerId) {
                    return;
                }
                moveEv.preventDefault();
                latestWidth = clampDetailColumnWidth(colKey, startWidth + (moveEv.clientX - startX));
                ctx.detailColumnWidths = {...ctx.detailColumnWidths, [colKey]: latestWidth};
                table.style.setProperty("--de-details-grid-cols", buildDetailsGridTemplate(ctx, isSearch));
            };

            let finished = false;
            const cleanup = (endEv?: PointerEvent): void => {
                if (endEv && endEv.pointerId !== pointerId) {
                    return;
                }
                if (finished) {
                    return;
                }
                finished = true;
                resizer.classList.remove("is-dragging");
                table.classList.remove("is-resizing-col");
                try {
                    if (resizer.hasPointerCapture?.(pointerId)) {
                        resizer.releasePointerCapture(pointerId);
                    }
                } catch {
                    // 忽略释放失败
                }
                ctx.doc.removeEventListener("pointermove", onPointerMove);
                ctx.doc.removeEventListener("pointerup", cleanup);
                ctx.doc.removeEventListener("pointercancel", cleanup);
                resizer.removeEventListener("lostpointercapture", cleanup);
                const idx = ctx.globalListeners.indexOf(disposeResize);
                if (idx >= 0) {
                    ctx.globalListeners.splice(idx, 1);
                }

                if (!ctx.destroyed && (latestWidth !== fallbackWidth || typeof ctx.detailColumnWidths[colKey] === "number")) {
                    persistColumnWidths();
                }
            };
            const disposeResize = (): void => cleanup();

            ctx.globalListeners.push(disposeResize);
            ctx.doc.addEventListener("pointermove", onPointerMove, {passive: false});
            ctx.doc.addEventListener("pointerup", cleanup);
            ctx.doc.addEventListener("pointercancel", cleanup);
            resizer.addEventListener("lostpointercapture", cleanup);
        });

        resizer.addEventListener("dblclick", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            let maxContentWidth = 0;
            for (const cellEl of table.querySelectorAll<HTMLElement>(`.de-col--${colKey}`)) {
                if (cellEl.scrollWidth > maxContentWidth) {
                    maxContentWidth = cellEl.scrollWidth;
                }
            }
            const currentCustom = ctx.detailColumnWidths[colKey];
            const fitted = maxContentWidth > 20 ? clampDetailColumnWidth(colKey, maxContentWidth + 16) : null;
            const nextWidths = {...ctx.detailColumnWidths};
            if (fitted !== null && (currentCustom === undefined || Math.abs(fitted - currentCustom) > 2)) {
                nextWidths[colKey] = fitted;
            } else {
                delete nextWidths[colKey];
            }
            ctx.detailColumnWidths = nextWidths;
            table.style.setProperty("--de-details-grid-cols", buildDetailsGridTemplate(ctx, isSearch));
            persistColumnWidths();
        });

        wrap.append(cell, resizer);
        thead.appendChild(wrap);
    }
    table.appendChild(thead);

    for (const group of groups) {
        if (group.label) {
            table.appendChild(createGroupHeader(ctx, group.label, group.entries.length));
        }
        for (const entry of group.entries) {
            const selectionKey = getEntrySelectionKey(entry);
            const isSelected = tab.selectedIds.includes(selectionKey);
            const isCut = ctx.isEntryCut(entry);
            const row = ctx.doc.createElement("div");
            row.className = `de-details-table__row de-selectable${isSearch ? " has-path-col" : ""}${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}`;
            row.dataset.entryId = entry.id;
            row.dataset.selectionKey = selectionKey;

            // 名称列（支持原地重命名 + 悬停快捷操作）
            const nameCell = ctx.doc.createElement("div");
            nameCell.className = "de-details-table__td de-col--name";
            nameCell.appendChild(
                renderFileTreeIconElement(
                    ctx.doc,
                    entry.icon,
                    ctx.getDefaultIconKind(entry),
                    "de-details-table__icon",
                    entry.id,
                ),
            );
            nameCell.appendChild(createEntryTitleNode(ctx, entry));
            if (entry.kind === "doc" && ctx.settings.showRowQuickActions) {
                nameCell.appendChild(createRowQuickActions(ctx, entry));
            }

            const mtimeCell = ctx.doc.createElement("div");
            mtimeCell.className = "de-details-table__td de-col--mtime";
            mtimeCell.textContent = entry.hMtime;

            const typeCell = ctx.doc.createElement("div");
            typeCell.className = "de-details-table__td de-col--type";
            typeCell.textContent = ctx.getEntryTypeLabel(entry);

            const subCell = ctx.doc.createElement("div");
            subCell.className = "de-details-table__td de-col--subFileCount";
            subCell.textContent = entry.subFileCount > 0 ? String(entry.subFileCount) : "";

            const sizeCell = ctx.doc.createElement("div");
            sizeCell.className = "de-details-table__td de-col--size";
            sizeCell.textContent = entry.kind === "doc" ? entry.hSize : "";

            row.append(nameCell, mtimeCell, typeCell, subCell, sizeCell);

            if (isSearch) {
                const pathCell = ctx.doc.createElement("div");
                pathCell.className = "de-details-table__td de-col--path";
                pathCell.textContent = formatFullHPath(entry.notebookName, entry.hPath);
                pathCell.title = pathCell.textContent;
                row.appendChild(pathCell);
            }

            ctx.bindEntryInteractions(row, entry);
            table.appendChild(row);
        }
    }

    container.appendChild(table);
}

function renderGridOrListView(ctx: ExplorerContext, 
    container: HTMLElement,
    tab: ExplorerTabState,
    groups: Array<{key: string; label: string; entries: ExplorerEntry[]}>,
): void {
    for (const group of groups) {
        if (group.label) {
            container.appendChild(createGroupHeader(ctx, group.label, group.entries.length));
        }
        const grid = ctx.doc.createElement("div");
        grid.className = `de-view de-view--${tab.viewMode}`;
        for (const entry of group.entries) {
            grid.appendChild(createItemCard(ctx, entry, tab.viewMode, tab));
        }
        container.appendChild(grid);
    }
}

function createItemCard(ctx: ExplorerContext, entry: ExplorerEntry, viewMode: ViewMode, tab: ExplorerTabState): HTMLElement {
    const selectionKey = getEntrySelectionKey(entry);
    const isSelected = tab.selectedIds.includes(selectionKey);
    const isCut = ctx.isEntryCut(entry);
    const card = ctx.doc.createElement("div");
    card.className = `de-card de-card--${viewMode} de-selectable${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}`;
    card.dataset.entryId = entry.id;
    card.dataset.selectionKey = selectionKey;

    const iconWrap = renderFileTreeIconElement(
        ctx.doc,
        entry.icon,
        ctx.getDefaultIconKind(entry),
        "de-card__icon",
        entry.id,
    );
    const compactCardView = viewMode === "small-icons" || viewMode === "list";
    if (entry.subFileCount > 0 && entry.kind === "doc" && !compactCardView) {
        const badge = ctx.doc.createElement("span");
        badge.className = "de-card__badge";
        badge.textContent = String(entry.subFileCount);
        iconWrap.appendChild(badge);
    }
    card.appendChild(iconWrap);

    const body = ctx.doc.createElement("div");
    body.className = "de-card__body";
    body.appendChild(createEntryTitleNode(ctx, entry, "de-card__name"));
    if (entry.subFileCount > 0 && entry.kind === "doc" && compactCardView) {
        const countPill = ctx.doc.createElement("span");
        countPill.className = "de-card__count";
        countPill.textContent = String(entry.subFileCount);
        body.appendChild(countPill);
    }

    if (viewMode === "tiles" || viewMode === "content") {
        const meta = ctx.doc.createElement("div");
        meta.className = "de-card__meta";
        if (entry.kind === "notebook") {
            meta.textContent = ctx.getEntryTypeLabel(entry);
        } else {
            const parts = [
                entry.subFileCount > 0 ? ctx.t("subDocCount", {count: entry.subFileCount}) : ctx.t("typeDoc"),
                entry.hSize,
                entry.hMtime,
            ].filter(Boolean);
            meta.textContent = parts.join(" · ");
        }
        body.appendChild(meta);
    }

    if (viewMode === "content" && (entry.hPath || entry.memo)) {
        const extra = ctx.doc.createElement("div");
        extra.className = "de-card__extra";
        extra.textContent = entry.memo || formatFullHPath(entry.notebookName, entry.hPath);
        body.appendChild(extra);
    }

    card.appendChild(body);
    ctx.bindEntryInteractions(card, entry);
    return card;
}

function createGroupHeader(ctx: ExplorerContext, label: string, count: number): HTMLElement {
    const header = ctx.doc.createElement("div");
    header.className = "de-group-header";
    const text = ctx.doc.createElement("span");
    text.className = "de-group-header__title";
    text.textContent = `${label} (${count})`;
    const line = ctx.doc.createElement("span");
    line.className = "de-group-header__line";
    header.append(text, line);
    return header;
}

function createEntryTitleNode(ctx: ExplorerContext, entry: ExplorerEntry, className = "de-item-name"): HTMLElement {
    if (ctx.renamingId === getEntrySelectionKey(entry) && !ctx.renamingRendered) {
        ctx.renamingRendered = true;
        const input = ctx.doc.createElement("input");
        input.type = "text";
        input.className = "de-rename-input";
        input.value = entry.name;

        let finished = false;
        const commit = (restoreFocus = false): void => {
            if (finished) {
                return;
            }
            finished = true;
            const nextTitle = input.value.trim();
            ctx.renamingId = null;
            if (!nextTitle || nextTitle === entry.name) {
                if (!nextTitle) {
                    showMessage(ctx.t("msgCannotRenameEmpty"), 3000, "error");
                }
                ctx.renderMainPane();
                if (restoreFocus) {
                    ctx.focusShellSafely();
                }
                return;
            }
            void ctx.performRename(entry, nextTitle);
        };

        input.addEventListener("click", (ev) => ev.stopPropagation());
        input.addEventListener("dblclick", (ev) => ev.stopPropagation());
        let composing = false;
        input.addEventListener("compositionstart", () => {
            composing = true;
        });
        input.addEventListener("compositionend", () => {
            composing = false;
        });
        input.addEventListener("keydown", (ev) => {
            ev.stopPropagation();
            if (ev.key === "Enter") {
                if (composing || ev.isComposing) {
                    return;
                }
                ev.preventDefault();
                commit(true);
            } else if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                finished = true;
                ctx.renamingId = null;
                ctx.renderMainPane();
                ctx.focusShellSafely();
            }
        });
        input.addEventListener("blur", () => {
            if (input.dataset.deInputMenuOpen === "1") {
                return;
            }
            commit(false);
        });
        queueMicrotask(() => {
            if (!input.isConnected) {
                return;
            }
            input.focus({preventScroll: true});
            input.select();
        });
        return input;
    }

    const span = ctx.doc.createElement("span");
    span.className = className;
    span.textContent = entry.name;
    span.title = entry.name;
    return span;
}

export function getDefaultIconKind(_ctx: ExplorerContext, entry: ExplorerEntry): FileTreeDefaultIconKind {
    if (entry.kind === "notebook") {
        return entry.closed && entry.encrypted ? "lock" : "notebook";
    }
    return entry.subFileCount > 0 ? "folder" : "file";
}

function createRowQuickActions(ctx: ExplorerContext, entry: ExplorerEntry): HTMLElement {
    const actions = ctx.doc.createElement("div");
    actions.className = "de-row-actions";

    const secondaryOpen = ctx.getSecondaryOpenMeta();
    const secondaryBtn = ctx.doc.createElement("button");
    secondaryBtn.type = "button";
    secondaryBtn.className = "de-row-actions__btn";
    secondaryBtn.title = secondaryOpen.label;
    secondaryBtn.appendChild(createSvgIcon(ctx.doc, secondaryOpen.icon, "de-row-actions__icon"));
    secondaryBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ctx.openDocInSiYuan(entry, secondaryOpen.mode);
    });

    const revealBtn = ctx.doc.createElement("button");
    revealBtn.type = "button";
    revealBtn.className = "de-row-actions__btn";
    revealBtn.title = ctx.t("locateInFileTree");
    revealBtn.appendChild(createSvgIcon(ctx.doc, "iconFocus", "de-row-actions__icon"));
    revealBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void ctx.revealInDocTree(entry.id);
    });

    actions.append(secondaryBtn, revealBtn);
    return actions;
}

export function getEntryTypeLabel(ctx: ExplorerContext, entry: ExplorerEntry): string {
    if (entry.kind === "notebook") {
        return ctx.t(entry.closed ? "typeNotebookClosed" : "typeNotebook");
    }
    return ctx.t(entry.subFileCount > 0 ? "typeFolderDoc" : "typeDoc");
}

export function isEntryCut(ctx: ExplorerContext, entry: ExplorerEntry): boolean {
    return Boolean(
        ctx.clipboard
        && ctx.clipboard.mode === "cut"
        && ctx.clipboard.items.some((item) => item.id === entry.id),
    );
}

export function syncSelectionClasses(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const selected = new Set(tab.selectedIds);
    ctx.mainEl.querySelectorAll<HTMLElement>(".de-selectable").forEach((el) => {
        const key = el.dataset.selectionKey || el.dataset.entryId || "";
        const isSelected = selected.has(key);
        el.classList.toggle("is-selected", isSelected);
        el.setAttribute("aria-selected", String(isSelected));
    });
}
