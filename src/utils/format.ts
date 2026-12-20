const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

/** 去除内核文件名尾部可能附带的 `.sy` 扩展名。 */
export function stripSyExt(name: string): string {
    return name.replace(/\.sy$/i, "");
}

/** 规范化文档路径（确保以 `/` 开头且非根路径不以多余斜杠结尾）。 */
export function normalizeDocPath(docPath: string): string {
    const trimmed = docPath.trim();
    if (!trimmed || trimmed === "/") {
        return "/";
    }
    const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    const cleaned = withLeading.replace(/\/+/g, "/").replace(/\/+$/, "");
    return cleaned || "/";
}

/** 转义 SQL 字符串字面量中的单引号。 */
export function escapeSqlString(input: string): string {
    return input.replace(/'/g, "''");
}

/** 转义 SQL `LIKE ... ESCAPE '\\'` 模式中的通配符、反斜杠与单引号。 */
export function escapeSqlLikePattern(input: string): string {
    return escapeSqlString(input.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_"));
}

/** 还原基础 HTML 字符实体（用于解析思源 IAL 属性值）。 */
export function decodeHtmlEntities(text: string): string {
    if (!text.includes("&")) {
        return text;
    }
    return text
        .replace(/&quot;/g, "\"")
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
}

/** 转义 HTML 文本中的特殊字符。 */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** 格式化字节数，兼容空值与非负整数。 */
export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return "0 B";
    }
    const units = ["B", "KB", "MB", "GB"];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    const fixed = unitIndex === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
    return `${fixed} ${units[unitIndex]}`;
}

/** 将毫秒时间戳、秒时间戳或思源 `YYYYMMDDHHmmss` 字符串格式化为可读日期时间。 */
export function formatTimestamp(raw: number | string | null | undefined): string {
    if (raw === null || raw === undefined || raw === "") {
        return "";
    }
    let date: Date | null = null;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
        // 兼容秒级与毫秒级 Unix 时间戳
        const ms = raw < 1_000_000_000_000 ? raw * 1000 : raw;
        date = new Date(ms);
    } else if (typeof raw === "string") {
        const digits = raw.trim();
        if (/^\d{14}$/.test(digits)) {
            const year = Number(digits.slice(0, 4));
            const month = Number(digits.slice(4, 6)) - 1;
            const day = Number(digits.slice(6, 8));
            const hour = Number(digits.slice(8, 10));
            const minute = Number(digits.slice(10, 12));
            date = new Date(year, month, day, hour, minute);
        } else {
            const parsed = Number(digits);
            if (Number.isFinite(parsed) && parsed > 0) {
                const ms = parsed < 1_000_000_000_000 ? parsed * 1000 : parsed;
                date = new Date(ms);
            }
        }
    }
    if (!date || Number.isNaN(date.getTime())) {
        return "";
    }
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 将思源 `YYYYMMDDHHmmss` 字符串解析为毫秒时间戳，失败返回 0。 */
export function parseSiyuanTime(raw: string | number | null | undefined): number {
    if (typeof raw === "number") {
        if (!Number.isFinite(raw) || raw <= 0) {
            return 0;
        }
        return raw < 1_000_000_000_000 ? raw * 1000 : raw;
    }
    if (typeof raw !== "string") {
        return 0;
    }
    const digits = raw.trim();
    if (/^\d{14}$/.test(digits)) {
        const year = Number(digits.slice(0, 4));
        const month = Number(digits.slice(4, 6)) - 1;
        const day = Number(digits.slice(6, 8));
        const hour = Number(digits.slice(8, 10));
        const minute = Number(digits.slice(10, 12));
        const second = Number(digits.slice(12, 14));
        const ms = new Date(year, month, day, hour, minute, second).getTime();
        return Number.isNaN(ms) ? 0 : ms;
    }
    const num = Number(digits);
    if (Number.isFinite(num) && num > 0) {
        return num < 1_000_000_000_000 ? num * 1000 : num;
    }
    return 0;
}

/** 从思源块 `ial` 字符串中提取属性字典（如 `custom-*`、`title-img`、`bookmark`、`tags`）。 */
export function parseIalAttributes(ial: string | null | undefined): Record<string, string> {
    const result: Record<string, string> = {};
    if (!ial) {
        return result;
    }
    const regex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let match: RegExpExecArray | null = regex.exec(ial);
    while (match !== null) {
        result[match[1]] = decodeHtmlEntities(match[2]);
        match = regex.exec(ial);
    }
    return result;
}

/**
 * 解析思源标签属性（`ial.tags` / `blocks.tag`）。
 * 思源用逗号分隔多个标签（见内核 `strings.Split(tags, ",")`），
 * 单个标签内部允许含空格，因此不能按空白字符拆分。
 */
export function parseTagList(raw: string | null | undefined): string[] {
    if (!raw) {
        return [];
    }
    const tags: string[] = [];
    for (const part of String(raw).replace(/，/g, ",").split(",")) {
        const tag = part.trim().replace(/^#+|#+$/g, "").trim();
        if (tag && !tags.includes(tag)) {
            tags.push(tag);
        }
    }
    return tags;
}

/** 不同版本或第三方思源图标包缺失时的跨版本兼容回退表。 */
const ICON_FALLBACK_MAP: Record<string, readonly string[]> = {
    iconAddDoc: ["iconFile", "iconAdd"],
    iconFileText: ["iconFolder", "iconFile"],
    iconLayoutGrid: ["iconLayout", "iconList"],
    iconListTree: ["iconSearch", "iconList"],
    iconNewNoteBook: ["iconFilesRoot", "iconFolder", "iconAdd"],
    iconNotebook: ["iconFilesRoot", "iconFolder"],
    iconPanelRight: ["iconLayoutRight", "iconInfo"],
    iconSelectAll: ["iconSelect", "iconCheck"],
    iconTabItem: ["iconLayout", "iconOpenWindow"],
    iconFiles: ["iconFilesRoot", "iconFolder", "iconFile"],
    iconCalendarPlus: ["iconCalendar", "iconAddDoc", "iconAdd"],
    iconLayoutBottom: ["iconLayout", "iconDown"],
    iconWorkspace: ["iconFilesRoot", "iconFolder"],
    iconOpenWindow: ["iconDock", "iconRight"],
    iconPreview: ["iconEye", "iconInfo"],
    iconEmoji: ["iconSparkles", "iconStar"],
};

/**
 * 解析当前宿主的图标符号 ID：
 * - 若文档尚未挂载思源图标精灵（如单元测试），直接返回原 ID；
 * - 若目标 `<symbol>` 在当前图标包中缺失，则按兼容表回退到首个存在的通用图标。
 */
export function resolveAvailableIconId(doc: Document, iconId: string): string {
    const cleanId = iconId.startsWith("#") ? iconId.slice(1) : iconId;
    if (!cleanId || typeof doc.getElementById !== "function") {
        return cleanId;
    }
    const spriteLoaded = Boolean(doc.getElementById("iconFolder") || doc.getElementById("iconFile"));
    if (!spriteLoaded || doc.getElementById(cleanId)) {
        return cleanId;
    }
    const fallbacks = ICON_FALLBACK_MAP[cleanId];
    if (fallbacks) {
        for (const candidate of fallbacks) {
            if (doc.getElementById(candidate)) {
                return candidate;
            }
        }
    }
    return cleanId;
}

/** 创建引用思源内置 `<symbol>` 的 SVG 节点（绝不向 `<svg>` 写入 `textContent`）。 */
export function createSvgIcon(doc: Document, iconId: string, className = ""): SVGSVGElement {
    const svg = doc.createElementNS(SVG_NS, "svg");
    if (className) {
        svg.setAttribute("class", className);
    }
    svg.setAttribute("aria-hidden", "true");
    const use = doc.createElementNS(SVG_NS, "use");
    const resolvedId = resolveAvailableIconId(doc, iconId);
    const href = resolvedId.startsWith("#") ? resolvedId : `#${resolvedId}`;
    use.setAttribute("href", href);
    use.setAttributeNS(XLINK_NS, "xlink:href", href);
    svg.appendChild(use);
    return svg;
}

/** 判断图标字符串属于动态图标、网络图片、本地自定义图标还是 Unicode Hex。 */
export function classifyIconValue(rawIcon: string): "empty" | "dynamic" | "network" | "custom" | "unicode" {
    const value = rawIcon.trim();
    if (!value) {
        return "empty";
    }
    if (value.startsWith("api/icon/getDynamicIcon") || value.startsWith("/api/icon/getDynamicIcon")) {
        return "dynamic";
    }
    if (/^https?:\/\//i.test(value)) {
        return "network";
    }
    if (value.includes(".") || value.includes("/")) {
        return "custom";
    }
    return "unicode";
}

/** 将十六进制编码（如 `1f4d6` 或 `1f469-200d-1f4bb`）转为 Emoji 字符，失败回退空串。 */
export function unicodeHexToEmoji(hex: string): string {
    const trimmed = hex.trim();
    if (!trimmed) {
        return "";
    }
    try {
        const parts = trimmed.split("-").filter(Boolean);
        if (parts.length === 0 || parts.some((p) => !/^[0-9a-fA-F]+$/.test(p))) {
            return "";
        }
        return parts.map((p) => String.fromCodePoint(parseInt(p, 16))).join("");
    } catch {
        return "";
    }
}

/** 规范化拼接笔记本名与文档人类可读路径，确保中间仅有一个 `/`。 */
export function formatFullHPath(notebookName: string, hPath: string): string {
    const cleanNb = notebookName.trim().replace(/\/+$/, "");
    const cleanPath = hPath.trim().replace(/^\/+/, "");
    if (!cleanNb) {
        return cleanPath ? `/${cleanPath}` : "/";
    }
    if (!cleanPath) {
        return `/${cleanNb}`;
    }
    return `${cleanNb}/${cleanPath}`;
}

export type FileTreeDefaultIconKind = "notebook" | "folder" | "file" | "lock";

const FILE_TREE_SVG_ICONS: Record<FileTreeDefaultIconKind, string> = {
    notebook: "iconNotebook",
    folder: "iconFileText",
    file: "iconFile",
    lock: "iconLock",
};

interface SiyuanRuntimeIconsWindow {
    siyuan?: {
        config?: {
            fileTree?: {
                useSVGDefaultIcon?: boolean;
            };
        };
        storage?: Record<string, Record<string, string> | undefined>;
    };
}

/** 返回当前思源默认图标配置签名，用于判断图标外观设置是否发生变化。 */
export function getSiYuanIconConfigSig(doc: Document): string {
    const win = doc.defaultView as SiyuanRuntimeIconsWindow | null;
    const useSvg = win?.siyuan?.config?.fileTree?.useSVGDefaultIcon === true ? "1" : "0";
    const localImages = win?.siyuan?.storage?.["local-images"];
    return `${useSvg}|${localImages?.file ?? ""}|${localImages?.folder ?? ""}|${localImages?.note ?? ""}`;
}

/** 读取思源运行时默认文档树图标配置，与宿主文档树表现保持完全一致。 */
function resolveSiYuanDefaultFileTreeIcon(
    doc: Document,
    defaultKind: FileTreeDefaultIconKind,
): {emojiValue?: string; svgId: string} {
    const svgId = FILE_TREE_SVG_ICONS[defaultKind];
    const win = doc.defaultView as SiyuanRuntimeIconsWindow | null;
    const useSvgOnly = win?.siyuan?.config?.fileTree?.useSVGDefaultIcon === true;
    if (useSvgOnly) {
        return {svgId};
    }
    if (defaultKind === "lock") {
        return {emojiValue: "1f512-fe0f", svgId};
    }
    const localImages = win?.siyuan?.storage?.["local-images"];
    const emojiKey = defaultKind === "notebook" ? "note" : defaultKind;
    const emojiValue = localImages?.[emojiKey];
    if (typeof emojiValue === "string" && emojiValue.trim()) {
        return {emojiValue: emojiValue.trim(), svgId};
    }
    return {svgId};
}

/** 规范化思源动态图标 URL（兼容无前导斜杠、HTML 转义 `&amp;`，并按需绑定目标块 ID）。 */
export function normalizeDynamicIconSrc(rawIcon: string, targetId?: string): string {
    const clean = rawIcon.trim().replaceAll("&amp;", "&");
    const withLeadingSlash = clean.startsWith("/") ? clean : `/${clean}`;
    const qIndex = withLeadingSlash.indexOf("?");
    if (qIndex < 0) {
        return withLeadingSlash;
    }
    const base = withLeadingSlash.slice(0, qIndex);
    const params = new URLSearchParams(withLeadingSlash.slice(qIndex + 1));
    if (params.get("type") === "8" && targetId && !params.get("id")) {
        params.set("id", targetId);
    }
    params.sort();
    const query = params.toString();
    return query ? `${base}?${query}` : base;
}

/**
 * 与思源原生文档树完全一致的图标渲染：
 * - 自定义图标直接按动态图标 / 网络图 / 本地自定义图 / Emoji 渲染；
 * - 无自定义图标时读取思源 `useSVGDefaultIcon` 与 `local-images`；
 * - SVG 回退不附带主色上色，保持中性色。
 */
export function renderFileTreeIconElement(
    doc: Document,
    iconValue: string | undefined,
    defaultKind: FileTreeDefaultIconKind,
    className = "de-item-icon",
    targetId?: string,
): HTMLElement {
    const raw = (iconValue ?? "").trim();
    if (raw) {
        return renderItemIconElement(doc, raw, FILE_TREE_SVG_ICONS[defaultKind], className, targetId);
    }
    const resolved = resolveSiYuanDefaultFileTreeIcon(doc, defaultKind);
    return renderItemIconElement(doc, resolved.emojiValue, resolved.svgId, className, targetId);
}

/** 安全渲染笔记本或文档图标为 DOM 节点（支持动态图标、自定义图片、Emoji 与思源 SVG 回退）。 */
export function renderItemIconElement(
    doc: Document,
    iconValue: string | undefined,
    fallbackSvgId: string,
    className = "de-item-icon",
    targetId?: string,
): HTMLElement {
    const wrapper = doc.createElement("span");
    wrapper.className = className && className !== "de-item-icon"
        ? `de-item-icon ${className}`
        : "de-item-icon";

    const raw = (iconValue ?? "").trim();
    const kind = classifyIconValue(raw);

    if (kind === "dynamic" || kind === "network" || kind === "custom") {
        let imgSrc = "";
        if (kind === "dynamic") {
            imgSrc = normalizeDynamicIconSrc(raw, targetId);
        } else if (kind === "network") {
            imgSrc = raw.replaceAll("&amp;", "&");
        } else {
            const decoded = raw.replaceAll("&amp;", "&");
            if (/[\\?#\u0000-\u001f]/.test(decoded)) {
                wrapper.appendChild(createSvgIcon(doc, fallbackSvgId, "de-item-icon__svg"));
                return wrapper;
            }
            const segments = decoded.replace(/^\/+/, "").split("/").filter(Boolean);
            if (segments.length === 0 || segments.some((seg) => seg === "." || seg === "..")) {
                wrapper.appendChild(createSvgIcon(doc, fallbackSvgId, "de-item-icon__svg"));
                return wrapper;
            }
            imgSrc = `/emojis/${segments.map((seg) => encodeURIComponent(seg)).join("/")}`;
        }
        const img = doc.createElement("img");
        img.className = "de-item-icon__img";
        img.alt = "";
        img.loading = "lazy";
        img.src = imgSrc;
        if (kind === "network") {
            img.referrerPolicy = "no-referrer";
        }
        img.addEventListener("error", () => {
            img.replaceWith(createSvgIcon(doc, fallbackSvgId, "de-item-icon__svg"));
        });
        wrapper.appendChild(img);
        return wrapper;
    }

    if (kind === "unicode") {
        const emoji = unicodeHexToEmoji(raw);
        if (emoji) {
            const span = doc.createElement("span");
            span.className = "de-item-icon__emoji";
            span.textContent = emoji;
            wrapper.appendChild(span);
            return wrapper;
        }
    }

    wrapper.appendChild(createSvgIcon(doc, fallbackSvgId, "de-item-icon__svg"));
    return wrapper;
}

/** 生成思源菜单项图标 HTML：条目自身图标优先，缺失时按思源「默认图标使用 SVG」设置回退。 */
export function renderMenuIconHTML(
    doc: Document,
    iconValue: string | undefined,
    defaultKind: FileTreeDefaultIconKind,
    targetId?: string,
): string {
    return renderFileTreeIconElement(doc, iconValue, defaultKind, "b3-menu__icon", targetId).outerHTML;
}

/** 写入纯文本到剪贴板，优先 Clipboard API，不支持时回退到 execCommand。 */
export async function copyPlainText(doc: Document, text: string): Promise<boolean> {
    const win = doc.defaultView;
    if (win?.navigator?.clipboard?.writeText) {
        try {
            await win.navigator.clipboard.writeText(text);
            return true;
        } catch {
            // 降级到传统选区复制方案
        }
    }
    const textarea = doc.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "-9999px";
    doc.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    let ok = false;
    try {
        ok = doc.execCommand("copy");
    } catch {
        ok = false;
    } finally {
        textarea.remove();
    }
    return ok;
}

const NON_READABLE_CODE_LANGS = new Set([
    "mermaid",
    "echarts",
    "abc",
    "graphviz",
    "dot",
    "flowchart",
    "plantuml",
    "mindmap",
    "chart",
    "vega",
    "vega-lite",
    "wavedrom",
    "d2",
    "tikz",
    "infographic",
    "excalidraw",
    "widget",
    "siyuan",
    "dataview",
    "dataviewjs",
    "embed",
    "query",
    "custom",
]);

function isNonReadableCodeBlock(info: string, body: string): boolean {
    const lang = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (lang.startsWith(";;;") || lang.includes("/")) {
        return true;
    }
    if (lang && NON_READABLE_CODE_LANGS.has(lang)) {
        return true;
    }
    const firstLine = body.trimStart().split(/\r?\n/, 1)[0]?.trim() ?? "";
    if (firstLine.startsWith(";;;")) {
        return true;
    }
    return false;
}

/** 将 Markdown 正文清洗为适合详情窗格展示的纯文本摘要（去除自定义块、非阅读块与 Markdown 标记）。 */
export function extractMarkdownSummary(markdown: string, maxChars = 1200): string {
    if (!markdown) {
        return "";
    }
    let text = markdown.replace(/\r\n?/g, "\n");

    // 1. 去除文档开头 YAML Frontmatter
    text = text.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "");

    // 2. 处理围栏代码块（``` 或 ~~~）：去除自定义块、插件块与非用户阅读的图表/挂件块，普通代码块仅去围栏
    text = text.replace(
        /^[ \t]*(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm,
        (_match, _fence: string, info: string, body: string) =>
            isNonReadableCodeBlock(info, body) ? "" : body,
    );

    // 3. 去除独立 ;;; 自定义块（如 ;;;button-in-siyuan/button ... ;;;）
    text = text.replace(/^[ \t]*;;;[^\n]*\n[\s\S]*?^[ \t]*;;;[ \t]*$/gm, "");
    text = text.replace(/^[ \t]*;;;[^\s\n]+[^\n]*(?:\n(?!\n)[^\n]*)*$/gm, "");

    // 4. 去除思源超级块围栏标记（保留内部用户正文）
    text = text.replace(/^[ \t]*(?:\{\{\{(?:row|col)\b[^\n]*|\}\}\})[ \t]*(?:\n|$)/gm, "");

    // 5. 去除思源嵌入查询块 {{select ...}} 与块级公式 $$...$$
    text = text.replace(/\{\{[\s\S]*?\}\}/g, "");
    text = text.replace(/^[ \t]*\$\$[\s\S]*?^[ \t]*\$\$[ \t]*(?:\n|$)/gm, "");

    // 6. 去除 HTML 注释及非用户阅读的 HTML 块（挂件 iframe、数据库属性视图、脚本、样式、音视频、SVG）
    text = text.replace(/<!--[\s\S]*?-->/g, "");
    text = text.replace(
        /<(script|style|iframe|video|audio|svg|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi,
        "",
    );
    text = text.replace(
        /<div\b[^>]*data-type=["']NodeAttributeView["'][^>]*>[\s\S]*?<\/div>/gi,
        "",
    );
    text = text.replace(/<(?:img|hr|iframe|video|audio|embed)\b[^>]*\/?>/gi, "");
    text = text.replace(/<br\s*\/?>/gi, "\n");
    text = text.replace(/<\/?[a-zA-Z][^>]*>/g, "");

    // 7. 去除思源 IAL 属性块、目录标记、参考链接定义、脚注定义与分割线
    text = text.replace(/\{:\s*[^}\n]+\}/g, "");
    text = text.replace(/^[ \t]*\[TOC\][ \t]*(?:\n|$)/gim, "");
    text = text.replace(/^[ \t]*\[[^\]]+\]:[ \t]+\S+.*(?:\n|$)/gm, "");
    text = text.replace(/^[ \t]*\[\^[^\]]+\]:[ \t]*/gm, "");
    text = text.replace(/^[ \t]*(?:[-*_][ \t]*){3,}(?:\n|$)/gm, "");

    // 8. 去除图片、处理思源块引用与 Markdown 链接
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
    text = text.replace(/!\[[^\]]*\]\[[^\]]*\]/g, "");
    text = text.replace(/\(\([0-9a-zA-Z-]+(?:\s+["']([^"']*)["'])?\)\)/g, "$1");
    text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
    text = text.replace(/\[\^[^\]]+\]/g, "");

    // 9. 去除块级 Markdown 标记（引用、Callout、标题、任务列表、无序/有序列表、表格分隔线与竖线）
    text = text.replace(/^[ \t]*(?:>[ \t]*)+/gm, "");
    text = text.replace(/^\[![A-Za-z0-9_-]+\][ \t]*(?:\n|$)/gm, "");
    text = text.replace(/^\[![A-Za-z0-9_-]+\][ \t]+/gm, "");
    text = text.replace(/^[ \t]*#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/gm, "$1");
    text = text.replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+\[[ xX]\][ \t]+/gm, "");
    text = text.replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm, "");
    text = text.replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*(?:\n|$)/gm, "");
    text = text.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_m, row: string) =>
        row
            .split("|")
            .map((cell) => cell.trim())
            .filter(Boolean)
            .join(" "),
    );

    // 10. 去除行内 Markdown 标记（行内代码、加粗、斜体、删除线、高亮、上下标、标签、行内公式、转义符）
    text = text.replace(/`([^`\n]+)`/g, "$1");
    text = text.replace(/`+/g, "");
    text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, "$1");
    text = text.replace(/___([^_\n]+)___/g, "$1");
    text = text.replace(/\*\*([^*\n]+)\*\*/g, "$1");
    text = text.replace(/(^|[^\w])__([^_\n]+)__(?=[^\w]|$)/g, "$1$2");
    text = text.replace(/\*([^*\n]+)\*/g, "$1");
    text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2");
    text = text.replace(/~~([^~\n]+)~~/g, "$1");
    text = text.replace(/==([^=\n]+)==/g, "$1");
    text = text.replace(/\^([^\^\n]+)\^/g, "$1");
    text = text.replace(/~([^~\n]+)~/g, "$1");
    text = text.replace(/#([^#\n]+)#/g, "$1");
    text = text.replace(/\$([^$\n]+)\$/g, "$1");
    text = text.replace(/\\([\\`*_{}[\]()#+\-.!~|])/g, "$1");

    // 11. 规范化空白与换行
    const cleaned = text
        .split("\n")
        .map((line) => line.trim())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    if (cleaned.length <= maxChars) {
        return cleaned;
    }
    return `${cleaned.slice(0, maxChars).trimEnd()}…`;
}
