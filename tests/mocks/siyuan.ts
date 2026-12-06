import {vi} from "vitest";

export const fetchSyncPost = vi.fn(async () => ({code: 0, msg: "", data: null}));
export const showMessage = vi.fn();
export const hideMessage = vi.fn();
export const confirm = vi.fn();
export const openTab = vi.fn(async () => undefined);
export const openWindow = vi.fn();
export const openEmoji = vi.fn();
export const saveExportFile = vi.fn(async () => ({status: "success"}));
export const getFrontend = vi.fn(() => "desktop");
export const expandDocTree = vi.fn(async () => undefined);
export const openInputDialog = vi.fn();
export const openAttributePanel = vi.fn();

export class Dialog {
    public element: HTMLElement = {} as HTMLElement;
    public destroy = vi.fn();
}

export class Menu {
    public addItem = vi.fn();
    public addSeparator = vi.fn();
    public open = vi.fn();
    public close = vi.fn();
}

export class Setting {
    public addItem = vi.fn();
    public open = vi.fn();
    public close = vi.fn();
}

export class Plugin {
    public data: Record<string, unknown> = {};
    public i18n: Record<string, string> = {};
    public displayName = "Docs Explorer";
    public name = "docs-explorer-siyuan";
    public app = {};
    public eventBus = {
        on: vi.fn(),
        off: vi.fn(),
        emit: vi.fn(),
    };
    public loadData = vi.fn(async () => ({}));
    public saveData = vi.fn(async () => ({code: 0, msg: "", data: null}));
    public addTab = vi.fn();
    public addTopBar = vi.fn();
    public addCommand = vi.fn();
    public openSetting = vi.fn();
}
