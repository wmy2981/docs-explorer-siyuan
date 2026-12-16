import {createSvgIcon} from "../../utils/format";
import {buildSortSubmenu, buildViewSubmenu, openPopupMenuAtElement} from "../contextMenu";
import type {ExplorerContext} from "./context";

function createCmdSeparator(doc: Document): HTMLElement {
    const sep = doc.createElement("span");
    sep.className = "de-cmdbar__sep";
    return sep;
}

function createCmdIconBtn(
    doc: Document,
    iconId: string,
    title: string,
    disabled: boolean,
    onClick: () => void,
    danger = false,
    isMenuTrigger = false,
): HTMLButtonElement {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = `de-cmdbar__btn de-cmdbar__btn--icon${danger ? " de-cmdbar__btn--danger" : ""}`;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    if (isMenuTrigger) {
        btn.setAttribute("data-menu", "true");
        btn.setAttribute("aria-haspopup", "menu");
    }
    btn.disabled = disabled;
    btn.appendChild(createSvgIcon(doc, iconId, "de-cmdbar__icon"));
    btn.addEventListener("click", (ev) => {
        if (isMenuTrigger) {
            ev.stopPropagation();
        }
        if (!btn.disabled) {
            onClick();
        }
    });
    return btn;
}

function createCmdTextBtn(
    doc: Document,
    iconId: string,
    label: string,
    withCaret: boolean,
    onClick: () => void,
    isMenuTrigger = false,
): HTMLButtonElement {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "de-cmdbar__btn";
    btn.title = label;
    if (isMenuTrigger) {
        btn.setAttribute("data-menu", "true");
        btn.setAttribute("aria-haspopup", "menu");
    }
    btn.appendChild(createSvgIcon(doc, iconId, "de-cmdbar__icon"));
    const span = doc.createElement("span");
    span.textContent = label;
    btn.appendChild(span);
    if (withCaret) {
        btn.appendChild(createSvgIcon(doc, "iconDown", "de-cmdbar__caret"));
    }
    btn.addEventListener("click", (ev) => {
        if (isMenuTrigger) {
            ev.stopPropagation();
        }
        onClick();
    });
    return btn;
}

export function renderCommandBar(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const selected = ctx.getSelectedEntries();
    const selectedDocs = selected.filter((e) => e.kind === "doc");
    const single = selected.length === 1 ? selected[0] : null;
    const canCreateDoc = ctx.canCreateDocInCurrentLocation();

    ctx.cmdbarEl.replaceChildren();

    const leftGroup = ctx.doc.createElement("div");
    leftGroup.className = "de-cmdbar__group";

    // 新建下拉按钮
    const newBtn = ctx.doc.createElement("button");
    newBtn.type = "button";
    newBtn.className = "de-cmdbar__btn de-cmdbar__btn--primary";
    newBtn.setAttribute("data-menu", "true");
    newBtn.setAttribute("aria-haspopup", "menu");
    newBtn.appendChild(createSvgIcon(ctx.doc, "iconAdd", "de-cmdbar__icon"));
    const newLabel = ctx.doc.createElement("span");
    newLabel.textContent = ctx.t("newItem");
    newBtn.appendChild(newLabel);
    newBtn.appendChild(createSvgIcon(ctx.doc, "iconDown", "de-cmdbar__caret"));
    newBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const items = [
            {
                icon: "iconAddDoc",
                label: ctx.t("newDoc"),
                disabled: !canCreateDoc,
                click: () => void ctx.promptCreateDoc(),
            },
            {
                icon: "iconAddDoc",
                label: ctx.t("newSubDoc"),
                disabled: !(single && single.kind === "doc"),
                click: () => {
                    if (single && single.kind === "doc") {
                        void ctx.promptCreateDoc(single);
                    }
                },
            },
            {type: "separator" as const},
            {
                icon: "iconNewNoteBook",
                label: ctx.t("newNotebook"),
                click: () => void ctx.promptCreateNotebook(),
            },
        ];
        openPopupMenuAtElement(newBtn, items, "docs-explorer-new-menu");
    });
    leftGroup.appendChild(newBtn);

    leftGroup.appendChild(createCmdSeparator(ctx.doc));

    const undoAction = ctx.undoManager.peek();
    const undoTitle = undoAction
        ? `${ctx.t("undoWithAction", {action: undoAction.label})} (Ctrl+Z)`
        : `${ctx.t("undo")} (Ctrl+Z)`;

    const primaryOpen = ctx.getPrimaryOpenMeta();

    const selectedPasteTarget = !canCreateDoc
        && single
        && (single.kind === "doc" || (single.kind === "notebook" && !single.closed))
        ? single
        : undefined;

    // 剪切、复制、粘贴、重命名、打开、复制链接、撤销、删除
    leftGroup.append(
        createCmdIconBtn(ctx.doc, "iconCut", ctx.t("cut"), selectedDocs.length === 0, () => {
            ctx.setClipboard("cut", selectedDocs);
        }),
        createCmdIconBtn(ctx.doc, "iconCopy", ctx.t("copy"), selectedDocs.length === 0, () => {
            ctx.setClipboard("copy", selectedDocs);
        }),
        createCmdIconBtn(
            ctx.doc,
            "iconPaste",
            ctx.t("paste"),
            !ctx.canPaste() || (!canCreateDoc && !selectedPasteTarget),
            () => {
                void ctx.pasteItems(selectedPasteTarget);
            },
        ),
        createCmdIconBtn(
            ctx.doc,
            "iconEdit",
            ctx.t("rename"),
            !(single && (single.kind === "doc" || !single.closed)),
            () => {
                if (single) {
                    ctx.startRename(single);
                }
            },
        ),
        createCmdIconBtn(
            ctx.doc,
            primaryOpen.icon,
            ctx.t("openDocWithMode", {mode: primaryOpen.label}),
            !(single && single.kind === "doc"),
            () => {
                if (single && single.kind === "doc") {
                    ctx.openDocInSiYuan(single, primaryOpen.mode);
                }
            },
        ),
        createCmdIconBtn(
            ctx.doc,
            "iconLink",
            ctx.t("copyLink"),
            !(single && single.kind === "doc"),
            () => {
                if (single && single.kind === "doc") {
                    void ctx.copyEntriesAs([single], "protocolMd");
                }
            },
        ),
        createCmdIconBtn(
            ctx.doc,
            "iconUndo",
            undoTitle,
            !undoAction || ctx.undoing,
            () => {
                void ctx.performUndo();
            },
        ),
        createCmdIconBtn(
            ctx.doc,
            "iconTrashcan",
            ctx.t("delete"),
            selectedDocs.length === 0,
            () => {
                void ctx.deleteDocs(selectedDocs);
            },
            true,
        ),
    );

    leftGroup.appendChild(createCmdSeparator(ctx.doc));

    const actions = ctx.buildContextMenuActions();

    // 排序菜单按钮
    const sortBtn = createCmdTextBtn(
        ctx.doc,
        "iconSort",
        ctx.t("sortMenu"),
        true,
        () => {
            openPopupMenuAtElement(
                sortBtn,
                buildSortSubmenu(tab.sortField, tab.sortOrder, tab.groupBy, actions),
                "docs-explorer-sort-menu",
            );
        },
        true,
    );

    // 视图菜单按钮
    const viewBtn = createCmdTextBtn(
        ctx.doc,
        "iconLayoutGrid",
        ctx.t("viewMenu"),
        true,
        () => {
            openPopupMenuAtElement(
                viewBtn,
                buildViewSubmenu(tab.viewMode, tab.compactMode, actions),
                "docs-explorer-view-menu",
            );
        },
        true,
    );

    // 更多操作菜单
    const moreBtn = createCmdIconBtn(
        ctx.doc,
        "iconMore",
        ctx.t("moreMenu"),
        false,
        () => {
            openPopupMenuAtElement(
                moreBtn,
                [
                    {
                        icon: "iconSelectAll",
                        label: ctx.t("selectAll"),
                        accelerator: "Ctrl+A",
                        click: () => ctx.selectAll(),
                    },
                    {
                        icon: "iconCheck",
                        label: ctx.t("invertSelection"),
                        click: () => ctx.invertSelection(),
                    },
                    {type: "separator"},
                    {
                        icon: "iconFocus",
                        label: ctx.t("locateInFileTree"),
                        disabled: !(single && single.kind === "doc"),
                        click: () => {
                            if (single && single.kind === "doc") {
                                void ctx.revealInDocTree(single.id);
                            }
                        },
                    },
                    {type: "separator"},
                    {
                        icon: "iconSettings",
                        label: ctx.t("openSettings"),
                        click: () => ctx.onOpenSettings(),
                    },
                ],
                "docs-explorer-more-menu",
            );
        },
        false,
        true,
    );

    const multiSelectBtn = createCmdIconBtn(
        ctx.doc,
        "iconCheck",
        ctx.t("multiSelectMode"),
        false,
        () => {
            ctx.touchMultiSelectMode = !ctx.touchMultiSelectMode;
            ctx.renderCommandBar();
        },
    );
    multiSelectBtn.setAttribute("aria-pressed", String(ctx.touchMultiSelectMode));
    if (ctx.touchMultiSelectMode) {
        multiSelectBtn.classList.add("is-active");
    }

    leftGroup.append(sortBtn, viewBtn, multiSelectBtn, moreBtn);

    const rightGroup = ctx.doc.createElement("div");
    rightGroup.className = "de-cmdbar__group";
    const detailsBtn = createCmdTextBtn(
        ctx.doc,
        "iconPanelRight",
        ctx.t("detailsPane"),
        false,
        () => {
            ctx.showDetailsPane = !ctx.showDetailsPane;
            ctx.applyPaneWidths();
            ctx.renderCommandBar();
            ctx.emitStateChange();
            if (ctx.showDetailsPane) {
                void ctx.refreshDetailsForSelection();
            } else {
                ctx.renderDetailsPane();
            }
        },
    );
    detailsBtn.setAttribute("aria-pressed", String(ctx.showDetailsPane));
    if (ctx.showDetailsPane) {
        detailsBtn.classList.add("is-active");
    }
    rightGroup.appendChild(detailsBtn);

    ctx.cmdbarEl.append(leftGroup, rightGroup);
}
