import {
    SettingsPanel,
    type CustomFieldHandle,
    type CustomFieldRenderContext,
    type PanelActionContext,
} from "@wmy2981/plugin-settings-panel-siyuan";
import type {Plugin} from "siyuan";
import enLocale from "../i18n/en.json";
import zhCNLocale from "../i18n/zh-CN.json";
import zhTWLocale from "../i18n/zh-TW.json";
import {isOpenWindowSupported} from "../plugin/hostHelpers";
import {
    DEFAULT_DOC_OPEN_MODES,
    DOC_OPEN_MODES,
    SETTINGS_CATEGORIES,
    buildSettingsItems,
    cloneDocOpenModes,
    getDocOpenModeMeta,
    normalizeDocOpenModes,
    normalizeImportedSettingsPayload,
    settingsPanelLogger,
    type SettingsStore,
} from "../state/settings";
import type {DocOpenMode, DocOpenModesByContainer, OpenContainerMode, PluginSettings} from "../types";
import {copyPlainText} from "../utils/format";
import {isNativeElectronWindowSupported} from "../utils/nativeWindow";
import {bindInputContextMenu} from "./contextMenu/inputMenu";

export type I18nMap = Record<string, string>;

export function formatI18n(template: string, vars?: Record<string, string | number>): string {
    if (!vars) {
        return template;
    }
    return template.replace(/\$\{(\w+)\}/g, (_match, key: string) => {
        const value = vars[key];
        return value === undefined ? "" : String(value);
    });
}

const CONTAINER_GROUPS: ReadonlyArray<{mode: OpenContainerMode; titleKey: string}> = [
    {mode: "tab", titleKey: "settingContainerTab"},
    {mode: "dialog", titleKey: "settingContainerDialog"},
    {mode: "window", titleKey: "settingContainerWindow"},
];

const PANEL_CUSTOM_CSS = `
.de-open-modes-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
}
.de-open-modes-panel__hint {
    padding: 8px 12px;
    border-radius: var(--b3-border-radius);
    background-color: var(--b3-theme-surface);
    color: var(--b3-theme-on-surface-light);
    font-size: 12px;
    line-height: 1.5;
}
.de-open-modes-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--b3-border-color);
    border-radius: var(--b3-border-radius);
    background-color: var(--b3-theme-surface);
}
.de-open-modes-group__title {
    font-size: 13px;
    font-weight: 600;
    color: var(--b3-theme-on-background);
}
.de-open-modes-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
}
.de-open-modes-row__label {
    font-size: 13px;
    color: var(--b3-theme-on-surface);
    flex-shrink: 0;
}
.b3-select.de-open-modes-select {
    width: 240px;
    max-width: 100%;
    padding-right: 28px;
}
.de-open-modes-panel__footer {
    display: flex;
    justify-content: flex-end;
    padding-top: 2px;
}
.de-settings-import {
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.de-settings-import__hint {
    font-size: 12px;
    line-height: 1.5;
    color: var(--b3-theme-on-surface-light);
}
.de-settings-import__textarea {
    width: 100%;
    box-sizing: border-box;
    font-family: var(--b3-font-family-code);
    font-size: 12px;
    line-height: 1.5;
    resize: vertical;
}
.de-settings-import__action {
    align-items: center;
}
.de-settings-import__file {
    display: none;
}
`;

/** 汇集三语中与文档打开方式自绘卡片相关的检索关键词，支持跨语言搜索。 */
function buildDocOpenModesSearchText(): string {
    const keys = [
        "settingContainerTab",
        "settingContainerDialog",
        "settingContainerWindow",
        "settingPrimaryOpenMode",
        "settingSecondaryOpenMode",
        "settingDocOpenModesReset",
        ...DOC_OPEN_MODES.map((mode) => getDocOpenModeMeta(mode).labelKey),
    ];
    const locales: readonly Record<string, string>[] = [enLocale, zhCNLocale, zhTWLocale];
    const terms = new Set<string>();
    for (const locale of locales) {
        for (const key of keys) {
            const value = locale[key];
            if (value) {
                terms.add(value);
            }
        }
    }
    return [...terms].join(" ");
}

/** 自绘「文档打开方式」三卡片分组布局，风格与旧版独立子弹窗保持一致。 */
function renderDocOpenModesCustomField(
    initialCtx: CustomFieldRenderContext,
    options: {
        openWindowSupported: boolean;
        t: (key: string) => string;
    },
): CustomFieldHandle {
    const {openWindowSupported, t} = options;
    const doc = initialCtx.ownerDocument;
    let latestCtx = initialCtx;

    const root = doc.createElement("div");
    root.className = "de-open-modes-panel";

    if (!openWindowSupported) {
        const hint = doc.createElement("div");
        hint.className = "de-open-modes-panel__hint";
        hint.textContent = t("settingOpenWindowUnsupportedHint");
        root.appendChild(hint);
    }

    const selects: Record<OpenContainerMode, {primary: HTMLSelectElement; secondary: HTMLSelectElement}> =
        {} as Record<OpenContainerMode, {primary: HTMLSelectElement; secondary: HTMLSelectElement}>;
    const cleanups: Array<() => void> = [];

    const readModesFromSelects = (): DocOpenModesByContainer => ({
        tab: {
            primary: (selects.tab.primary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.tab.primary,
            secondary: (selects.tab.secondary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.tab.secondary,
        },
        dialog: {
            primary: (selects.dialog.primary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.dialog.primary,
            secondary: (selects.dialog.secondary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.dialog.secondary,
        },
        window: {
            primary: (selects.window.primary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.window.primary,
            secondary: (selects.window.secondary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.window.secondary,
        },
    });

    const syncSelects = (modes: DocOpenModesByContainer, disabled: boolean): void => {
        for (const group of CONTAINER_GROUPS) {
            const pair = selects[group.mode];
            pair.primary.value = modes[group.mode].primary;
            pair.secondary.value = modes[group.mode].secondary;
            pair.primary.disabled = disabled;
            pair.secondary.disabled = disabled;
        }
    };

    const persistModes = (nextModes: DocOpenModesByContainer, onSuccess?: () => void): void => {
        if (latestCtx.disabled) {
            return;
        }
        void latestCtx
            .setValue(nextModes)
            .then(() => {
                onSuccess?.();
            })
            .catch(() => {
                const reverted = normalizeDocOpenModes(latestCtx.actionContext.configOf(latestCtx.itemId).modes);
                syncSelects(reverted, latestCtx.disabled);
                latestCtx.actionContext.showMessage(t("msgSaveSettingsFailed"), 4000, "error");
            });
    };

    const createModeSelect = (
        containerMode: OpenContainerMode,
        slot: "primary" | "secondary",
        selectedValue: DocOpenMode,
    ): HTMLSelectElement => {
        const select = doc.createElement("select");
        select.className = "b3-select de-open-modes-select";
        select.dataset.container = containerMode;
        select.dataset.slot = slot;
        select.disabled = initialCtx.disabled;
        for (const openMode of DOC_OPEN_MODES) {
            const meta = getDocOpenModeMeta(openMode);
            const opt = doc.createElement("option");
            opt.value = openMode;
            const baseLabel = t(meta.labelKey);
            opt.textContent = !openWindowSupported && openMode === "new-window"
                ? formatI18n(t("settingOpenWindowFallbackOption"), {label: baseLabel})
                : baseLabel;
            select.appendChild(opt);
        }
        select.value = selectedValue;
        const onChange = (): void => {
            persistModes(readModesFromSelects());
        };
        select.addEventListener("change", onChange);
        cleanups.push(() => select.removeEventListener("change", onChange));
        return select;
    };

    const initialModes = normalizeDocOpenModes(initialCtx.value);

    for (const group of CONTAINER_GROUPS) {
        const section = doc.createElement("section");
        section.className = "de-open-modes-group";
        section.dataset.containerMode = group.mode;

        const title = doc.createElement("div");
        title.className = "de-open-modes-group__title";
        title.textContent = t(group.titleKey);
        section.appendChild(title);

        const primarySelect = createModeSelect(group.mode, "primary", initialModes[group.mode].primary);
        const secondarySelect = createModeSelect(group.mode, "secondary", initialModes[group.mode].secondary);
        selects[group.mode] = {primary: primarySelect, secondary: secondarySelect};

        const buildRow = (labelText: string, selectEl: HTMLSelectElement): HTMLElement => {
            const row = doc.createElement("label");
            row.className = "de-open-modes-row";
            const label = doc.createElement("span");
            label.className = "de-open-modes-row__label";
            label.textContent = labelText;
            row.append(label, selectEl);
            return row;
        };

        section.append(
            buildRow(t("settingPrimaryOpenMode"), primarySelect),
            buildRow(t("settingSecondaryOpenMode"), secondarySelect),
        );
        root.appendChild(section);
    }

    const footer = doc.createElement("div");
    footer.className = "de-open-modes-panel__footer";
    const resetBtn = doc.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "b3-button b3-button--outline";
    resetBtn.dataset.action = "reset";
    resetBtn.textContent = t("settingDocOpenModesReset");
    resetBtn.disabled = initialCtx.disabled;
    const onReset = (): void => {
        if (resetBtn.disabled || latestCtx.disabled) {
            return;
        }
        resetBtn.disabled = true;
        const defaults = cloneDocOpenModes(DEFAULT_DOC_OPEN_MODES);
        void latestCtx
            .setValue(defaults)
            .then(() => {
                syncSelects(defaults, latestCtx.disabled);
                latestCtx.actionContext.showMessage(t("msgDocOpenModesReset"), 2500);
            })
            .catch(() => {
                const reverted = normalizeDocOpenModes(latestCtx.actionContext.configOf(latestCtx.itemId).modes);
                syncSelects(reverted, latestCtx.disabled);
                latestCtx.actionContext.showMessage(t("msgSaveSettingsFailed"), 4000, "error");
            })
            .finally(() => {
                if (resetBtn.isConnected) {
                    resetBtn.disabled = latestCtx.disabled;
                }
            });
    };
    resetBtn.addEventListener("click", onReset);
    cleanups.push(() => resetBtn.removeEventListener("click", onReset));
    footer.appendChild(resetBtn);
    root.appendChild(footer);

    initialCtx.container.replaceChildren(root);

    return {
        update: (nextCtx) => {
            latestCtx = nextCtx;
            const nextModes = normalizeDocOpenModes(nextCtx.value);
            syncSelects(nextModes, nextCtx.disabled);
            resetBtn.disabled = nextCtx.disabled;
        },
        destroy: () => {
            while (cleanups.length > 0) {
                cleanups.pop()?.();
            }
        },
    };
}

export interface SettingsPanelHandle {
    panel: SettingsPanel;
    open: () => void;
    sync: () => void;
    close: () => void;
    dispose: () => void;
}

export interface ExplorerSettingsPanelOptions {
    plugin: Plugin;
    store: SettingsStore;
    i18n: I18nMap;
    onChanged?: (next: PluginSettings) => void;
    onResetSession?: () => Promise<void> | void;
    onClosed?: () => void;
    nativeWindowSupported?: boolean;
    openWindowSupported?: boolean;
}

async function handleExportSettings(ctx: PanelActionContext): Promise<void> {
    const exported = await ctx.exportConfigs();
    const jsonText = JSON.stringify(exported, null, 2);
    const doc = ctx.ownerDocument ?? document;
    const win = doc.defaultView ?? window;

    let downloaded = false;
    try {
        if (typeof Blob !== "undefined" && typeof win.URL?.createObjectURL === "function") {
            const blob = new Blob([jsonText], {type: "application/json;charset=utf-8"});
            const url = win.URL.createObjectURL(blob);
            const anchor = doc.createElement("a");
            anchor.href = url;
            anchor.download = "docs-explorer-settings.json";
            anchor.style.display = "none";
            doc.body?.appendChild(anchor);
            anchor.click();
            anchor.remove();
            win.URL.revokeObjectURL(url);
            downloaded = true;
        }
    } catch {
        downloaded = false;
    }

    if (!downloaded) {
        const copied = await copyPlainText(doc, jsonText);
        if (copied) {
            ctx.showMessage(ctx.i18n("msgSettingsExportedClipboard"), 2500);
            return;
        }
    }
    ctx.showMessage(ctx.i18n("msgSettingsExported"), 2500);
}

function handleImportSettings(ctx: PanelActionContext, t: (key: string) => string): void {
    let removeUnload: (() => void) | null = null;
    const dialog = ctx.openDialog({
        title: t("settingImportDialogTitle"),
        width: "520px",
        destroyCallback: () => {
            removeUnload?.();
            removeUnload = null;
        },
        content: `<div class="b3-dialog__content de-settings-import">
    <div class="de-settings-import__hint"></div>
    <textarea class="b3-text-field de-settings-import__textarea" rows="8" spellcheck="false"></textarea>
    <input type="file" class="de-settings-import__file" accept=".json,application/json" />
</div>
<div class="b3-dialog__action de-settings-import__action">
    <button type="button" class="b3-button b3-button--outline" data-action="choose-file"></button>
    <div class="fn__flex-1"></div>
    <button type="button" class="b3-button b3-button--cancel" data-action="cancel"></button>
    <div class="fn__space"></div>
    <button type="button" class="b3-button b3-button--text" data-action="confirm"></button>
</div>`,
    });
    removeUnload = ctx.onUnload(() => dialog.destroy());

    const hintEl = dialog.element.querySelector<HTMLElement>(".de-settings-import__hint");
    const textarea = dialog.element.querySelector<HTMLTextAreaElement>(".de-settings-import__textarea");
    const fileInput = dialog.element.querySelector<HTMLInputElement>(".de-settings-import__file");
    const chooseBtn = dialog.element.querySelector<HTMLButtonElement>('[data-action="choose-file"]');
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>('[data-action="cancel"]');
    const confirmBtn = dialog.element.querySelector<HTMLButtonElement>('[data-action="confirm"]');

    if (hintEl) {
        hintEl.textContent = t("settingImportDialogHint");
    }
    if (textarea) {
        textarea.placeholder = t("settingImportDialogPlaceholder");
        bindInputContextMenu(textarea, {t});
    }
    if (chooseBtn) {
        chooseBtn.textContent = t("settingImportChooseFile");
    }
    if (cancelBtn) {
        cancelBtn.textContent = t("cancel");
    }
    if (confirmBtn) {
        confirmBtn.textContent = t("settingImportConfirm");
    }

    chooseBtn?.addEventListener("click", () => {
        fileInput?.click();
    });

    fileInput?.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (!file || !textarea) {
            return;
        }
        void file.text().then(
            (text) => {
                textarea.value = text;
            },
            () => {
                ctx.showMessage(t("msgSettingsImportInvalid"), 3500, "error");
            },
        );
    });

    cancelBtn?.addEventListener("click", () => {
        dialog.destroy();
    });

    confirmBtn?.addEventListener("click", () => {
        if (!textarea || confirmBtn.disabled) {
            return;
        }
        const rawText = textarea.value.trim();
        if (!rawText) {
            ctx.showMessage(t("msgSettingsImportInvalid"), 3500, "error");
            return;
        }
        let payload: Record<string, Record<string, unknown>>;
        try {
            const parsed: unknown = JSON.parse(rawText);
            payload = normalizeImportedSettingsPayload(parsed);
        } catch {
            ctx.showMessage(t("msgSettingsImportInvalid"), 3500, "error");
            return;
        }

        confirmBtn.disabled = true;
        if (chooseBtn) {
            chooseBtn.disabled = true;
        }
        void ctx
            .importConfigs(payload)
            .then((result) => {
                ctx.showMessage(
                    formatI18n(t("msgSettingsImported"), {count: result.applied.length}),
                    2500,
                );
                dialog.destroy();
            })
            .catch(() => {
                ctx.showMessage(t("msgSaveSettingsFailed"), 4000, "error");
                if (confirmBtn.isConnected) {
                    confirmBtn.disabled = false;
                }
                if (chooseBtn?.isConnected) {
                    chooseBtn.disabled = false;
                }
            });
    });
}

function handleResetAllSettings(ctx: PanelActionContext, t: (key: string) => string): void {
    ctx.confirm(
        t("settingResetAllConfirmTitle"),
        t("settingResetAllConfirmMessage"),
        () => {
            void ctx
                .clearAllConfigs()
                .then(() => {
                    ctx.showMessage(t("msgSettingsResetAll"), 2500);
                })
                .catch(() => {
                    ctx.showMessage(t("msgSaveSettingsFailed"), 4000, "error");
                });
        },
    );
}

/** 创建基于 `@wmy2981/plugin-settings-panel-siyuan` 的插件设置面板控制器。 */
export function createExplorerSettingsPanel(options: ExplorerSettingsPanelOptions): SettingsPanelHandle {
    const {plugin, store, i18n, onChanged, onResetSession, onClosed} = options;
    const nativeWindowSupported = options.nativeWindowSupported ?? isNativeElectronWindowSupported();
    const openWindowSupported = options.openWindowSupported ?? isOpenWindowSupported();
    const t = (key: string): string => i18n[key] || key;
    const docOpenModesSearchText = buildDocOpenModesSearchText();

    const buildItems = () =>
        buildSettingsItems({
            forPanel: true,
            nativeWindowSupported,
            getCurrentContainer: () => store.get().defaultContainer,
            docOpenModesSearchText,
            renderDocOpenModes: (ctx) => renderDocOpenModesCustomField(ctx, {openWindowSupported, t}),
            onResetSession: onResetSession
                ? async (ctx) => {
                    await onResetSession();
                    ctx.showMessage(t("msgSessionReset"), 2500);
                }
                : undefined,
            onExportSettings: (ctx) => handleExportSettings(ctx),
            onImportSettings: (ctx) => handleImportSettings(ctx, t),
            onResetAllSettings: (ctx) => handleResetAllSettings(ctx, t),
        });

    const panel = new SettingsPanel({
        plugin,
        store: store.panelStore,
        title: plugin.displayName || t("pluginTitle"),
        categories: SETTINGS_CATEGORIES,
        items: buildItems(),
        layout: "tabs",
        windowMode: "follow",
        disableTextSelection: true,
        search: {
            enabled: true,
            locales: [enLocale, zhCNLocale, zhTWLocale],
        },
        collapse: {
            mode: "expanded",
            animate: true,
            autoExpandOnEnable: true,
            persist: true,
        },
        rememberTab: {
            enabled: true,
        },
        editing: {
            debounceMs: 400,
            readonlyGuard: true,
            readonlyNotice: true,
        },
        i18n: {
            resolver: (key) => i18n[key],
        },
        style: {
            customCss: PANEL_CUSTOM_CSS,
        },
        logger: settingsPanelLogger,
        onClose: () => {
            onClosed?.();
        },
    });

    const unsubscribeStore = onChanged ? store.subscribe(onChanged) : null;

    return {
        panel,
        open: () => {
            panel.open();
        },
        sync: () => {
            if (panel.isOpen) {
                panel.setItems(buildItems());
            }
        },
        close: () => {
            panel.close();
        },
        dispose: () => {
            unsubscribeStore?.();
            panel.dispose();
        },
    };
}
