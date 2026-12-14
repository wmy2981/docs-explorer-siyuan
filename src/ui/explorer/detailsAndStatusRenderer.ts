import {showMessage} from "siyuan";
import * as api from "../../api/siyuanApi";
import {copyPlainText, createSvgIcon, formatBytes, renderFileTreeIconElement} from "../../utils/format";
import {logger} from "../../utils/logger";
import type {ExplorerContext} from "./context";

export async function refreshDetailsForSelection(ctx: ExplorerContext): Promise<void> {
    if (!ctx.showDetailsPane || ctx.destroyed) {
        return;
    }
    const seq = ++ctx.detailRequestSeq;
    const selected = ctx.getSelectedEntries();
    if (selected.length !== 1) {
        ctx.currentDetail = null;
        ctx.currentDetailEntry = null;
        ctx.detailLoading = false;
        ctx.renderDetailsPane();
        return;
    }

    const single = selected[0];
    ctx.currentDetailEntry = single;
    ctx.currentDetail = null;
    if (single.kind === "notebook") {
        ctx.detailLoading = false;
        ctx.renderDetailsPane();
        return;
    }

    ctx.detailLoading = true;
    ctx.renderDetailsPane();
    try {
        const detail = await api.getDocDetail(single.id, single);
        if (ctx.destroyed || seq !== ctx.detailRequestSeq) {
            return;
        }
        ctx.currentDetail = detail;
    } catch (error) {
        logger.warn("Failed to load doc detail:", error);
        if (seq === ctx.detailRequestSeq) {
            ctx.currentDetail = null;
        }
    } finally {
        if (!ctx.destroyed && seq === ctx.detailRequestSeq) {
            ctx.detailLoading = false;
            ctx.renderDetailsPane();
        }
    }
}

export function renderDetailsPane(ctx: ExplorerContext): void {
    if (!ctx.showDetailsPane) {
        ctx.lastDetailsSelectionKey = "";
        return;
    }
    ctx.detailsPaneEl.replaceChildren();
    const selected = ctx.getSelectedEntries();
    const selectionKey = selected.map((e) => e.id).join(",");
    const shouldAnimateDetails = selectionKey !== ctx.lastDetailsSelectionKey;
    ctx.lastDetailsSelectionKey = selectionKey;
    const detailsHost = ctx.doc.createElement("div");
    detailsHost.className = `de-details__inner${shouldAnimateDetails ? " de-details__body--enter" : ""}`;
    ctx.detailsPaneEl.appendChild(detailsHost);

    if (selected.length === 0) {
        const empty = ctx.doc.createElement("div");
        empty.className = "de-details__empty";
        empty.appendChild(createSvgIcon(ctx.doc, "iconInfo", "de-details__empty-icon"));
        const text = ctx.doc.createElement("p");
        text.textContent = ctx.t("detailsNoSelection");
        empty.appendChild(text);
        detailsHost.appendChild(empty);
        return;
    }

    if (selected.length > 1) {
        const multi = ctx.doc.createElement("div");
        multi.className = "de-details__multi";
        multi.appendChild(createSvgIcon(ctx.doc, "iconFilesRoot", "de-details__hero-icon"));
        const title = ctx.doc.createElement("h3");
        title.textContent = ctx.t("detailsMultiSelected", {count: selected.length});
        const totalBytes = selected.reduce((sum, item) => sum + item.size, 0);
        const sub = ctx.doc.createElement("p");
        sub.className = "de-details__muted";
        sub.textContent = ctx.t("detailsMultiTotalSize", {
            size: formatBytes(totalBytes),
        });
        multi.append(title, sub);
        detailsHost.appendChild(multi);
        return;
    }

    const selectedEntry = selected[0];
    const entry = ctx.currentDetailEntry?.id === selectedEntry.id ? ctx.currentDetailEntry : selectedEntry;
    const matchedDetail = ctx.currentDetail?.id === entry.id ? ctx.currentDetail : null;
    const header = ctx.doc.createElement("div");
    header.className = "de-details__header";
    header.appendChild(
        renderFileTreeIconElement(
            ctx.doc,
            matchedDetail?.icon || entry.icon,
            ctx.getDefaultIconKind(entry),
            "de-details__hero",
            entry.id,
        ),
    );

    const titleEl = ctx.doc.createElement("h3");
    titleEl.className = "de-details__title";
    titleEl.textContent = matchedDetail?.title || entry.name;
    header.appendChild(titleEl);

    const subType = ctx.doc.createElement("div");
    subType.className = "de-details__subtitle";
    subType.textContent = ctx.getEntryTypeLabel(entry);
    header.appendChild(subType);

    if (entry.kind === "doc") {
        const actions = ctx.doc.createElement("div");
        actions.className = "de-details__actions";

        const primaryOpen = ctx.getPrimaryOpenMeta();
        const openBtn = ctx.doc.createElement("button");
        openBtn.type = "button";
        openBtn.className = "b3-button b3-button--outline b3-button--focus-visible de-details__action-btn";
        openBtn.title = ctx.t("openDocWithMode", {mode: primaryOpen.label});
        openBtn.appendChild(createSvgIcon(ctx.doc, primaryOpen.icon, "de-btn-icon"));
        const openBtnLabel = ctx.doc.createElement("span");
        openBtnLabel.textContent = ctx.t("openDoc");
        openBtn.appendChild(openBtnLabel);
        openBtn.addEventListener("click", () => ctx.openDocInSiYuan(entry, primaryOpen.mode));
        actions.appendChild(openBtn);

        const secondaryOpen = ctx.getSecondaryOpenMeta();
        const secondaryOpenBtn = ctx.doc.createElement("button");
        secondaryOpenBtn.type = "button";
        secondaryOpenBtn.className = "b3-button b3-button--text b3-button--focus-visible de-details__action-btn";
        secondaryOpenBtn.textContent = secondaryOpen.label;
        secondaryOpenBtn.addEventListener("click", () => ctx.openDocInSiYuan(entry, secondaryOpen.mode));
        actions.appendChild(secondaryOpenBtn);

        if (entry.subFileCount > 0) {
            const enterBtn = ctx.doc.createElement("button");
            enterBtn.type = "button";
            enterBtn.className = "b3-button b3-button--text b3-button--focus-visible de-details__action-btn";
            enterBtn.textContent = ctx.t("enterFolder");
            enterBtn.addEventListener("click", () => {
                void ctx.navigateTo({
                    kind: "doc",
                    notebookId: entry.notebookId,
                    notebookName: entry.notebookName,
                    docId: entry.id,
                    docPath: entry.path,
                    docName: entry.name,
                    hPath: entry.hPath,
                });
            });
            actions.appendChild(enterBtn);
        }
        header.appendChild(actions);
    }

    detailsHost.appendChild(header);

    // 元信息属性表
    const propsSection = ctx.doc.createElement("div");
    propsSection.className = "de-details__section";
    const propsHeading = ctx.doc.createElement("div");
    propsHeading.className = "de-details__section-title";
    propsHeading.textContent = ctx.t("detailsProperties");
    propsSection.appendChild(propsHeading);

    const propList = ctx.doc.createElement("dl");
    propList.className = "de-details__props";

    const detail = matchedDetail;
    const rows: Array<{label: string; value: string; code?: boolean; copyable?: boolean}> =
        entry.kind === "notebook"
            ? [
                {label: ctx.t("detailsNotebook"), value: entry.notebookName},
                {label: ctx.t("detailsNotebookId"), value: entry.id, code: true, copyable: true},
            ]
            : [
                {label: ctx.t("detailsNotebook"), value: detail?.notebookName || entry.notebookName},
                {label: ctx.t("detailsPath"), value: detail?.hPath || entry.hPath},
                {label: ctx.t("detailsModified"), value: detail?.hMtime || entry.hMtime},
                {label: ctx.t("detailsCreated"), value: detail?.hCtime || entry.hCtime},
                {label: ctx.t("colSubDocs"), value: String(detail?.subFileCount ?? entry.subFileCount)},
                {label: ctx.t("detailsRefs"), value: detail ? String(detail.refCount) : "—"},
                {label: ctx.t("detailsAlias"), value: detail?.alias || entry.alias},
                {label: ctx.t("detailsBookmark"), value: detail?.bookmark || entry.bookmark},
                {label: ctx.t("detailsMemo"), value: detail?.memo || entry.memo},
                {label: ctx.t("detailsDocId"), value: entry.id, code: true, copyable: true},
            ];

    for (const row of rows) {
        if (!row.value) {
            continue;
        }
        const dt = ctx.doc.createElement("dt");
        dt.textContent = row.label;
        const dd = ctx.doc.createElement("dd");
        if (row.copyable) {
            const copyRow = ctx.doc.createElement("span");
            copyRow.className = "de-prop-copy-row";
            const valueEl = ctx.doc.createElement(row.code ? "code" : "span");
            if (row.code) {
                valueEl.className = "fn__code de-inline-code";
            }
            valueEl.textContent = row.value;
            const copyBtn = ctx.doc.createElement("button");
            copyBtn.type = "button";
            copyBtn.className = "de-prop-copy-btn";
            copyBtn.title = ctx.t("copyId");
            copyBtn.setAttribute("aria-label", ctx.t("copyId"));
            copyBtn.appendChild(createSvgIcon(ctx.doc, "iconCopy", "de-prop-copy-btn__icon"));
            copyBtn.addEventListener("click", (ev) => {
                ev.stopPropagation();
                void copyPlainText(ctx.doc, row.value).then((ok) => {
                    if (ok) {
                        showMessage(ctx.t("msgIdCopied"), 2000);
                    }
                });
            });
            copyRow.append(valueEl, copyBtn);
            dd.appendChild(copyRow);
        } else if (row.code) {
            const codeEl = ctx.doc.createElement("code");
            codeEl.className = "fn__code de-inline-code";
            codeEl.textContent = row.value;
            dd.appendChild(codeEl);
        } else {
            dd.textContent = row.value;
        }
        dd.title = row.value;
        propList.append(dt, dd);
    }

    const tags = detail?.tags ?? entry.tags;
    if (tags.length > 0) {
        const dt = ctx.doc.createElement("dt");
        dt.textContent = ctx.t("detailsTags");
        const dd = ctx.doc.createElement("dd");
        dd.className = "de-details__tags";
        for (const tag of tags) {
            const chip = ctx.doc.createElement("span");
            chip.className = "de-tag-chip";
            chip.textContent = `#${tag}`;
            dd.appendChild(chip);
        }
        propList.append(dt, dd);
    }

    propsSection.appendChild(propList);
    detailsHost.appendChild(propsSection);

    // 正文摘要预览
    if (entry.kind === "doc") {
        const previewSection = ctx.doc.createElement("div");
        previewSection.className = "de-details__section de-details__section--preview";
        const previewTitle = ctx.doc.createElement("div");
        previewTitle.className = "de-details__section-title";
        previewTitle.textContent = ctx.t("detailsPreview");
        previewSection.appendChild(previewTitle);

        const body = ctx.doc.createElement("div");
        body.className = "de-details__preview-text";
        if (ctx.detailLoading) {
            body.textContent = ctx.t("loading");
        } else {
            body.textContent = detail?.previewText || ctx.t("detailsNoPreview");
        }
        previewSection.appendChild(body);
        detailsHost.appendChild(previewSection);
    }
}

export function renderStatusBar(ctx: ExplorerContext): void {
    const tab = ctx.getActiveTab();
    const visible = ctx.getAllVisibleEntries(tab);
    ctx.statusbarEl.replaceChildren();

    const left = ctx.doc.createElement("div");
    left.className = "de-statusbar__left";
    left.setAttribute("aria-live", "polite");
    const parts = [ctx.t("itemsCount", {count: visible.length})];
    const selectedVisibleCount = ctx.getSelectedEntries().length;
    if (selectedVisibleCount > 0) {
        parts.push(ctx.t("selectedCount", {count: selectedVisibleCount}));
    }
    if (tab.loading) {
        parts.push(ctx.t("loading"));
    }
    left.textContent = parts.join("  |  ");

    const right = ctx.doc.createElement("div");
    right.className = "de-statusbar__right";

    const detailsBtn = ctx.doc.createElement("button");
    detailsBtn.type = "button";
    detailsBtn.className = `de-statusbar__view-btn${tab.viewMode === "details" ? " is-active" : ""}`;
    detailsBtn.setAttribute("aria-pressed", String(tab.viewMode === "details"));
    detailsBtn.title = ctx.t("viewDetails");
    detailsBtn.appendChild(createSvgIcon(ctx.doc, "iconList", "de-statusbar__icon"));
    detailsBtn.addEventListener("click", () => {
        tab.viewMode = "details";
        ctx.pendingContentTransition = "view";
        ctx.emitStateChange();
        ctx.renderMainPane();
        ctx.renderStatusBar();
    });

    const largeBtn = ctx.doc.createElement("button");
    largeBtn.type = "button";
    largeBtn.className = `de-statusbar__view-btn${tab.viewMode === "large-icons" ? " is-active" : ""}`;
    largeBtn.setAttribute("aria-pressed", String(tab.viewMode === "large-icons"));
    largeBtn.title = ctx.t("viewLargeIcons");
    largeBtn.appendChild(createSvgIcon(ctx.doc, "iconLayoutGrid", "de-statusbar__icon"));
    largeBtn.addEventListener("click", () => {
        tab.viewMode = "large-icons";
        ctx.pendingContentTransition = "view";
        ctx.emitStateChange();
        ctx.renderMainPane();
        ctx.renderStatusBar();
    });

    right.append(detailsBtn, largeBtn);
    ctx.statusbarEl.append(left, right);
}
