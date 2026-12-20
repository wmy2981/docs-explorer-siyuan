import {copyPlainText} from "../../utils/format";
import {createTrackedMenu, getSafeDoc, SafeMenuBuilder} from "./helpers";

export interface InputContextMenuOptions {
    t: (key: string) => string;
}

const TEXT_INPUT_TYPES = new Set([
    "",
    "text",
    "search",
    "url",
    "tel",
    "email",
    "password",
    "number",
]);

interface InputSelectionSnapshot {
    supportsRange: boolean;
    start: number;
    end: number;
    selectedText: string;
}

/** 判断目标节点是否为可编辑文本输入控件（排除 checkbox/file/button 等非文本控件）。 */
export function isTextEditableInput(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
    if (!target || typeof target !== "object") {
        return false;
    }
    const node = target as HTMLElement;
    if (node.tagName === "TEXTAREA") {
        return !(node as HTMLTextAreaElement).disabled;
    }
    if (node.tagName === "INPUT") {
        const input = node as HTMLInputElement;
        if (input.disabled) {
            return false;
        }
        return TEXT_INPUT_TYPES.has((input.type || "text").toLowerCase());
    }
    return false;
}

function readInputSelection(input: HTMLInputElement | HTMLTextAreaElement): InputSelectionSnapshot {
    try {
        const start = input.selectionStart;
        const end = input.selectionEnd;
        if (typeof start === "number" && typeof end === "number") {
            return {
                supportsRange: true,
                start,
                end,
                selectedText: input.value.slice(start, end),
            };
        }
    } catch {
        // 部分输入类型（如 type="number"）不支持 selectionStart / selectionEnd
    }
    const winSel = input.ownerDocument.defaultView?.getSelection?.()?.toString() ?? "";
    return {
        supportsRange: false,
        start: 0,
        end: input.value.length,
        selectedText: winSel || input.value,
    };
}

function focusAndSetRange(
    input: HTMLInputElement | HTMLTextAreaElement,
    supportsRange: boolean,
    start: number,
    end: number,
): void {
    if (!input.isConnected) {
        return;
    }
    input.focus({preventScroll: true});
    if (supportsRange) {
        try {
            input.setSelectionRange(start, end);
        } catch {
            // 忽略不支持选区范围的输入类型
        }
    }
}

function replaceInputRange(
    input: HTMLInputElement | HTMLTextAreaElement,
    sel: InputSelectionSnapshot,
    replacement: string,
): void {
    focusAndSetRange(input, sel.supportsRange, sel.start, sel.end);
    const doc = input.ownerDocument;
    if (sel.supportsRange) {
        const originalValue = input.value;
        const expectedValue = `${originalValue.slice(0, sel.start)}${replacement}${originalValue.slice(sel.end)}`;
        let appliedByExec = false;
        if (typeof doc.execCommand === "function") {
            try {
                appliedByExec = replacement.length > 0
                    ? doc.execCommand("insertText", false, replacement)
                    : doc.execCommand("delete", false);
            } catch {
                appliedByExec = false;
            }
        }
        if (!appliedByExec || input.value !== expectedValue) {
            if (typeof input.setRangeText === "function") {
                input.setRangeText(replacement, sel.start, sel.end, "end");
            } else {
                input.value = expectedValue;
                const caret = sel.start + replacement.length;
                try {
                    input.setSelectionRange(caret, caret);
                } catch {
                    // 忽略不支持选区范围的输入类型
                }
            }
            input.dispatchEvent(new Event("input", {bubbles: true}));
        }
        return;
    }

    input.value = replacement;
    input.dispatchEvent(new Event("input", {bubbles: true}));
    input.dispatchEvent(new Event("change", {bubbles: true}));
}

async function readClipboardPlainText(doc: Document): Promise<string | null> {
    const win = doc.defaultView;
    if (win?.navigator?.clipboard?.readText) {
        try {
            return await win.navigator.clipboard.readText();
        } catch {
            // 降级到传统 execCommand 粘贴
        }
    }
    return null;
}

/** 弹出与思源原生风格一致的输入框右键菜单（撤销、重做、剪切、复制、粘贴、删除、全选）。 */
export function showInputContextMenu(
    input: HTMLInputElement | HTMLTextAreaElement,
    position: {x: number; y: number},
    options: InputContextMenuOptions,
): void {
    const doc = getSafeDoc(input.ownerDocument);
    if (!doc) {
        return;
    }

    const sel = readInputSelection(input);
    const isReadOnly = input.readOnly || input.disabled;
    const hasSelection = sel.supportsRange ? sel.end > sel.start : input.value.length > 0;
    const hasValue = input.value.length > 0;

    let menuClosed = false;
    let actionExecuted = false;
    let asyncActionPending = false;
    let menuElRef: HTMLElement | null = null;

    const preventMenuMouseDown = (ev: MouseEvent): void => {
        ev.preventDefault();
    };

    input.dataset.deInputMenuOpen = "1";

    const menu = createTrackedMenu("de-input-context-menu", doc, input, () => {
        menuClosed = true;
        if (menuElRef) {
            menuElRef.removeEventListener("mousedown", preventMenuMouseDown);
            menuElRef = null;
        }
        if (!asyncActionPending) {
            delete input.dataset.deInputMenuOpen;
            if (!actionExecuted && input.isConnected && doc.activeElement !== input) {
                input.dispatchEvent(new Event("blur"));
            }
        }
    });

    const rawMenuEl = (menu as {element?: HTMLElement} | null | undefined)?.element;
    if (rawMenuEl && typeof rawMenuEl.addEventListener === "function") {
        menuElRef = rawMenuEl;
        menuElRef.addEventListener("mousedown", preventMenuMouseDown);
    }

    const runSyncAction = (fn: () => void): void => {
        actionExecuted = true;
        fn();
        if (input.isConnected && doc.activeElement !== input) {
            input.focus({preventScroll: true});
        }
    };

    const runAsyncAction = (fn: () => Promise<void>): void => {
        actionExecuted = true;
        asyncActionPending = true;
        input.dataset.deInputMenuOpen = "1";
        void fn().finally(() => {
            asyncActionPending = false;
            if (menuClosed) {
                delete input.dataset.deInputMenuOpen;
            }
        });
    };

    const builder = new SafeMenuBuilder(menu, doc);

    builder.addItem({
        icon: "iconUndo",
        label: options.t("undo"),
        accelerator: "Ctrl+Z",
        disabled: isReadOnly,
        click: () => {
            if (isReadOnly) {
                return;
            }
            runSyncAction(() => {
                focusAndSetRange(input, sel.supportsRange, sel.start, sel.end);
                if (typeof doc.execCommand === "function") {
                    try {
                        doc.execCommand("undo");
                    } catch {
                        // 忽略不支持撤销的环境
                    }
                }
            });
        },
    });
    builder.addItem({
        icon: "iconRedo",
        label: options.t("redo"),
        accelerator: "Ctrl+Y",
        disabled: isReadOnly,
        click: () => {
            if (isReadOnly) {
                return;
            }
            runSyncAction(() => {
                focusAndSetRange(input, sel.supportsRange, sel.start, sel.end);
                if (typeof doc.execCommand === "function") {
                    try {
                        doc.execCommand("redo");
                    } catch {
                        // 忽略不支持重做的环境
                    }
                }
            });
        },
    });

    builder.addSeparator();

    builder.addItem({
        icon: "iconCut",
        label: options.t("cut"),
        accelerator: "Ctrl+X",
        disabled: isReadOnly || !hasSelection,
        click: () => {
            if (isReadOnly || !hasSelection) {
                return;
            }
            const textToCopy = sel.selectedText;
            runAsyncAction(async () => {
                replaceInputRange(input, sel, "");
                await copyPlainText(doc, textToCopy);
                focusAndSetRange(input, sel.supportsRange, sel.start, sel.start);
            });
        },
    });
    builder.addItem({
        icon: "iconCopy",
        label: options.t("copy"),
        accelerator: "Ctrl+C",
        disabled: !hasSelection,
        click: () => {
            if (!hasSelection) {
                return;
            }
            const textToCopy = sel.selectedText;
            runAsyncAction(async () => {
                await copyPlainText(doc, textToCopy);
                focusAndSetRange(input, sel.supportsRange, sel.start, sel.end);
            });
        },
    });
    builder.addItem({
        icon: "iconPaste",
        label: options.t("paste"),
        accelerator: "Ctrl+V",
        disabled: isReadOnly,
        click: () => {
            if (isReadOnly) {
                return;
            }
            runAsyncAction(async () => {
                const text = await readClipboardPlainText(doc);
                if (text !== null) {
                    replaceInputRange(input, sel, text);
                    return;
                }
                focusAndSetRange(input, sel.supportsRange, sel.start, sel.end);
                if (typeof doc.execCommand === "function") {
                    try {
                        doc.execCommand("paste");
                    } catch {
                        // 忽略受限浏览器环境下的粘贴异常
                    }
                }
            });
        },
    });
    builder.addItem({
        icon: "iconTrashcan",
        label: options.t("delete"),
        accelerator: "Del",
        disabled: isReadOnly || !hasSelection,
        click: () => {
            if (isReadOnly || !hasSelection) {
                return;
            }
            runSyncAction(() => {
                replaceInputRange(input, sel, "");
            });
        },
    });

    builder.addSeparator();

    builder.addItem({
        icon: "iconSelectAll",
        label: options.t("selectAll"),
        accelerator: "Ctrl+A",
        disabled: !hasValue,
        click: () => {
            if (!hasValue) {
                return;
            }
            runSyncAction(() => {
                input.focus({preventScroll: true});
                input.select();
            });
        },
    });

    menu.open({x: position.x, y: position.y});
}

/** 为指定容器内的所有文本输入控件绑定右键上下文菜单，返回解绑函数。 */
export function bindInputContextMenu(
    container: HTMLElement,
    options: InputContextMenuOptions,
): () => void {
    const onContextMenu = (ev: MouseEvent): void => {
        if (ev.shiftKey) {
            return;
        }
        const target = ev.target;
        if (!isTextEditableInput(target)) {
            return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        showInputContextMenu(target, {x: ev.clientX, y: ev.clientY}, options);
    };
    container.addEventListener("contextmenu", onContextMenu);
    return () => {
        container.removeEventListener("contextmenu", onContextMenu);
    };
}
