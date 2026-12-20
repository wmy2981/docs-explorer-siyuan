import {Menu, type IMenu} from "siyuan";
import {createSvgIcon, resolveAvailableIconId} from "../../utils/format";
import type {QuickActionDef} from "./types";

const activeMenuCleanups = new WeakMap<HTMLElement, () => void>();
const registeredMenuCleanups = new Set<() => void>();
const recentlyDismissedAnchors = new WeakMap<HTMLElement, number>();
const ANCHOR_REOPEN_GUARD_MS = 280;

const SUBMENU_HIDE_DELAY_MS = 140;

interface TrackedMenuHandle {
    menu: Menu;
    close: () => void;
}

const activeTrackedMenus = new Set<TrackedMenuHandle>();
const docOpenMenuCounts = new WeakMap<Document, number>();
const MENU_OPEN_CLASS = "de-menu-open";

function acquireMenuOpenClass(doc: Document | null): () => void {
    const root = doc?.documentElement;
    if (!doc || !root?.classList) {
        return () => {};
    }
    const nextCount = (docOpenMenuCounts.get(doc) ?? 0) + 1;
    docOpenMenuCounts.set(doc, nextCount);
    if (nextCount === 1) {
        root.classList.add(MENU_OPEN_CLASS);
    }
    let released = false;
    return () => {
        if (released) {
            return;
        }
        released = true;
        const current = docOpenMenuCounts.get(doc) ?? 0;
        if (current <= 1) {
            docOpenMenuCounts.delete(doc);
            root.classList.remove(MENU_OPEN_CLASS);
        } else {
            docOpenMenuCounts.set(doc, current - 1);
        }
    };
}

/** 主动关闭由本插件打开的所有右键菜单与下拉菜单（切页签、导航、重命名、销毁时调用）。 */
export function closeAllTrackedMenus(): void {
    for (const handle of [...activeTrackedMenus]) {
        handle.close();
    }
}

/** 卸载插件时清理所有残留的原生菜单悬停监听器（包括顶栏右键菜单）。 */
export function cleanupAllMenuHoverListeners(): void {
    for (const cleanup of [...registeredMenuCleanups]) {
        cleanup();
    }
    registeredMenuCleanups.clear();
}

function isTargetInsideAnyMenu(target: Node | null, menuEl: HTMLElement | null): boolean {
    if (!target) {
        return false;
    }
    if (menuEl && typeof menuEl.contains === "function" && menuEl.contains(target)) {
        return true;
    }
    const el = target instanceof Element ? target : target.parentElement;
    if (!el || typeof el.closest !== "function") {
        return false;
    }
    return Boolean(el.closest(".b3-menu, .b3-menu__submenu, .de-touch-menu-shield"));
}

function bindMenuOutsideDismiss(
    menu: Menu,
    targetDoc: Document | null,
    onClosed: () => void,
    anchorEl?: HTMLElement | null,
): () => void {
    const rawEl = (menu as {element?: HTMLElement} | null | undefined)?.element;
    const doc = targetDoc ?? rawEl?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.addEventListener !== "function") {
        return () => {};
    }

    const resolveMenuEl = (): HTMLElement | null => {
        const cur = (menu as {element?: HTMLElement} | null | undefined)?.element;
        if (cur) {
            return cur;
        }
        return typeof doc.getElementById === "function" ? doc.getElementById("commonMenu") : null;
    };

    let disposed = false;
    const dismiss = (): void => {
        if (disposed) {
            return;
        }
        cleanup();
        onClosed();
        try {
            menu.close();
        } catch {
            // 忽略宿主菜单已卸载导致的关闭异常
        }
    };

    const onOutsidePointer = (ev: Event): void => {
        const menuEl = resolveMenuEl();
        if (menuEl?.classList?.contains("fn__none")) {
            cleanup();
            onClosed();
            return;
        }
        if (isTargetInsideAnyMenu(ev.target as Node | null, menuEl)) {
            return;
        }
        if ((ev.type === "pointerdown" || ev.type === "mousedown") && anchorEl && ev.target instanceof Node && anchorEl.contains(ev.target)) {
            recentlyDismissedAnchors.set(anchorEl, Date.now());
        }
        dismiss();
    };

    const onKeyDown = (ev: Event): void => {
        if ((ev as KeyboardEvent).key === "Escape") {
            dismiss();
        }
    };

    const onOutsideWheel = (ev: Event): void => {
        const menuEl = resolveMenuEl();
        if (menuEl?.classList?.contains("fn__none")) {
            cleanup();
            onClosed();
            return;
        }
        if (isTargetInsideAnyMenu(ev.target as Node | null, menuEl)) {
            return;
        }
        dismiss();
    };

    // 在捕获阶段监听外部点击/按下/滚轮/Esc 以及窗口失焦，彻底避免子元素 stopPropagation 或独立窗口拖拽区阻断菜单关闭
    doc.addEventListener("pointerdown", onOutsidePointer, true);
    doc.addEventListener("mousedown", onOutsidePointer, true);
    doc.addEventListener("click", onOutsidePointer, true);
    doc.addEventListener("keydown", onKeyDown, true);
    doc.addEventListener("wheel", onOutsideWheel, {capture: true, passive: true});
    const win = doc.defaultView;
    const onWindowBlur = (): void => {
        dismiss();
    };
    win?.addEventListener("blur", onWindowBlur);

    const cleanup = (): void => {
        if (disposed) {
            return;
        }
        disposed = true;
        doc.removeEventListener("pointerdown", onOutsidePointer, true);
        doc.removeEventListener("mousedown", onOutsidePointer, true);
        doc.removeEventListener("click", onOutsidePointer, true);
        doc.removeEventListener("keydown", onKeyDown, true);
        doc.removeEventListener("wheel", onOutsideWheel, true);
        win?.removeEventListener("blur", onWindowBlur);
    };
    return cleanup;
}

/**
 * 修正思源原生菜单在鼠标移出条目、悬停到分隔线/只读快捷栏或离开菜单后
 * `.b3-menu__item--current` 高亮状态与 `.b3-menu__item--show` 子菜单常显残留的问题。
 */
export function bindMenuHoverCleanup(menu: Menu | {element?: HTMLElement} | object): () => void {
    const rawEl = (menu as {element?: HTMLElement} | null | undefined)?.element;
    const menuEl = rawEl ?? (typeof document !== "undefined" ? document.getElementById("commonMenu") : null);
    if (!menuEl || typeof menuEl.addEventListener !== "function") {
        return () => {};
    }
    activeMenuCleanups.get(menuEl)?.();

    let hideSubmenuTimer: ReturnType<typeof setTimeout> | null = null;

    const cancelHideSubmenu = (): void => {
        if (hideSubmenuTimer !== null) {
            clearTimeout(hideSubmenuTimer);
            hideSubmenuTimer = null;
        }
    };

    const isTouchSheetMode = (): boolean =>
        menuEl.classList.contains("b3-menu--sheet") || menuEl.classList.contains("b3-menu--fullscreen");

    const clearCurrentHighlight = (): void => {
        menuEl.querySelectorAll(".b3-menu__item--current").forEach((el) => {
            el.classList.remove("b3-menu__item--current");
        });
    };

    const hideSubmenusOutside = (keepAnchor: Element | null): void => {
        if (isTouchSheetMode()) {
            return;
        }
        menuEl.querySelectorAll(".b3-menu__item--show").forEach((el) => {
            if (keepAnchor && (el === keepAnchor || (typeof el.contains === "function" && el.contains(keepAnchor)))) {
                return;
            }
            el.classList.remove("b3-menu__item--show");
        });
    };

    const scheduleHideSubmenus = (keepAnchor: Element | null): void => {
        if (isTouchSheetMode()) {
            return;
        }
        cancelHideSubmenu();
        hideSubmenuTimer = setTimeout(() => {
            hideSubmenuTimer = null;
            hideSubmenusOutside(keepAnchor);
        }, SUBMENU_HIDE_DELAY_MS);
    };

    const onMouseEnter = (): void => {
        cancelHideSubmenu();
    };

    const onMouseLeave = (): void => {
        clearCurrentHighlight();
        scheduleHideSubmenus(null);
    };

    const onMouseOver = (ev: Event): void => {
        const target = ev.target as Element | null;
        const item = target?.closest?.(".b3-menu__item") as HTMLElement | null;
        if (!item) {
            clearCurrentHighlight();
            const enclosingSubmenu = target?.closest?.(".b3-menu__submenu") as HTMLElement | null;
            const enclosingParent = enclosingSubmenu?.parentElement ?? null;
            scheduleHideSubmenus(enclosingParent);
            return;
        }
        if (
            item.classList.contains("b3-menu__item--readonly")
            || item.getAttribute("data-type") === "nobg"
            || item.classList.contains("b3-menu__item--disabled")
            || item.hasAttribute("disabled")
        ) {
            cancelHideSubmenu();
            clearCurrentHighlight();
            const enclosingSubmenu = item.closest?.(".b3-menu__submenu") as HTMLElement | null;
            hideSubmenusOutside(enclosingSubmenu?.parentElement ?? null);
            return;
        }
        cancelHideSubmenu();
        const subMenuEl = item.querySelector?.(":scope > .b3-menu__submenu");
        if (subMenuEl && target && typeof subMenuEl.contains === "function" && subMenuEl.contains(target)) {
            subMenuEl.querySelectorAll(".b3-menu__item--current").forEach((el) => {
                el.classList.remove("b3-menu__item--current");
            });
            hideSubmenusOutside(item);
            return;
        }
        hideSubmenusOutside(item);
    };

    menuEl.addEventListener("mouseenter", onMouseEnter);
    menuEl.addEventListener("mouseleave", onMouseLeave);
    menuEl.addEventListener("mouseover", onMouseOver);

    const cleanup = (): void => {
        cancelHideSubmenu();
        menuEl.removeEventListener("mouseenter", onMouseEnter);
        menuEl.removeEventListener("mouseleave", onMouseLeave);
        menuEl.removeEventListener("mouseover", onMouseOver);
        registeredMenuCleanups.delete(cleanup);
        if (activeMenuCleanups.get(menuEl) === cleanup) {
            activeMenuCleanups.delete(menuEl);
        }
    };
    activeMenuCleanups.set(menuEl, cleanup);
    registeredMenuCleanups.add(cleanup);
    return cleanup;
}

export function createTrackedMenu(
    menuId: string,
    targetDoc?: Document | null,
    anchorEl?: HTMLElement | null,
    onClosed?: () => void,
): Menu {
    closeAllTrackedMenus();
    let cleanupHover: (() => void) | null = null;
    let cleanupDismiss: (() => void) | null = null;
    let releaseMenuOpenClass: (() => void) | null = null;
    let handle: TrackedMenuHandle | null = null;
    let closedNotified = false;

    const detachAll = (): void => {
        cleanupHover?.();
        cleanupHover = null;
        cleanupDismiss?.();
        cleanupDismiss = null;
        releaseMenuOpenClass?.();
        releaseMenuOpenClass = null;
        if (handle) {
            activeTrackedMenus.delete(handle);
        }
        if (!closedNotified) {
            closedNotified = true;
            onClosed?.();
        }
    };

    const menu = new Menu(menuId, () => {
        detachAll();
    });
    const resolvedDoc = targetDoc ?? (menu as {element?: HTMLElement} | null | undefined)?.element?.ownerDocument
        ?? (typeof document !== "undefined" ? document : null);
    handle = {
        menu,
        close: () => {
            detachAll();
            try {
                menu.close();
            } catch {
                // 忽略重复关闭异常
            }
        },
    };
    activeTrackedMenus.add(handle);
    releaseMenuOpenClass = acquireMenuOpenClass(resolvedDoc);
    cleanupHover = bindMenuHoverCleanup(menu);
    cleanupDismiss = bindMenuOutsideDismiss(menu, resolvedDoc, detachAll, anchorEl);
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
    const dismissedAt = recentlyDismissedAnchors.get(anchor);
    if (dismissedAt !== undefined) {
        recentlyDismissedAnchors.delete(anchor);
        if (Date.now() - dismissedAt < ANCHOR_REOPEN_GUARD_MS) {
            return;
        }
    }
    const doc = getSafeDoc(anchor.ownerDocument);
    const rect = anchor.getBoundingClientRect();
    const menu = createTrackedMenu(menuId, doc, anchor);
    const builder = new SafeMenuBuilder(menu, doc);
    for (const item of items) {
        if (item.type === "separator") {
            builder.addSeparator();
        } else {
            builder.addItem(item);
        }
    }
    menu.open({
        x: rect.left,
        y: rect.bottom + 4,
        w: rect.width,
        h: rect.height,
    });
}

export function createSimpleMenu(
    menuId: string,
    items: IMenu[],
    position: {x: number; y: number},
    targetDoc?: Document | null,
): void {
    const doc = getSafeDoc(targetDoc ?? undefined);
    const menu = createTrackedMenu(menuId, doc);
    const builder = new SafeMenuBuilder(menu, doc);
    for (const item of items) {
        if (item.type === "separator") {
            builder.addSeparator();
        } else {
            builder.addItem(item);
        }
    }
    menu.open(position);
}
