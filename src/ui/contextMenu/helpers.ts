import {Menu, type IMenu} from "siyuan";
import {createSvgIcon, resolveAvailableIconId} from "../../utils/format";
import type {QuickActionDef} from "./types";

const activeMenuCleanups = new WeakMap<HTMLElement, () => void>();

/**
 * 修正思源原生菜单在鼠标移出条目、悬停到分隔线/只读快捷栏或离开菜单后
 * `.b3-menu__item--current` 高亮状态残留的问题。
 */
export function bindMenuHoverCleanup(menu: Menu | {element?: HTMLElement} | object): () => void {
    const rawEl = (menu as {element?: HTMLElement} | null | undefined)?.element;
    const menuEl = rawEl ?? (typeof document !== "undefined" ? document.getElementById("commonMenu") : null);
    if (!menuEl || typeof menuEl.addEventListener !== "function") {
        return () => {};
    }
    activeMenuCleanups.get(menuEl)?.();

    const clearCurrentHighlight = (): void => {
        menuEl.querySelectorAll(".b3-menu__item--current").forEach((el) => {
            el.classList.remove("b3-menu__item--current");
        });
    };

    const onMouseLeave = (): void => {
        clearCurrentHighlight();
    };

    const onMouseOver = (ev: Event): void => {
        const target = ev.target as Element | null;
        const item = target?.closest?.(".b3-menu__item") as HTMLElement | null;
        if (!item) {
            clearCurrentHighlight();
            return;
        }
        if (
            item.classList.contains("b3-menu__item--readonly")
            || item.getAttribute("data-type") === "nobg"
            || item.classList.contains("b3-menu__item--disabled")
            || item.hasAttribute("disabled")
        ) {
            clearCurrentHighlight();
            return;
        }
        const subMenuEl = item.querySelector?.(":scope > .b3-menu__submenu");
        if (subMenuEl && target && subMenuEl.contains(target)) {
            subMenuEl.querySelectorAll(".b3-menu__item--current").forEach((el) => {
                el.classList.remove("b3-menu__item--current");
            });
        }
    };

    menuEl.addEventListener("mouseleave", onMouseLeave);
    menuEl.addEventListener("mouseover", onMouseOver);

    const cleanup = (): void => {
        menuEl.removeEventListener("mouseleave", onMouseLeave);
        menuEl.removeEventListener("mouseover", onMouseOver);
        if (activeMenuCleanups.get(menuEl) === cleanup) {
            activeMenuCleanups.delete(menuEl);
        }
    };
    activeMenuCleanups.set(menuEl, cleanup);
    return cleanup;
}

export function createTrackedMenu(menuId: string): Menu {
    let cleanupHover: (() => void) | null = null;
    const menu = new Menu(menuId, () => {
        cleanupHover?.();
        cleanupHover = null;
    });
    cleanupHover = bindMenuHoverCleanup(menu);
    return menu;
}

export function getSafeDoc(doc?: Document): Document | null {
    if (doc) {
        return doc;
    }
    return typeof document !== "undefined" ? document : null;
}

function resolveMenuIcon(doc: Document | null, icon?: string): string | undefined {
    if (!icon || !doc) {
        return icon;
    }
    return resolveAvailableIconId(doc, icon);
}

function normalizeMenuItemIcons(doc: Document | null, items: IMenu[]): IMenu[] {
    if (!doc) {
        return items;
    }
    return items.map((item) => ({
        ...item,
        icon: resolveMenuIcon(doc, item.icon),
        submenu: item.submenu ? normalizeMenuItemIcons(doc, item.submenu) : undefined,
    }));
}

export function addResolvedItem(menu: Menu, doc: Document | null, option: IMenu): void {
    menu.addItem({
        ...option,
        icon: resolveMenuIcon(doc, option.icon),
        submenu: option.submenu ? normalizeMenuItemIcons(doc, option.submenu) : undefined,
    });
}

/** 保证菜单无首部、无连续、无尾部多余分隔线。 */
export class SafeMenuBuilder {
    private hasAnyItem = false;
    private pendingSeparator = false;

    public constructor(
        private readonly menu: Menu,
        private readonly doc: Document | null,
    ) {}

    public addSeparator(): void {
        if (this.hasAnyItem) {
            this.pendingSeparator = true;
        }
    }

    public addItem(option: IMenu): void {
        if (this.pendingSeparator && this.hasAnyItem) {
            this.menu.addSeparator();
        }
        this.pendingSeparator = false;
        this.hasAnyItem = true;
        addResolvedItem(this.menu, this.doc, option);
    }

    public addRawItem(option: IMenu): void {
        if (this.pendingSeparator && this.hasAnyItem) {
            this.menu.addSeparator();
        }
        this.pendingSeparator = false;
        this.hasAnyItem = true;
        this.menu.addItem(option);
    }
}

export function buildQuickActionBar(doc: Document, menu: Menu, items: QuickActionDef[]): HTMLElement {
    const bar = doc.createElement("div");
    bar.className = "de-menu-quickbar";
    for (const item of items) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = `de-menu-quickbar__btn${item.danger ? " de-menu-quickbar__btn--danger" : ""}`;
        btn.setAttribute("aria-label", item.label);
        btn.title = item.label;
        btn.disabled = Boolean(item.disabled);
        btn.appendChild(createSvgIcon(doc, item.icon, "de-menu-quickbar__icon"));
        btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (btn.disabled) {
                return;
            }
            menu.close();
            item.run();
        });
        bar.appendChild(btn);
    }
    return bar;
}

/** 从指定触发按钮下方弹出排序/查看/更多/新建菜单。 */
export function openPopupMenuAtElement(
    anchor: HTMLElement,
    items: IMenu[],
    menuId: string,
): void {
    const doc = getSafeDoc(anchor.ownerDocument);
    const rect = anchor.getBoundingClientRect();
    const menu = createTrackedMenu(menuId);
    for (const item of items) {
        if (item.type === "separator") {
            menu.addSeparator();
        } else {
            addResolvedItem(menu, doc, item);
        }
    }
    menu.open({
        x: rect.left,
        y: rect.bottom + 4,
        w: rect.width,
        h: rect.height,
    });
}

export function createSimpleMenu(menuId: string, items: IMenu[], position: {x: number; y: number}): void {
    const doc = getSafeDoc();
    const menu = createTrackedMenu(menuId);
    for (const item of items) {
        if (item.type === "separator") {
            menu.addSeparator();
        } else {
            addResolvedItem(menu, doc, item);
        }
    }
    menu.open(position);
}
