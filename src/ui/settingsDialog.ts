import {Setting, type Plugin} from "siyuan";
import type {SettingsStore} from "../state/settings";
import type {
    DoubleClickMode,
    OpenContainerMode,
    PluginSettings,
    ViewMode,
} from "../types";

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

/** 创建并打开思源原生 Setting 配置对话框。 */
export function openExplorerSettingsDialog(options: {
    plugin: Plugin;
    store: SettingsStore;
    i18n: I18nMap;
    onChanged: (next: PluginSettings) => void;
}): void {
    const {plugin, store, i18n, onChanged} = options;
    const t = (key: string): string => i18n[key] || key;
    const doc = document;
    const setting = new Setting({
        width: "640px",
    });

    const savePatch = async (patch: Partial<PluginSettings>): Promise<void> => {
        try {
            const next = await store.update(patch);
            onChanged(next);
        } catch {
            // 错误提示已在 SettingsHost 回调内处理，这里重新触发 UI 同步回滚
            onChanged(store.get());
        }
    };

    const createSelect = <T extends string>(
        choices: Array<{value: T; label: string}>,
        currentValue: T,
        onChange: (value: T) => void,
    ): HTMLSelectElement => {
        const select = doc.createElement("select");
        select.className = "b3-select de-setting-select";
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
        return select;
    };

    const createSwitch = (checked: boolean, onChange: (value: boolean) => void): HTMLInputElement => {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.className = "b3-switch fn__flex-center";
        input.checked = checked;
        input.addEventListener("change", () => {
            onChange(input.checked);
        });
        return input;
    };

    const current = store.get();

    setting.addItem({
        title: t("settingDefaultContainerTitle"),
        description: t("settingDefaultContainerDesc"),
        createActionElement: () =>
            createSelect<OpenContainerMode>(
                [
                    {value: "tab", label: t("settingContainerTab")},
                    {value: "dialog", label: t("settingContainerDialog")},
                ],
                current.defaultContainer,
                (val) => void savePatch({defaultContainer: val}),
            ),
    });

    setting.addItem({
        title: t("settingShowTabBarTitle"),
        description: t("settingShowTabBarDesc"),
        createActionElement: () =>
            createSwitch(current.showTabBar, (val) => void savePatch({showTabBar: val})),
    });

    setting.addItem({
        title: t("settingShowDetailsPaneTitle"),
        description: t("settingShowDetailsPaneDesc"),
        createActionElement: () =>
            createSwitch(current.showDetailsPane, (val) => void savePatch({showDetailsPane: val})),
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
                current.doubleClickMode,
                (val) => void savePatch({doubleClickMode: val}),
            ),
    });

    setting.addItem({
        title: t("settingCloseDialogOnOpenTitle"),
        description: t("settingCloseDialogOnOpenDesc"),
        createActionElement: () =>
            createSwitch(current.closeDialogOnOpen, (val) => void savePatch({closeDialogOnOpen: val})),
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
                current.defaultViewMode,
                (val) => void savePatch({defaultViewMode: val}),
            ),
    });

    setting.addItem({
        title: t("settingCompactModeTitle"),
        description: t("settingCompactModeDesc"),
        createActionElement: () =>
            createSwitch(current.compactMode, (val) => void savePatch({compactMode: val})),
    });

    setting.addItem({
        title: t("settingFoldersFirstTitle"),
        description: t("settingFoldersFirstDesc"),
        createActionElement: () =>
            createSwitch(current.foldersFirst, (val) => void savePatch({foldersFirst: val})),
    });

    setting.addItem({
        title: t("settingShowHiddenTitle"),
        description: t("settingShowHiddenDesc"),
        createActionElement: () =>
            createSwitch(current.showHiddenDocs, (val) => void savePatch({showHiddenDocs: val})),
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
            input.value = String(current.recentLimit);
            input.addEventListener("change", () => {
                const parsed = Number(input.value);
                const clamped = Number.isFinite(parsed) ? Math.min(100, Math.max(8, Math.round(parsed))) : 24;
                input.value = String(clamped);
                void savePatch({recentLimit: clamped});
            });
            return input;
        },
    });

    setting.open(plugin.displayName || t("pluginTitle"));
}
