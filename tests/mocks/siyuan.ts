import {vi} from "vitest";

export interface MockDialogOptions {
    title?: string;
    content?: string;
    width?: string;
    height?: string;
    disableClose?: boolean;
    transparent?: boolean;
    hideCloseIcon?: boolean;
    containerClassName?: string;
    destroyCallback?: (options?: unknown) => void;
    beforeClose?: () => boolean;
}

export interface MockMenuItemOption {
    id?: string;
    icon?: string;
    iconHTML?: string;
    label?: string;
    accelerator?: string;
    type?: string;
    disabled?: boolean;
    current?: boolean;
    submenu?: MockMenuItemOption[];
    click?: (element: HTMLElement, event: MouseEvent) => void;
    element?: HTMLElement;
}

export interface MockSettingItem {
    title: string;
    description?: string;
    direction?: string;
    actionElement?: HTMLElement;
    createActionElement: () => HTMLElement;
}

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
export const openMobileSheetDialog = vi.fn((options?: MockDialogOptions) => new Dialog(options));
export const openAttributePanel = vi.fn();

export const mockDialogs: Dialog[] = [];
export const mockMenus: Menu[] = [];
export const mockSettings: Setting[] = [];

export function resetMockDialogs(): void {
    while (mockDialogs.length > 0) {
        const d = mockDialogs.pop();
        try {
            d?.element?.remove?.();
        } catch {
            // ignore in node env
        }
    }
}

export function resetMockMenus(): void {
    while (mockMenus.length > 0) {
        const m = mockMenus.pop();
        try {
            m?.element?.remove?.();
        } catch {
            // ignore in node env
        }
    }
}

export function resetMockSettings(): void {
    while (mockSettings.length > 0) {
        const s = mockSettings.pop();
        try {
            s?.element?.remove?.();
        } catch {
            // ignore in node env
        }
    }
}

export function resetAllSiyuanMocks(): void {
    resetMockDialogs();
    resetMockMenus();
    resetMockSettings();
    fetchSyncPost.mockReset().mockImplementation(async () => ({code: 0, msg: "", data: null}));
    showMessage.mockReset();
    hideMessage.mockReset();
    confirm.mockReset();
    openTab.mockReset().mockImplementation(async () => undefined);
    openWindow.mockReset();
    openEmoji.mockReset();
    saveExportFile.mockReset().mockImplementation(async () => ({status: "success"}));
    getFrontend.mockReset().mockImplementation(() => "desktop");
    expandDocTree.mockReset().mockImplementation(async () => undefined);
    openInputDialog.mockReset();
    openMobileSheetDialog.mockReset().mockImplementation((options?: MockDialogOptions) => new Dialog(options));
    openAttributePanel.mockReset();
}

export class Dialog {
    public element: HTMLElement;
    public options: MockDialogOptions;
    private destroyed = false;

    public destroy = vi.fn(() => {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        if (typeof this.element?.remove === "function") {
            this.element.remove();
        }
        this.options.destroyCallback?.();
    });

    constructor(options: MockDialogOptions = {}) {
        this.options = options;
        if (typeof document !== "undefined") {
            const root = document.createElement("div");
            root.className = "b3-dialog--open";

            const dialogEl = document.createElement("div");
            dialogEl.className = "b3-dialog";

            const scrim = document.createElement("div");
            scrim.className = "b3-dialog__scrim";

            const container = document.createElement("div");
            container.className = options.containerClassName
                ? `b3-dialog__container ${options.containerClassName}`
                : "b3-dialog__container";
            if (options.width) {
                container.style.width = options.width;
            }
            if (options.height) {
                container.style.height = options.height;
            }

            if (options.title) {
                const header = document.createElement("div");
                header.className = "b3-dialog__header";
                header.textContent = options.title;
                container.appendChild(header);
            }

            const body = document.createElement("div");
            body.className = "b3-dialog__body";
            if (options.content) {
                body.innerHTML = options.content;
            }
            container.appendChild(body);
            dialogEl.append(scrim, container);
            root.appendChild(dialogEl);
            document.body.appendChild(root);
            this.element = root;
        } else {
            this.element = {} as HTMLElement;
        }
        mockDialogs.push(this);
    }
}

export class Menu {
    public element: HTMLElement;
    public items: MockMenuItemOption[] = [];
    public menuId?: string;
    private closeCB?: () => void;

    public addItem = vi.fn((option: MockMenuItemOption) => {
        this.items.push(option);
        if (typeof document === "undefined") {
            return option.element || ({} as HTMLElement);
        }
        const itemsContainer = this.element.querySelector(".b3-menu__items") || this.element;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "b3-menu__item";
        if (option.id) {
            btn.dataset.id = option.id;
        }
        if (option.disabled) {
            btn.setAttribute("disabled", "disabled");
        }
        const labelSpan = document.createElement("span");
        labelSpan.className = "b3-menu__label";
        labelSpan.textContent = option.label || "";
        btn.appendChild(labelSpan);
        if (option.click && !option.disabled) {
            btn.addEventListener("click", (ev) => {
                option.click?.(btn, ev as MouseEvent);
            });
        }
        itemsContainer.appendChild(btn);
        option.element = btn;
        (option as {bind?: (el: HTMLElement) => void}).bind?.(btn);
        return btn;
    });

    public addSeparator = vi.fn(() => {
        if (typeof document === "undefined") {
            return {} as HTMLElement;
        }
        const itemsContainer = this.element.querySelector(".b3-menu__items") || this.element;
        const sep = document.createElement("button");
        sep.className = "b3-menu__separator";
        itemsContainer.appendChild(sep);
        return sep;
    });

    public open = vi.fn(() => {
        if (typeof document !== "undefined" && this.element && !this.element.isConnected) {
            document.body.appendChild(this.element);
        }
    });

    public close = vi.fn(() => {
        if (typeof this.element?.remove === "function") {
            this.element.remove();
        }
        this.closeCB?.();
    });

    constructor(id?: string, closeCB?: () => void) {
        this.menuId = id;
        this.closeCB = closeCB;
        if (typeof document !== "undefined") {
            const root = document.createElement("div");
            root.className = "b3-menu";
            const items = document.createElement("div");
            items.className = "b3-menu__items";
            root.appendChild(items);
            this.element = root;
        } else {
            this.element = {} as HTMLElement;
        }
        mockMenus.push(this);
    }
}

export class Setting {
    public items: MockSettingItem[] = [];
    public dialog: Dialog | null = null;
    public element: HTMLElement | null = null;
    public title = "";
    private options: {
        height?: string;
        width?: string;
        openInWindow?: boolean;
        confirmCallback?: () => void;
        destroyCallback?: () => void;
    };

    public addItem = vi.fn((item: MockSettingItem) => {
        if (typeof document !== "undefined" && typeof item.createActionElement === "function") {
            item.actionElement = item.createActionElement();
        }
        this.items.push(item);
    });

    public open = vi.fn((name?: string) => {
        this.title = name || "";
        if (typeof document !== "undefined") {
            const dlg = new Dialog({
                title: this.title,
                width: this.options.width,
                height: this.options.height,
                content: `<div class="b3-dialog__content"></div><div class="b3-dialog__action"></div>`,
                destroyCallback: () => {
                    this.dialog = null;
                    this.element = null;
                    this.options.destroyCallback?.();
                },
            });
            dlg.element.dataset.settingTitle = this.title;
            const contentEl = dlg.element.querySelector(".b3-dialog__content");
            if (contentEl) {
                for (const item of this.items) {
                    const row = document.createElement("div");
                    row.className = "b3-label";
                    const titleEl = document.createElement("div");
                    titleEl.className = "de-mock-setting__title";
                    titleEl.textContent = item.title;
                    row.appendChild(titleEl);
                    if (item.actionElement) {
                        row.appendChild(item.actionElement);
                    }
                    contentEl.appendChild(row);
                }
            }
            this.dialog = dlg;
            this.element = dlg.element;
        }
    });

    public close = vi.fn(() => {
        if (this.dialog) {
            const dlg = this.dialog;
            this.dialog = null;
            this.element = null;
            dlg.destroy();
        } else if (typeof this.element?.remove === "function") {
            this.element.remove();
            this.element = null;
            this.options.destroyCallback?.();
        }
        this.options.confirmCallback?.();
    });

    constructor(
        options: {
            height?: string;
            width?: string;
            openInWindow?: boolean;
            confirmCallback?: () => void;
            destroyCallback?: () => void;
        } = {},
    ) {
        this.options = options;
        mockSettings.push(this);
    }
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
    public removeData = vi.fn(async () => ({code: 0, msg: "", data: null}));
    public addTab = vi.fn();
    public addTopBar = vi.fn();
    public addCommand = vi.fn();

    public openSetting(): void {}
}
