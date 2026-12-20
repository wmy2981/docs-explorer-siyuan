import {Dialog, Setting, type Plugin} from "siyuan";
import {isOpenWindowSupported} from "../plugin/hostHelpers";
import {
    DEFAULT_DOC_OPEN_MODES,
    DOC_OPEN_MODES,
    getDocOpenModeMeta,
    type SettingsStore,
} from "../state/settings";
import type {
    DocOpenMode,
    DocOpenModesByContainer,
    DoubleClickMode,
    GroupBy,
    OpenContainerMode,
    PluginSettings,
    SortField,
    SortOrder,
    StartLocationMode,
    TopBarPosition,
    ViewMode,
} from "../types";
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

function detectOpenWindowSupported(): boolean {
    return isOpenWindowSupported();
}

const CONTAINER_GROUPS: ReadonlyArray<{mode: OpenContainerMode; titleKey: string}> = [
    {mode: "tab", titleKey: "settingContainerTab"},
    {mode: "dialog", titleKey: "settingContainerDialog"},
    {mode: "window", titleKey: "settingContainerWindow"},
];

/** 打开按插件窗口形态配置第一/第二文档打开方式的独立子设置窗口。 */
export function openDocOpenModesDialog(options: {
    store: SettingsStore;
    i18n: I18nMap;
    onChanged: (next: PluginSettings) => void;
    openWindowSupported?: boolean;
    onClosed?: () => void;
}): Dialog {
    const {store, i18n, onChanged, onClosed} = options;
    const openWindowSupported = options.openWindowSupported ?? detectOpenWindowSupported();
    const t = (key: string): string => i18n[key] || key;

    const dialog = new Dialog({
        title: t("settingDocOpenModesDialogTitle"),
        width: "560px",
        destroyCallback: () => {
            onClosed?.();
        },
        content: `<div class="b3-dialog__content de-open-modes-dialog"></div>
<div class="b3-dialog__action de-open-modes-dialog__action">
    <button type="button" class="b3-button b3-button--outline" data-action="reset"></button>
    <div class="fn__flex-1"></div>
    <button type="button" class="b3-button b3-button--cancel" data-action="cancel"></button>
    <div class="fn__space"></div>
    <button type="button" class="b3-button b3-button--text" data-action="save"></button>
</div>`,
    });

    const dlgDoc = dialog.element.ownerDocument;
    const contentEl = dialog.element.querySelector<HTMLElement>(".de-open-modes-dialog");
    const resetBtn = dialog.element.querySelector<HTMLButtonElement>('[data-action="reset"]');
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>('[data-action="cancel"]');
    const saveBtn = dialog.element.querySelector<HTMLButtonElement>('[data-action="save"]');

    if (resetBtn) {
        resetBtn.textContent = t("settingDocOpenModesReset");
    }
    if (cancelBtn) {
        cancelBtn.textContent = t("cancel");
    }
    if (saveBtn) {
        saveBtn.textContent = t("save");
    }

    const currentModes = store.get().docOpenModes;
    const selects: Record<OpenContainerMode, {primary: HTMLSelectElement; secondary: HTMLSelectElement}> =
        {} as Record<OpenContainerMode, {primary: HTMLSelectElement; secondary: HTMLSelectElement}>;

    if (contentEl) {
        if (!openWindowSupported) {
            const hint = dlgDoc.createElement("div");
            hint.className = "de-open-modes-dialog__hint";
            hint.textContent = t("settingOpenWindowUnsupportedHint");
            contentEl.appendChild(hint);
        }

        const createModeSelect = (
            containerMode: OpenContainerMode,
            slot: "primary" | "secondary",
            selectedValue: DocOpenMode,
        ): HTMLSelectElement => {
            const select = dlgDoc.createElement("select");
            select.className = "b3-select de-open-modes-select";
            select.dataset.container = containerMode;
            select.dataset.slot = slot;
            for (const openMode of DOC_OPEN_MODES) {
                const meta = getDocOpenModeMeta(openMode);
                const opt = dlgDoc.createElement("option");
                opt.value = openMode;
                const baseLabel = t(meta.labelKey);
                opt.textContent = !openWindowSupported && openMode === "new-window"
                    ? formatI18n(t("settingOpenWindowFallbackOption"), {label: baseLabel})
                    : baseLabel;
                select.appendChild(opt);
            }
            select.value = selectedValue;
            return select;
        };

        for (const group of CONTAINER_GROUPS) {
            const section = dlgDoc.createElement("section");
            section.className = "de-open-modes-group";
            section.dataset.containerMode = group.mode;

            const title = dlgDoc.createElement("div");
            title.className = "de-open-modes-group__title";
            title.textContent = t(group.titleKey);
            section.appendChild(title);

            const primarySelect = createModeSelect(group.mode, "primary", currentModes[group.mode].primary);
            const secondarySelect = createModeSelect(group.mode, "secondary", currentModes[group.mode].secondary);
            selects[group.mode] = {primary: primarySelect, secondary: secondarySelect};

            const buildRow = (labelText: string, selectEl: HTMLSelectElement): HTMLElement => {
                const row = dlgDoc.createElement("label");
                row.className = "de-open-modes-row";
                const label = dlgDoc.createElement("span");
                label.className = "de-open-modes-row__label";
                label.textContent = labelText;
                row.append(label, selectEl);
                return row;
            };

            section.append(
                buildRow(t("settingPrimaryOpenMode"), primarySelect),
                buildRow(t("settingSecondaryOpenMode"), secondarySelect),
            );
            contentEl.appendChild(section);
        }
    }

    resetBtn?.addEventListener("click", () => {
        for (const group of CONTAINER_GROUPS) {
            const pair = selects[group.mode];
            if (!pair) {
                continue;
            }
            pair.primary.value = DEFAULT_DOC_OPEN_MODES[group.mode].primary;
            pair.secondary.value = DEFAULT_DOC_OPEN_MODES[group.mode].secondary;
        }
    });

    cancelBtn?.addEventListener("click", () => {
        dialog.destroy();
    });

    saveBtn?.addEventListener("click", () => {
        if (saveBtn.disabled) {
            return;
        }
        const nextModes: DocOpenModesByContainer = {
            tab: {
                primary: (selects.tab?.primary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.tab.primary,
                secondary: (selects.tab?.secondary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.tab.secondary,
            },
            dialog: {
                primary: (selects.dialog?.primary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.dialog.primary,
                secondary: (selects.dialog?.secondary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.dialog.secondary,
            },
            window: {
                primary: (selects.window?.primary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.window.primary,
                secondary: (selects.window?.secondary.value as DocOpenMode) || DEFAULT_DOC_OPEN_MODES.window.secondary,
            },
        };
        saveBtn.disabled = true;
        if (resetBtn) {
            resetBtn.disabled = true;
        }
        void store
            .update({docOpenModes: nextModes})
            .then((next) => {
                onChanged(next);
                dialog.destroy();
            })
            .catch(() => {
                onChanged(store.get());
                if (saveBtn.isConnected) {
                    saveBtn.disabled = false;
                }
                if (resetBtn?.isConnected) {
                    resetBtn.disabled = false;
                }
            });
    });

    return dialog;
}

export interface SettingsDialogHandle {
    setting: Setting;
    sync: (next: PluginSettings) => void;
    close: () => void;
}

/** 创建并打开思源原生 Setting 配置对话框。 */
export function openExplorerSettingsDialog(options: {
    plugin: Plugin;
    store: SettingsStore;
    i18n: I18nMap;
    onChanged: (next: PluginSettings) => void;
    onResetSession?: () => Promise<void> | void;
    onClosed?: () => void;
    nativeWindowSupported?: boolean;
    openWindowSupported?: boolean;
}): SettingsDialogHandle {
    const {plugin, store, i18n, onChanged, onResetSession, onClosed} = options;
    const nativeWindowSupported = options.nativeWindowSupported ?? isNativeElectronWindowSupported();
    const openWindowSupported = options.openWindowSupported ?? detectOpenWindowSupported();
    const t = (key: string): string => i18n[key] || key;
    const doc = document;

    let activeOpenModesDialog: Dialog | null = null;
    const syncControlCallbacks: Array<(settings: PluginSettings) => void> = [];
    let closedNotified = false;
    const notifyClosed = (): void => {
        if (closedNotified) {
            return;
        }
        closedNotified = true;
        if (activeOpenModesDialog) {
            const sub = activeOpenModesDialog;
            activeOpenModesDialog = null;
            sub.destroy();
        }
        syncControlCallbacks.length = 0;
        onClosed?.();
    };
    const setting = new Setting({
        width: "640px",
        destroyCallback: notifyClosed,
    });
    const syncAllControls = (settings: PluginSettings): void => {
        for (const sync of syncControlCallbacks) {
            sync(settings);
        }
    };

    const savePatch = async (patch: Partial<PluginSettings>): Promise<void> => {
        try {
            const next = await store.update(patch);
            onChanged(next);
        } catch {
            // 错误提示已在 SettingsHost 回调内处理，这里同步回滚对话框控件与宿主视图
            const reverted = store.get();
            syncAllControls(reverted);
            onChanged(reverted);
        }
    };

    const createSelect = <T extends string>(
        choices: Array<{value: T; label: string}>,
        readValue: (settings: PluginSettings) => T,
        onChange: (value: T) => void,
    ): HTMLSelectElement => {
        const select = doc.createElement("select");
        select.className = "b3-select de-setting-select";
        const currentValue = readValue(store.get());
        for (const choice of choices) {
            const opt = doc.createElement("option");
            opt.value = choice.value;
            opt.textContent = choice.label;
            if (choice.value === currentValue) {
                opt.selected = true;
            }
            select.appendChild(opt);
        }
        select.addEventListener("change", () => {
            onChange(select.value as T);
        });
        syncControlCallbacks.push((settings) => {
            select.value = readValue(settings);
        });
        return select;
    };

    const createSwitch = (
        readValue: (settings: PluginSettings) => boolean,
        onChange: (value: boolean) => void,
    ): HTMLInputElement => {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "b3-switch fn__flex-center";
        input.checked = readValue(store.get());
        input.addEventListener("change", () => {
            onChange(input.checked);
        });
        syncControlCallbacks.push((settings) => {
            input.checked = readValue(settings);
        });
        return input;
    };

    const current = store.get();

    setting.addItem({
        title: t("settingDefaultContainerTitle"),
        description: t("settingDefaultContainerDesc"),
        createActionElement: () => {
            const choices: Array<{value: OpenContainerMode; label: string}> = [
                {value: "tab", label: t("settingContainerTab")},
                {value: "dialog", label: t("settingContainerDialog")},
            ];
            if (nativeWindowSupported || current.defaultContainer === "window") {
                choices.push({value: "window", label: t("settingContainerWindow")});
            }
            return createSelect<OpenContainerMode>(
                choices,
                (s) => s.defaultContainer,
                (val) => void savePatch({defaultContainer: val}),
            );
        },
    });

    setting.addItem({
        title: t("settingTopBarPositionTitle"),
        description: t("settingTopBarPositionDesc"),
        createActionElement: () =>
            createSelect<TopBarPosition>(
                [
                    {value: "left", label: t("settingTopBarLeft")},
                    {value: "right", label: t("settingTopBarRight")},
                ],
                (s) => s.topBarPosition,
                (val) => void savePatch({topBarPosition: val}),
            ),
    });

    setting.addItem({
        title: t("settingDefaultStartTitle"),
        description: t("settingDefaultStartDesc"),
        createActionElement: () =>
            createSelect<StartLocationMode>(
                [
                    {value: "home", label: t("home")},
                    {value: "workspace", label: t("thisWorkspace")},
                ],
                (s) => s.defaultStartLocation,
                (val) => void savePatch({defaultStartLocation: val}),
            ),
    });

    setting.addItem({
        title: t("settingRememberSessionTitle"),
        description: t("settingRememberSessionDesc"),
        createActionElement: () =>
            createSwitch((s) => s.rememberSession, (val) => void savePatch({rememberSession: val})),
    });

    if (onResetSession) {
        setting.addItem({
            title: t("settingResetSessionTitle"),
            description: t("settingResetSessionDesc"),
            createActionElement: () => {
                const btn = doc.createElement("button");
                btn.type = "button";
                btn.className = "b3-button b3-button--outline b3-button--focus-visible de-setting-btn";
                btn.textContent = t("settingResetSessionBtn");
                btn.addEventListener("click", () => {
                    btn.disabled = true;
                    void Promise.resolve(onResetSession()).finally(() => {
                        if (btn.isConnected) {
                            btn.disabled = false;
                        }
                    });
                });
                return btn;
            },
        });
    }

    setting.addItem({
        title: t("settingShowTabBarTitle"),
        description: t("settingShowTabBarDesc"),
        createActionElement: () =>
            createSwitch((s) => s.showTabBar, (val) => void savePatch({showTabBar: val})),
    });

    setting.addItem({
        title: t("settingShowNavPaneTitle"),
        description: t("settingShowNavPaneDesc"),
        createActionElement: () =>
            createSwitch((s) => s.showNavPane, (val) => void savePatch({showNavPane: val})),
    });

    setting.addItem({
        title: t("settingShowDetailsPaneTitle"),
        description: t("settingShowDetailsPaneDesc"),
        createActionElement: () =>
            createSwitch((s) => s.showDetailsPane, (val) => void savePatch({showDetailsPane: val})),
    });

    setting.addItem({
        title: t("settingShowStatusBarTitle"),
        description: t("settingShowStatusBarDesc"),
        createActionElement: () =>
            createSwitch((s) => s.showStatusBar, (val) => void savePatch({showStatusBar: val})),
    });

    setting.addItem({
        title: t("settingShowRowActionsTitle"),
        description: t("settingShowRowActionsDesc"),
        createActionElement: () =>
            createSwitch((s) => s.showRowQuickActions, (val) => void savePatch({showRowQuickActions: val})),
    });

    setting.addItem({
        title: t("settingDoubleClickTitle"),
        description: t("settingDoubleClickDesc"),
        createActionElement: () =>
            createSelect<DoubleClickMode>(
                [
                    {value: "enter-folder", label: t("settingDoubleClickEnter")},
                    {value: "open-doc", label: t("settingDoubleClickOpen")},
                ],
                (s) => s.doubleClickMode,
                (val) => void savePatch({doubleClickMode: val}),
            ),
    });

    setting.addItem({
        title: t("settingDocOpenModesTitle"),
        description: t("settingDocOpenModesDesc"),
        createActionElement: () => {
            const btn = doc.createElement("button");
            btn.type = "button";
            btn.className = "b3-button b3-button--outline b3-button--focus-visible de-setting-btn";
            btn.textContent = t("settingDocOpenModesBtn");
            btn.addEventListener("click", () => {
                if (activeOpenModesDialog) {
                    activeOpenModesDialog.destroy();
                    activeOpenModesDialog = null;
                }
                const dlg = openDocOpenModesDialog({
                    store,
                    i18n,
                    onChanged,
                    openWindowSupported,
                    onClosed: () => {
                        if (activeOpenModesDialog === dlg) {
                            activeOpenModesDialog = null;
                        }
                    },
                });
                activeOpenModesDialog = dlg;
            });
            return btn;
        },
    });

    setting.addItem({
        title: t("settingCloseDialogOnOpenTitle"),
        description: t("settingCloseDialogOnOpenDesc"),
        createActionElement: () =>
            createSwitch((s) => s.closeDialogOnOpen, (val) => void savePatch({closeDialogOnOpen: val})),
    });

    setting.addItem({
        title: t("settingDefaultSearchModeTitle"),
        description: t("settingDefaultSearchModeDesc"),
        createActionElement: () =>
            createSelect<"recursive" | "local">(
                [
                    {value: "recursive", label: t("settingSearchModeRecursiveOption")},
                    {value: "local", label: t("settingSearchModeLocalOption")},
                ],
                (s) => (s.defaultSearchRecursive ? "recursive" : "local"),
                (val) => void savePatch({defaultSearchRecursive: val === "recursive"}),
            ),
    });

    setting.addItem({
        title: t("settingDefaultViewTitle"),
        description: t("settingDefaultViewDesc"),
        createActionElement: () =>
            createSelect<ViewMode>(
                [
                    {value: "details", label: t("viewDetails")},
                    {value: "extra-large-icons", label: t("viewExtraLargeIcons")},
                    {value: "large-icons", label: t("viewLargeIcons")},
                    {value: "medium-icons", label: t("viewMediumIcons")},
                    {value: "small-icons", label: t("viewSmallIcons")},
                    {value: "list", label: t("viewList")},
                    {value: "tiles", label: t("viewTiles")},
                    {value: "content", label: t("viewContent")},
                ],
                (s) => s.defaultViewMode,
                (val) => void savePatch({defaultViewMode: val}),
            ),
    });

    setting.addItem({
        title: t("settingCompactModeTitle"),
        description: t("settingCompactModeDesc"),
        createActionElement: () =>
            createSwitch((s) => s.compactMode, (val) => void savePatch({compactMode: val})),
    });

    setting.addItem({
        title: t("settingDefaultSortFieldTitle"),
        description: t("settingDefaultSortFieldDesc"),
        createActionElement: () =>
            createSelect<SortField>(
                [
                    {value: "sort", label: t("sortFieldSort")},
                    {value: "name", label: t("sortFieldName")},
                    {value: "mtime", label: t("sortFieldMtime")},
                    {value: "ctime", label: t("sortFieldCtime")},
                    {value: "size", label: t("sortFieldSize")},
                    {value: "subFileCount", label: t("sortFieldSubFileCount")},
                ],
                (s) => s.defaultSortField,
                (val) => void savePatch({defaultSortField: val}),
            ),
    });

    setting.addItem({
        title: t("settingDefaultSortOrderTitle"),
        description: t("settingDefaultSortOrderDesc"),
        createActionElement: () =>
            createSelect<SortOrder>(
                [
                    {value: "asc", label: t("sortAsc")},
                    {value: "desc", label: t("sortDesc")},
                ],
                (s) => s.defaultSortOrder,
                (val) => void savePatch({defaultSortOrder: val}),
            ),
    });

    setting.addItem({
        title: t("settingDefaultGroupByTitle"),
        description: t("settingDefaultGroupByDesc"),
        createActionElement: () =>
            createSelect<GroupBy>(
                [
                    {value: "none", label: t("groupNone")},
                    {value: "kind", label: t("groupKind")},
                    {value: "mtime", label: t("groupMtime")},
                ],
                (s) => s.defaultGroupBy,
                (val) => void savePatch({defaultGroupBy: val}),
            ),
    });

    setting.addItem({
        title: t("settingFoldersFirstTitle"),
        description: t("settingFoldersFirstDesc"),
        createActionElement: () =>
            createSwitch((s) => s.foldersFirst, (val) => void savePatch({foldersFirst: val})),
    });

    setting.addItem({
        title: t("settingShowHiddenTitle"),
        description: t("settingShowHiddenDesc"),
        createActionElement: () =>
            createSwitch((s) => s.showHiddenDocs, (val) => void savePatch({showHiddenDocs: val})),
    });

    setting.addItem({
        title: t("settingRecentLimitTitle"),
        description: t("settingRecentLimitDesc"),
        createActionElement: () => {
            const input = doc.createElement("input");
            input.type = "number";
            input.min = "8";
            input.max = "100";
            input.step = "4";
            input.className = "b3-text-field de-setting-number";
            input.value = String(store.get().recentLimit);
            bindInputContextMenu(input, {t});
            input.addEventListener("change", () => {
                const raw = input.value.trim();
                if (!raw) {
                    input.value = String(store.get().recentLimit);
                    return;
                }
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) {
                    input.value = String(store.get().recentLimit);
                    return;
                }
                const clamped = Math.min(100, Math.max(8, Math.round(parsed)));
                input.value = String(clamped);
                void savePatch({recentLimit: clamped});
            });
            syncControlCallbacks.push((settings) => {
                input.value = String(settings.recentLimit);
            });
            return input;
        },
    });

    setting.open(plugin.displayName || t("pluginTitle"));
    return {
        setting,
        sync: (next: PluginSettings) => {
            if (closedNotified) {
                return;
            }
            for (const fn of syncControlCallbacks) {
                fn(next);
            }
        },
        close: () => {
            if (activeOpenModesDialog) {
                activeOpenModesDialog.destroy();
                activeOpenModesDialog = null;
            }
            const settingWithDialog = setting as Setting & {dialog?: Dialog; close?: () => void};
            if (typeof settingWithDialog.close === "function") {
                settingWithDialog.close();
            } else {
                settingWithDialog.dialog?.destroy?.();
            }
            notifyClosed();
        },
    };
}
