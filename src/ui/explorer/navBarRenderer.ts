import {showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import {
    buildBreadcrumbSegments,
    canGoBack,
    canGoForward,
    getLocationIcon,
    getLocationLabel,
    getParentLocation,
    isSameLocation,
    parseAddressInput,
    pushTabHistory,
    type BreadcrumbSegment,
} from "../../state/explorerLogic";
import type {ExplorerEntry, ExplorerLocation} from "../../types";
import {
    createSvgIcon,
    escapeHtml,
    formatFullHPath,
    renderFileTreeIconElement,
    renderMenuIconHTML,
    stripSyExt,
    type FileTreeDefaultIconKind,
} from "../../utils/format";
import {logger} from "../../utils/logger";
import {openPopupMenuAtElement} from "../contextMenu";
import type {ExplorerContext} from "./context";

export function buildPersistentSearchBox(ctx: ExplorerContext): void {
    ctx.searchBoxEl = ctx.doc.createElement("div");
    ctx.searchBoxEl.className = "de-search";

    const searchIcon = createSvgIcon(ctx.doc, "iconSearch", "de-search__icon");

    ctx.searchInputEl = ctx.doc.createElement("input");
    ctx.searchInputEl.type = "text";
    ctx.searchInputEl.className = "de-search__input";
    ctx.searchInputEl.addEventListener("compositionstart", () => {
        ctx.searchComposing = true;
    });
    ctx.searchInputEl.addEventListener("compositionend", () => {
        ctx.searchComposing = false;
        ctx.handleSearchInput(ctx.searchInputEl.value);
    });
    ctx.searchInputEl.addEventListener("input", () => {
        ctx.searchClearBtnEl.classList.toggle("fn__none", !ctx.searchInputEl.value);
        if (!ctx.searchComposing) {
            ctx.handleSearchInput(ctx.searchInputEl.value);
        }
    });
    ctx.searchInputEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
            if (ctx.searchComposing || ev.isComposing) {
                return;
            }
            ev.preventDefault();
            ctx.triggerSearchImmediate(ctx.searchInputEl.value);
        } else if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            ctx.clearSearch(false);
            ctx.shellEl.focus();
        }
    });

    ctx.searchClearBtnEl = ctx.doc.createElement("button");
    ctx.searchClearBtnEl.type = "button";
    ctx.searchClearBtnEl.className = "de-search__clear fn__none";
    ctx.searchClearBtnEl.title = ctx.t("clearSearch");
    ctx.searchClearBtnEl.setAttribute("aria-label", ctx.t("clearSearch"));
    ctx.searchClearBtnEl.appendChild(createSvgIcon(ctx.doc, "iconClose", "de-search__clear-icon"));
    ctx.searchClearBtnEl.addEventListener("mousedown", (ev) => {
        // 阻止 mousedown 夺取输入框焦点
        ev.preventDefault();
    });
    ctx.searchClearBtnEl.addEventListener("click", () => {
        ctx.clearSearch(true);
    });

    ctx.searchModeBtnEl = ctx.doc.createElement("button");
    ctx.searchModeBtnEl.type = "button";
    ctx.searchModeBtnEl.className = "de-search__mode";
    ctx.searchModeBtnEl.addEventListener("click", () => {
        const tab = ctx.getActiveTab();
        tab.searchRecursive = !tab.searchRecursive;
        ctx.emitStateChange();
        if (tab.searchQuery.trim()) {
            ctx.triggerSearchImmediate(tab.searchQuery);
        } else {
            ctx.syncSearchBox();
        }
    });

    // 清除按钮放在递归搜索模式切换按钮前面
    ctx.searchBoxEl.append(
        searchIcon,
        ctx.searchInputEl,
        ctx.searchClearBtnEl,
        ctx.searchModeBtnEl,
    );
}

export function syncSearchBox(ctx: ExplorerContext): void {
    if (!ctx.searchInputEl || !ctx.searchClearBtnEl || !ctx.searchModeBtnEl) {
        return;
    }
    const tab = ctx.getActiveTab();
    const scopeLabel =
        tab.location.kind === "home" || tab.location.kind === "workspace"
            ? ctx.t("searchScopeAll")
            : getLocationLabel(
                tab.location.kind === "search" ? tab.location.scope : tab.location,
                {
                    home: ctx.t("home"),
                    workspace: ctx.t("workspace"),
                    searchPrefix: ctx.t("searchPrefix"),
                },
            );
    ctx.searchInputEl.placeholder = ctx.t("searchPlaceholder", {scope: scopeLabel});
    if (ctx.doc.activeElement !== ctx.searchInputEl) {
        ctx.searchInputEl.value = tab.searchQuery;
    }
    ctx.searchClearBtnEl.classList.toggle("fn__none", !ctx.searchInputEl.value && !tab.searchQuery);
    ctx.searchModeBtnEl.classList.toggle("is-active", tab.searchRecursive);
    ctx.searchModeBtnEl.title = ctx.t(tab.searchRecursive ? "searchModeRecursive" : "searchModeLocal");
    ctx.searchModeBtnEl.setAttribute("aria-label", ctx.searchModeBtnEl.title);
    ctx.searchModeBtnEl.replaceChildren(
        createSvgIcon(ctx.doc, tab.searchRecursive ? "iconListTree" : "iconFilter", "de-search__mode-icon"),
    );
}

export function renderNavBar(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    ctx.navbarMainEl.replaceChildren();

    const navBtns = ctx.doc.createElement("div");
    navBtns.className = "de-navbar__actions";

    const backBtn = createNavButton(ctx, "iconLeft", ctx.t("back"), !canGoBack(tab.historyIndex), () => {
        ctx.goBack();
    });
    const forwardBtn = createNavButton(ctx, 
        "iconRight",
        ctx.t("forward"),
        !canGoForward(tab.history, tab.historyIndex),
        () => {
            ctx.goForward();
        },
    );
    const historyBtn = createNavButton(ctx, 
        "iconDown",
        ctx.t("history"),
        tab.history.length <= 1,
        (btn) => {
            void ctx.openHistoryMenu(btn);
        },
        true,
    );

    const parentLoc = getParentLocation(tab.location);
    const upBtn = createNavButton(ctx, "iconUp", ctx.t("upLevel"), !parentLoc, () => {
        ctx.goUp();
    });
    const refreshBtn = createNavButton(ctx, "iconRefresh", `${ctx.t("refresh")} (F5)`, false, () => {
        void ctx.refreshActiveTab();
    });

    navBtns.append(backBtn, forwardBtn, historyBtn, upBtn, refreshBtn);

    // 面包屑 / 地址编辑栏
    const addressEl = ctx.doc.createElement("div");
    addressEl.className = `de-address${ctx.editingAddress ? " de-address--editing" : ""}`;

    if (ctx.editingAddress) {
        const input = ctx.doc.createElement("input");
        input.type = "text";
        input.className = "de-address__input";
        input.placeholder = ctx.t("addressPlaceholder");
        input.value = ctx.editingAddressDraft ?? ctx.formatLocationPathString(tab.location);

        const submitBtn = ctx.doc.createElement("button");
        submitBtn.type = "button";
        submitBtn.className = "de-address__submit";
        submitBtn.title = ctx.t("addressGo");
        submitBtn.setAttribute("aria-label", ctx.t("addressGo"));
        submitBtn.appendChild(createSvgIcon(ctx.doc, "iconRight", "de-address__submit-icon"));

        const suggestList = ctx.doc.createElement("div");
        suggestList.className = "de-address-suggest fn__none";

        interface AddressSuggestion {
            label: string;
            hint: string;
            fillValue: string;
            iconValue?: string;
            defaultIconKind?: FileTreeDefaultIconKind;
            location?: ExplorerLocation;
        }

        let canceled = false;
        let submitted = false;
        let composing = false;
        let suggestSeq = 0;
        let suggestions: AddressSuggestion[] = [];
        let activeSuggestIdx = -1;
        const dirCache = new Map<string, ExplorerEntry[]>();

        const hideSuggestions = (): void => {
            suggestions = [];
            activeSuggestIdx = -1;
            suggestList.replaceChildren();
            suggestList.classList.add("fn__none");
        };

        const applyActiveSuggestClass = (): void => {
            const items = suggestList.querySelectorAll<HTMLElement>(".de-address-suggest__item");
            items.forEach((itemEl, idx) => {
                itemEl.classList.toggle("is-active", idx === activeSuggestIdx);
            });
        };

        const commitNavigation = (value: string, directLocation?: ExplorerLocation): void => {
            submitted = true;
            hideSuggestions();
            ctx.editingAddressDraft = value;
            if (directLocation) {
                ctx.editingAddress = false;
                ctx.editingAddressDraft = null;
                void ctx.navigateTo(directLocation);
                return;
            }
            void ctx.navigateByPathString(value).then((ok) => {
                if (!ok) {
                    submitted = false;
                }
            }).catch((error) => {
                submitted = false;
                logger.warn("Address navigation failed:", error);
            });
        };

        const renderSuggestions = (items: AddressSuggestion[], seq: number): void => {
            if (seq !== suggestSeq || !input.isConnected) {
                return;
            }
            suggestions = items.slice(0, 12);
            activeSuggestIdx = -1;
            suggestList.replaceChildren();
            if (suggestions.length === 0) {
                suggestList.classList.add("fn__none");
                return;
            }
            suggestions.forEach((item, idx) => {
                const row = ctx.doc.createElement("button");
                row.type = "button";
                row.className = "de-address-suggest__item";
                row.appendChild(
                    renderFileTreeIconElement(
                        ctx.doc,
                        item.iconValue,
                        item.defaultIconKind ?? "file",
                        "de-address-suggest__icon",
                    ),
                );
                const labelEl = ctx.doc.createElement("span");
                labelEl.className = "de-address-suggest__label";
                labelEl.textContent = item.label;
                const hintEl = ctx.doc.createElement("span");
                hintEl.className = "de-address-suggest__hint";
                hintEl.textContent = item.hint;
                row.append(labelEl, hintEl);

                row.addEventListener("mousedown", (ev) => {
                    ev.preventDefault();
                });
                row.addEventListener("mouseenter", () => {
                    activeSuggestIdx = idx;
                    applyActiveSuggestClass();
                });
                row.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    commitNavigation(item.fillValue, item.location);
                });
                suggestList.appendChild(row);
            });
            suggestList.classList.remove("fn__none");
        };

        const listDirCached = async (notebookId: string, notebookName: string, path: string): Promise<ExplorerEntry[]> => {
            const key = `${notebookId}:${path}`;
            const cached = dirCache.get(key);
            if (cached) {
                return cached;
            }
            const res = await api.listDocsByPath(notebookId, notebookName, path, ctx.settings.showHiddenDocs);
            dirCache.set(key, res.entries);
            return res.entries;
        };

        const refreshSuggestions = async (rawValue: string): Promise<void> => {
            const seq = ++suggestSeq;
            const clean = rawValue.replaceAll("\\", "/").trimStart();
            const trailingSlash = clean.endsWith("/");
            const parsed = parseAddressInput(clean, {
                home: ctx.t("home"),
                workspace: ctx.t("workspace"),
                thisWorkspace: ctx.t("thisWorkspace"),
            });

            if (parsed.kind === "doc-id") {
                hideSuggestions();
                return;
            }

            if (parsed.kind === "home" || parsed.kind === "workspace") {
                const nbItems: AddressSuggestion[] = ctx.notebooks.map((nb) => ({
                    label: nb.name,
                    hint: `/${nb.name}`,
                    fillValue: `/${nb.name}/`,
                    iconValue: nb.icon,
                    defaultIconKind: nb.closed ? "lock" : "notebook",
                    location: {kind: "notebook", notebookId: nb.id, notebookName: nb.name},
                }));
                renderSuggestions(nbItems, seq);
                return;
            }

            const segs = parsed.segments;
            if (segs.length === 1 && !trailingSlash) {
                const q = segs[0].toLowerCase();
                const candidates: AddressSuggestion[] = [
                    {
                        label: ctx.t("home"),
                        hint: "/",
                        fillValue: "/",
                        defaultIconKind: "folder",
                        location: {kind: "home"},
                    },
                    {
                        label: ctx.t("workspace"),
                        hint: `/${ctx.t("workspace")}`,
                        fillValue: `/${ctx.t("workspace")}`,
                        defaultIconKind: "notebook",
                        location: {kind: "workspace"},
                    },
                    ...ctx.notebooks.map((nb) => ({
                        label: nb.name,
                        hint: `/${nb.name}`,
                        fillValue: `/${nb.name}/`,
                        iconValue: nb.icon,
                        defaultIconKind: (nb.closed ? "lock" : "notebook") as FileTreeDefaultIconKind,
                        location: {kind: "notebook", notebookId: nb.id, notebookName: nb.name} as ExplorerLocation,
                    })),
                ];
                renderSuggestions(
                    candidates.filter((c) => c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)),
                    seq,
                );
                return;
            }

            const nbSeg = segs[0].toLowerCase();
            const nb = ctx.notebooks.find(
                (n) => n.name.toLowerCase() === nbSeg || n.id.toLowerCase() === nbSeg,
            );
            if (!nb || nb.closed) {
                hideSuggestions();
                return;
            }

            const parentSegs = trailingSlash ? segs.slice(1) : segs.slice(1, -1);
            const partial = trailingSlash ? "" : (segs[segs.length - 1] ?? "").toLowerCase();
            let currentPath = "/";
            try {
                for (const seg of parentSegs) {
                    const children = await listDirCached(nb.id, nb.name, currentPath);
                    if (ctx.destroyed || seq !== suggestSeq || !input.isConnected) {
                        return;
                    }
                    const matched = children.find(
                        (e) => e.name.toLowerCase() === seg.toLowerCase() || e.id.toLowerCase() === seg.toLowerCase(),
                    );
                    if (!matched) {
                        hideSuggestions();
                        return;
                    }
                    currentPath = matched.path;
                }

                const entries = await listDirCached(nb.id, nb.name, currentPath);
                if (ctx.destroyed || seq !== suggestSeq || !input.isConnected) {
                    return;
                }
                const matchedEntries = entries
                    .filter((entry) => !partial || entry.name.toLowerCase().includes(partial))
                    .map<AddressSuggestion>((entry) => {
                        const fullPath = `/${formatFullHPath(nb.name, entry.hPath)}`;
                        return {
                            label: entry.name,
                            hint: fullPath,
                            fillValue: entry.subFileCount > 0 ? `${fullPath}/` : fullPath,
                            iconValue: entry.icon,
                            defaultIconKind: entry.subFileCount > 0 ? "folder" : "file",
                            location: {
                                kind: "doc",
                                notebookId: nb.id,
                                notebookName: nb.name,
                                docId: entry.id,
                                docPath: entry.path,
                                docName: entry.name,
                                hPath: entry.hPath,
                            },
                        };
                    });
                renderSuggestions(matchedEntries, seq);
            } catch (error) {
                logger.warn("Address suggestion lookup failed:", error);
                if (!ctx.destroyed && seq === suggestSeq && input.isConnected) {
                    hideSuggestions();
                }
            }
        };

        input.addEventListener("compositionstart", () => {
            composing = true;
        });
        input.addEventListener("compositionend", () => {
            composing = false;
            void refreshSuggestions(input.value);
        });
        input.addEventListener("input", () => {
            ctx.editingAddressDraft = input.value;
            if (!composing) {
                void refreshSuggestions(input.value);
            }
        });
        input.addEventListener("keydown", (ev) => {
            if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                canceled = true;
                hideSuggestions();
                ctx.editingAddress = false;
                ctx.editingAddressDraft = null;
                ctx.renderNavBar();
                ctx.shellEl.focus();
            } else if (ev.key === "ArrowDown" && suggestions.length > 0) {
                ev.preventDefault();
                activeSuggestIdx = (activeSuggestIdx + 1) % suggestions.length;
                applyActiveSuggestClass();
            } else if (ev.key === "ArrowUp" && suggestions.length > 0) {
                ev.preventDefault();
                activeSuggestIdx = activeSuggestIdx <= 0 ? suggestions.length - 1 : activeSuggestIdx - 1;
                applyActiveSuggestClass();
            } else if (ev.key === "Tab" && suggestions.length > 0) {
                ev.preventDefault();
                const chosen = suggestions[activeSuggestIdx >= 0 ? activeSuggestIdx : 0];
                if (chosen) {
                    input.value = chosen.fillValue;
                    ctx.editingAddressDraft = chosen.fillValue;
                    const len = input.value.length;
                    input.setSelectionRange?.(len, len);
                    void refreshSuggestions(input.value);
                }
            } else if (ev.key === "Enter") {
                if (composing || ev.isComposing) {
                    return;
                }
                ev.preventDefault();
                const selected = activeSuggestIdx >= 0 ? suggestions[activeSuggestIdx] : undefined;
                if (selected) {
                    commitNavigation(selected.fillValue, selected.location);
                } else {
                    commitNavigation(input.value);
                }
            }
        });
        submitBtn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
        });
        submitBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            commitNavigation(input.value);
        });
        input.addEventListener("blur", () => {
            if (input.dataset.deInputMenuOpen === "1") {
                return;
            }
            if (!canceled && !submitted && ctx.editingAddress) {
                hideSuggestions();
                ctx.editingAddress = false;
                ctx.editingAddressDraft = null;
                ctx.renderNavBar();
            }
        });

        addressEl.append(input, submitBtn, suggestList);
        queueMicrotask(() => {
            input.focus();
            input.select();
            void refreshSuggestions(input.value);
        });
    } else {
        const leadIcon = createSvgIcon(ctx.doc, getLocationIcon(tab.location), "de-address__lead-icon");
        leadIcon.addEventListener("click", (ev) => {
            ev.stopPropagation();
            ctx.editingAddress = true;
            ctx.editingAddressDraft = null;
            ctx.renderNavBar();
        });
        addressEl.appendChild(leadIcon);

        const crumbs = ctx.doc.createElement("div");
        crumbs.className = "de-breadcrumbs";
        const segments = buildBreadcrumbSegments(tab.location, {
            home: ctx.t("home"),
            workspace: ctx.t("workspace"),
            searchPrefix: ctx.t("searchPrefix"),
        });

        segments.forEach((seg, index) => {
            const segBtn = ctx.doc.createElement("button");
            segBtn.type = "button";
            segBtn.className = `de-breadcrumb__btn${seg.isCurrent ? " de-breadcrumb__btn--current" : ""}`;
            segBtn.textContent = seg.label;
            segBtn.addEventListener("click", (ev) => {
                ev.stopPropagation();
                if (!seg.isCurrent) {
                    void ctx.navigateTo(seg.location);
                } else {
                    ctx.editingAddress = true;
                    ctx.editingAddressDraft = null;
                    ctx.renderNavBar();
                }
            });
            crumbs.appendChild(segBtn);

            if (seg.childrenScope) {
                const sepBtn = ctx.doc.createElement("button");
                sepBtn.type = "button";
                sepBtn.className = "de-breadcrumb__sep";
                sepBtn.setAttribute("data-menu", "true");
                sepBtn.appendChild(createSvgIcon(ctx.doc, "iconRight", "de-breadcrumb__sep-icon"));
                sepBtn.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    void ctx.openBreadcrumbChildrenMenu(sepBtn, seg);
                });
                crumbs.appendChild(sepBtn);
            } else if (index < segments.length - 1) {
                const sep = createSvgIcon(ctx.doc, "iconRight", "de-breadcrumb__sep-icon");
                crumbs.appendChild(sep);
            }
        });

        addressEl.appendChild(crumbs);
        addressEl.addEventListener("click", (ev) => {
            if (ev.target === addressEl || ev.target === crumbs) {
                ctx.editingAddress = true;
                ctx.editingAddressDraft = null;
                ctx.renderNavBar();
            }
        });
    }

    ctx.navbarMainEl.append(navBtns, addressEl);
    ctx.syncSearchBox();
}

function createNavButton(ctx: ExplorerContext, 
    iconId: string,
    title: string,
    disabled: boolean,
    onClick: (btn: HTMLButtonElement) => void,
    isMenuTrigger = false,
): HTMLButtonElement {
    const btn = ctx.doc.createElement("button");
    btn.type = "button";
    btn.className = "de-navbar__btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    if (isMenuTrigger) {
        btn.setAttribute("data-menu", "true");
    }
    btn.disabled = disabled;
    btn.appendChild(createSvgIcon(ctx.doc, iconId, "de-navbar__icon"));
    btn.addEventListener("mousedown", (ev) => {
        // 地址栏编辑态下避免 mousedown 先触发 input blur 重建导航栏并吞掉按钮 click
        if (ctx.editingAddress) {
            ev.preventDefault();
        }
    });
    btn.addEventListener("click", (ev) => {
        if (isMenuTrigger) {
            ev.stopPropagation();
        }
        if (!btn.disabled) {
            onClick(btn);
        }
    });
    return btn;
}

export function formatLocationPathString(ctx: ExplorerContext, location: ExplorerLocation): string {
    if (location.kind === "home") {
        return "/";
    }
    if (location.kind === "workspace") {
        return `/${ctx.t("workspace")}`;
    }
    if (location.kind === "notebook") {
        return `/${location.notebookName}`;
    }
    if (location.kind === "doc") {
        const full = formatFullHPath(location.notebookName, location.hPath);
        return full.startsWith("/") ? full : `/${full}`;
    }
    return ctx.formatLocationPathString(location.scope);
}

export async function navigateByPathString(ctx: ExplorerContext, raw: string): Promise<boolean> {
    const navSeq = ++ctx.addressNavSeq;
    const isStale = (): boolean => ctx.destroyed || ctx.addressNavSeq !== navSeq;
    const failWithKeepEdit = (): false => {
        if (isStale()) {
            return false;
        }
        showMessage(ctx.t("msgAddressNotFound", {path: raw}), 4000, "error");
        ctx.editingAddress = true;
        ctx.editingAddressDraft = raw;
        ctx.renderNavBar();
        return false;
    };

    try {
        const parsed = parseAddressInput(raw, {
            home: ctx.t("home"),
            workspace: ctx.t("workspace"),
            thisWorkspace: ctx.t("thisWorkspace"),
        });

        if (parsed.kind === "home") {
            ctx.editingAddress = false;
            ctx.editingAddressDraft = null;
            await ctx.navigateTo({kind: "home"});
            return true;
        }
        if (parsed.kind === "workspace") {
            ctx.editingAddress = false;
            ctx.editingAddressDraft = null;
            await ctx.navigateTo({kind: "workspace"});
            return true;
        }
        if (parsed.kind === "doc-id") {
            const foundById = await api.getDocEntryById(parsed.docId, ctx.notebookNames);
            if (isStale()) {
                return false;
            }
            if (!foundById) {
                return failWithKeepEdit();
            }
            ctx.editingAddress = false;
            ctx.editingAddressDraft = null;
            await ctx.navigateTo({
                kind: "doc",
                notebookId: foundById.notebookId,
                notebookName: foundById.notebookName,
                docId: foundById.id,
                docPath: foundById.path,
                docName: foundById.name,
                hPath: foundById.hPath,
            });
            return true;
        }

        const parts = parsed.segments;
        if (parts.length === 0) {
            ctx.editingAddress = false;
            ctx.editingAddressDraft = null;
            await ctx.navigateTo({kind: "home"});
            return true;
        }

        const nbSeg = parts[0].toLowerCase();
        const nb = ctx.notebooks.find(
            (n) => n.name.toLowerCase() === nbSeg || n.id.toLowerCase() === nbSeg,
        );
        if (!nb) {
            return failWithKeepEdit();
        }
        if (parts.length === 1 || nb.closed) {
            ctx.editingAddress = false;
            ctx.editingAddressDraft = null;
            await ctx.navigateTo({
                kind: "notebook",
                notebookId: nb.id,
                notebookName: nb.name,
            });
            return true;
        }

        let currentPath = "/";
        let matched: ExplorerEntry | null = null;
        for (let i = 1; i < parts.length; i++) {
            const targetSeg = parts[i].toLowerCase();
            const res = await api.listDocsByPath(nb.id, nb.name, currentPath, ctx.settings.showHiddenDocs);
            if (isStale()) {
                return false;
            }
            const found = res.entries.find(
                (entry) =>
                    stripSyExt(entry.name).toLowerCase() === targetSeg
                    || entry.id.toLowerCase() === targetSeg,
            );
            if (!found) {
                matched = null;
                break;
            }
            matched = found;
            currentPath = found.path;
        }

        if (!matched) {
            const fallbackHPath = `/${parts.slice(1).join("/")}`;
            matched = await api.findDocEntryByHPath(nb.id, fallbackHPath, ctx.notebookNames);
            if (isStale()) {
                return false;
            }
        }

        if (!matched) {
            return failWithKeepEdit();
        }

        ctx.editingAddress = false;
        ctx.editingAddressDraft = null;
        await ctx.navigateTo({
            kind: "doc",
            notebookId: nb.id,
            notebookName: nb.name,
            docId: matched.id,
            docPath: matched.path,
            docName: matched.name,
            hPath: matched.hPath,
        });
        return true;
    } catch (error) {
        logger.warn("Address bar navigation failed:", error);
        return failWithKeepEdit();
    }
}

export async function openHistoryMenu(ctx: ExplorerContext, anchor: HTMLElement): Promise<void> {
    const tab = ctx.getActiveTab();
    const labels = {
        home: ctx.t("home"),
        workspace: ctx.t("workspace"),
        searchPrefix: ctx.t("searchPrefix"),
    };
    const docIcons = await loadHistoryDocIcons(ctx, tab.history);
    if (ctx.destroyed || !anchor.isConnected) {
        return;
    }
    const items = tab.history
        .map((loc, idx) => ({loc, idx}))
        .reverse()
        .map(({loc, idx}) => ({
            iconHTML: ctx.buildLocationIconHTML(loc, docIcons),
            label: escapeHtml(getLocationLabel(loc, labels)),
            checked: idx === tab.historyIndex,
            click: () => {
                ctx.cancelSearchDebounce();
                ctx.editingAddress = false;
                ctx.editingAddressDraft = null;
                ctx.renamingId = null;
                tab.historyIndex = idx;
                tab.location = loc;
                tab.searchQuery = loc.kind === "search" ? loc.query : "";
                tab.selectedIds = [];
                tab.selectionAnchorId = null;
                ctx.emitStateChange();
                void ctx.loadTabContent(tab);
            },
        }));
    openPopupMenuAtElement(anchor, items, "docs-explorer-history-menu");
}

/** 批量读取历史记录中文档的图标，失败时统一回退思源默认图标。 */

async function loadHistoryDocIcons(_ctx: ExplorerContext, history: ExplorerLocation[]): Promise<Map<string, string>> {
    const docIds = history.flatMap((loc) => (loc.kind === "doc" ? [loc.docId] : []));
    if (docIds.length === 0) {
        return new Map();
    }
    try {
        return await api.getDocIcons(docIds);
    } catch (error) {
        logger.warn("History menu icon lookup failed, using default icons:", error);
        return new Map();
    }
}

/** 菜单项图标：文档使用自身图标，缺失时按思源设置回退默认图标。 */

export function buildLocationIconHTML(ctx: ExplorerContext, location: ExplorerLocation, docIcons: Map<string, string>): string {
    if (location.kind === "doc") {
        return renderMenuIconHTML(ctx.doc, docIcons.get(location.docId), "file", location.docId);
    }
    if (location.kind === "notebook") {
        const nb = ctx.notebooks.find((item) => item.id === location.notebookId);
        return renderMenuIconHTML(
            ctx.doc,
            nb?.icon,
            nb?.closed && nb?.encrypted ? "lock" : "notebook",
            nb?.id,
        );
    }
    return createSvgIcon(ctx.doc, getLocationIcon(location), "b3-menu__icon").outerHTML;
}

/** 在文档树定位：独立窗口经通信桥交由主窗口执行；主窗内先展开文档树侧边栏，dialog 形态再关闭对话框。 */

export async function openBreadcrumbChildrenMenu(ctx: ExplorerContext, anchor: HTMLElement, seg: BreadcrumbSegment): Promise<void> {
    const scope = seg.childrenScope;
    if (!scope) {
        return;
    }
    try {
        let items: Array<{icon?: string; iconHTML?: string; label: string; click: () => void}> = [];
        if (scope.kind === "workspace") {
            items = ctx.notebooks.map((nb) => ({
                iconHTML: renderMenuIconHTML(
                    ctx.doc,
                    nb.icon,
                    nb.closed && nb.encrypted ? "lock" : "notebook",
                    nb.id,
                ),
                label: escapeHtml(nb.closed ? `${nb.name} (${ctx.t("typeNotebookClosed")})` : nb.name),
                click: () => {
                    void ctx.navigateTo({
                        kind: "notebook",
                        notebookId: nb.id,
                        notebookName: nb.name,
                    });
                },
            }));
        } else if (scope.notebookId) {
            const nb = ctx.notebooks.find((n) => n.id === scope.notebookId);
            if (nb && !nb.closed) {
                const res = await api.listDocsByPath(
                    nb.id,
                    nb.name,
                    scope.docPath || "/",
                    ctx.settings.showHiddenDocs,
                );
                if (ctx.destroyed || !anchor.isConnected) {
                    return;
                }
                items = res.entries.map((entry) => ({
                    iconHTML: renderMenuIconHTML(
                        ctx.doc,
                        entry.icon,
                        entry.subFileCount > 0 ? "folder" : "file",
                        entry.id,
                    ),
                    label: escapeHtml(entry.name),
                    click: () => {
                        void ctx.navigateTo({
                            kind: "doc",
                            notebookId: entry.notebookId,
                            notebookName: entry.notebookName,
                            docId: entry.id,
                            docPath: entry.path,
                            docName: entry.name,
                            hPath: entry.hPath,
                        });
                    },
                }));
            }
        }
        if (ctx.destroyed || !anchor.isConnected) {
            return;
        }
        if (items.length === 0) {
            items = [{label: escapeHtml(ctx.t("emptyFolder")), click: () => {}}];
        }
        openPopupMenuAtElement(anchor, items, "docs-explorer-crumb-menu");
    } catch (error) {
        logger.warn("Breadcrumb children load failed:", error);
    }
}

function exitSearchLocation(ctx: ExplorerContext, scope: ExplorerLocation): void {
    const tab = ctx.getActiveTab();
    if (tab.historyIndex > 0 && isSameLocation(tab.history[tab.historyIndex - 1], scope)) {
        tab.history.splice(tab.historyIndex, 1);
        tab.historyIndex -= 1;
        tab.location = tab.history[tab.historyIndex];
    } else {
        tab.location = scope;
        if (tab.history[tab.historyIndex]) {
            tab.history[tab.historyIndex] = scope;
        }
    }
}

export function handleSearchInput(ctx: ExplorerContext, value: string): void {
    const tab = ctx.getActiveTab();
    tab.searchQuery = value;
    ctx.cancelSearchDebounce();

    if (!value.trim()) {
        ctx.clearSearch();
        return;
    }

    if (!tab.searchRecursive) {
        // 仅当前层实时过滤：直接本地重渲染，并同步命令栏、详情窗格与状态栏避免误操作被隐藏项
        ctx.renderMainPane();
        ctx.renderCommandBar();
        ctx.renderStatusBar();
        void ctx.refreshDetailsForSelection();
        ctx.emitStateChange();
        return;
    }

    const view = ctx.doc.defaultView ?? window;
    ctx.searchDebounceTimer = view.setTimeout(() => {
        ctx.searchDebounceTimer = null;
        if (!ctx.destroyed) {
            ctx.triggerSearchImmediate(value);
        }
    }, 280);
}

export function triggerSearchImmediate(ctx: ExplorerContext, rawQuery: string): void {
    ctx.cancelSearchDebounce();
    const tab = ctx.getActiveTab();
    const query = rawQuery.trim();
    tab.searchQuery = rawQuery;
    if (!query) {
        ctx.clearSearch();
        return;
    }
    const scope = tab.location.kind === "search" ? tab.location.scope : tab.location;
    if (!tab.searchRecursive) {
        if (tab.location.kind === "search") {
            exitSearchLocation(ctx, scope);
            ctx.emitStateChange();
            void ctx.loadTabContent(tab);
        } else {
            ctx.syncSearchBox();
            ctx.emitStateChange();
            ctx.renderMainPane();
            ctx.renderCommandBar();
            ctx.renderStatusBar();
            void ctx.refreshDetailsForSelection();
        }
        return;
    }

    const nextLocation: ExplorerLocation = {
        kind: "search",
        query,
        recursive: true,
        scope,
    };
    if (tab.location.kind === "search") {
        tab.location = nextLocation;
        tab.history[tab.historyIndex] = nextLocation;
    } else {
        const pushed = pushTabHistory(tab.history, tab.historyIndex, nextLocation);
        tab.history = pushed.history;
        tab.historyIndex = pushed.historyIndex;
        tab.location = nextLocation;
    }
    ctx.emitStateChange();
    void ctx.loadTabContent(tab);
}

export function clearSearch(ctx: ExplorerContext, keepFocus = false): void {
    const tab = ctx.getActiveTab();
    ctx.cancelSearchDebounce();
    tab.searchQuery = "";
    if (ctx.searchInputEl) {
        ctx.searchInputEl.value = "";
    }
    if (ctx.searchClearBtnEl) {
        ctx.searchClearBtnEl.classList.add("fn__none");
    }
    if (keepFocus) {
        ctx.searchInputEl?.focus();
    }
    if (tab.location.kind === "search") {
        const backScope = tab.location.scope;
        exitSearchLocation(ctx, backScope);
        ctx.emitStateChange();
        void ctx.loadTabContent(tab);
    } else {
        ctx.emitStateChange();
        ctx.renderNavBar();
        ctx.renderMainPane();
        ctx.renderCommandBar();
        ctx.renderStatusBar();
        void ctx.refreshDetailsForSelection();
    }
}
