import {describe, expect, it} from "vitest";
import {
    classifyIconValue,
    escapeHtml,
    escapeSqlString,
    extractMarkdownSummary,
    formatBytes,
    formatFullHPath,
    formatTimestamp,
    normalizeDocPath,
    normalizeDynamicIconSrc,
    parseIalAttributes,
    parseSiyuanTime,
    parseTagList,
    renderFileTreeIconElement,
    renderItemIconElement,
    resolveAvailableIconId,
    stripSyExt,
    unicodeHexToEmoji,
} from "../src/utils/format";

describe("format utilities", () => {
    it("strips .sy suffix and normalizes paths", () => {
        expect(stripSyExt("My Document.sy")).toBe("My Document");
        expect(stripSyExt("NoSuffix")).toBe("NoSuffix");
        expect(normalizeDocPath("")).toBe("/");
        expect(normalizeDocPath("///")).toBe("/");
        expect(normalizeDocPath("a//b/c/")).toBe("/a/b/c");
        expect(formatFullHPath("To Do", "/进行中")).toBe("To Do/进行中");
        expect(formatFullHPath("To Do/", "进行中")).toBe("To Do/进行中");
        expect(formatFullHPath("To Do", "")).toBe("/To Do");
    });

    it("formats bytes and timestamps cleanly", () => {
        expect(formatBytes(0)).toBe("0 B");
        expect(formatBytes(512)).toBe("512 B");
        expect(formatBytes(2048)).toBe("2.0 KB");
        expect(formatTimestamp("20261206173045")).toBe("2026-12-06 17:30");
        expect(parseSiyuanTime("20261206173045")).toBeGreaterThan(0);
    });

    it("parses IAL attributes and classifies icons", () => {
        const ial = parseIalAttributes('{: id="202601" tags="a,b" alias="x"}');
        expect(ial.id).toBe("202601");
        expect(ial.tags).toBe("a,b");
        expect(ial.alias).toBe("x");

        expect(classifyIconValue("")).toBe("empty");
        expect(classifyIconValue("api/icon/getDynamicIcon?type=8&content=A")).toBe("dynamic");
        expect(classifyIconValue("/api/icon/getDynamicIcon?type=1&content=B")).toBe("dynamic");
        expect(normalizeDynamicIconSrc("api/icon/getDynamicIcon?type=8&amp;content=A", "20260101")).toBe(
            "/api/icon/getDynamicIcon?content=A&id=20260101&type=8",
        );
        expect(classifyIconValue("https://example.com/a.png")).toBe("network");
        expect(classifyIconValue("custom/icon.svg")).toBe("custom");
        expect(classifyIconValue("1f4d6")).toBe("unicode");
        expect(unicodeHexToEmoji("1f4d6")).toBe("📖");
    });

    it("splits tag lists by comma only, keeping spaces inside a tag", () => {
        expect(parseTagList("Claude Code Automation")).toEqual(["Claude Code Automation"]);
        expect(parseTagList("Claude Code Automation,Code")).toEqual(["Claude Code Automation", "Code"]);
        expect(parseTagList("#a#, #b#")).toEqual(["a", "b"]);
        expect(parseTagList("a，b")).toEqual(["a", "b"]);
        expect(parseTagList(" a , , a ")).toEqual(["a"]);
        expect(parseTagList("")).toEqual([]);
        expect(parseTagList(null)).toEqual([]);
    });

    it("extracts readable plain-text markdown summary without custom/non-readable blocks", () => {
        const md = "---\ntitle: Test\n---\n# Heading\n- **Bold** *italic* ~~del~~ ==mark== item [link](https://example.com){: id=\"1\"}";
        const summary = extractMarkdownSummary(md, 100);
        expect(summary).toBe("Heading\nBold italic del mark item link");

        const richMd = [
            "![image](assets/cover.png)",
            "",
            "```;;;button-in-siyuan/button",
            '{"text":"移动已完成待办","icon":"iconMove","action":{"type":"script"}}',
            "```",
            "",
            ";;;custom-plugin/widget",
            '{"foo":"bar"}',
            ";;;",
            "",
            "```mermaid",
            "graph TD; A-->B;",
            "```",
            "",
            '{{select * from blocks where content like "%todo%"}}',
            '<iframe src="/widgets/calendar/" data-subtype="widget"></iframe>',
            '<div data-type="NodeAttributeView" data-av-id="20260101-abc"></div>',
            "{{{col",
            "> [!NOTE]",
            "> 真正的用户正文，包含 ((20260101120000-abcdefg \"引用标题\")) 与 #效率# 标签",
            "}}}",
            "- [x] 已完成事项",
            "| 列A | 列B |",
            "| --- | --- |",
            "| 值1 | 值2 |",
        ].join("\n");

        const richSummary = extractMarkdownSummary(richMd, 400);
        expect(richSummary).not.toContain("[image]");
        expect(richSummary).not.toContain("button-in-siyuan");
        expect(richSummary).not.toContain("custom-plugin");
        expect(richSummary).not.toContain("graph TD");
        expect(richSummary).not.toContain("select * from blocks");
        expect(richSummary).not.toContain("iframe");
        expect(richSummary).not.toContain("NodeAttributeView");
        expect(richSummary).not.toContain("{{{col");
        expect(richSummary).not.toContain("[!NOTE]");
        expect(richSummary).toBe("真正的用户正文，包含 引用标题 与 效率 标签\n已完成事项\n列A 列B\n值1 值2");
    });

    it("preserves de-item-icon base class on rendered icon wrappers", () => {
        const makeEl = () => ({
            className: "",
            style: {},
            attributes: {} as Record<string, string>,
            children: [] as unknown[],
            setAttribute(k: string, v: string) {
                this.attributes[k] = v;
            },
            setAttributeNS(_ns: string, k: string, v: string) {
                this.attributes[k] = v;
            },
            appendChild(child: unknown) {
                this.children.push(child);
            },
            addEventListener() {},
        });
        const fakeDoc = {
            defaultView: null,
            createElement: () => makeEl(),
            createElementNS: () => makeEl(),
            getElementById: () => null,
        } as unknown as Document;

        const el1 = renderItemIconElement(fakeDoc, "1f4d6", "iconFile", "de-details__hero");
        expect(el1.className).toBe("de-item-icon de-details__hero");

        const el2 = renderFileTreeIconElement(fakeDoc, "", "folder", "de-card__icon");
        expect(el2.className).toBe("de-item-icon de-card__icon");

        const el3 = renderItemIconElement(fakeDoc, "", "iconFile");
        expect(el3.className).toBe("de-item-icon");

        // Rejects path traversal in custom icon values and falls back to SVG
        const traversalEl = renderItemIconElement(fakeDoc, "../api/secret.png", "iconFile") as unknown as {
            children: Array<{className?: string; attributes?: Record<string, string>}>;
        };
        expect(traversalEl.children[0]?.attributes?.class).toBe("de-item-icon__svg");
    });

    it("resolves fallback SVG symbol IDs when older icon packs miss newer icons", () => {
        const mounted = new Set(["iconFolder", "iconFile", "iconLayout", "iconOpenWindow"]);
        const docWithMaterialPack = {
            getElementById: (id: string) => (mounted.has(id) ? ({id} as unknown as HTMLElement) : null),
        } as unknown as Document;

        expect(resolveAvailableIconId(docWithMaterialPack, "iconFolder")).toBe("iconFolder");
        expect(resolveAvailableIconId(docWithMaterialPack, "iconAddDoc")).toBe("iconFile");
        expect(resolveAvailableIconId(docWithMaterialPack, "iconLayoutGrid")).toBe("iconLayout");
        expect(resolveAvailableIconId(docWithMaterialPack, "iconTabItem")).toBe("iconLayout");

        const docWithoutSprite = {
            getElementById: () => null,
        } as unknown as Document;
        expect(resolveAvailableIconId(docWithoutSprite, "iconAddDoc")).toBe("iconAddDoc");
    });

    it("handles SQL/HTML escaping, byte units, timestamps, emoji codes, and markdown summary truncation", () => {
        expect(stripSyExt("/a/b.SY")).toBe("/a/b");
        expect(normalizeDocPath("")).toBe("/");
        expect(normalizeDocPath("a/b/c.sy/")).toBe("/a/b/c.sy");
        expect(escapeSqlString("a'b\\c")).toBe("a''b\\c");
        expect(escapeHtml(`<a title="x">&'test'`)).toBe("&lt;a title=&quot;x&quot;&gt;&amp;&#39;test&#39;");

        expect(formatBytes(-1)).toBe("0 B");
        expect(formatBytes(0)).toBe("0 B");
        expect(formatBytes(512)).toBe("512 B");
        expect(formatBytes(1536)).toBe("1.5 KB");
        expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
        expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe("3.0 GB");

        expect(parseSiyuanTime("")).toBe(0);
        expect(parseSiyuanTime("not-a-time")).toBe(0);
        const epochMs = Date.UTC(2026, 0, 2, 3, 4, 5);
        expect(formatTimestamp(0)).toBe("");
        expect(formatTimestamp(epochMs)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
        expect(formatTimestamp("20260102030405")).toMatch(/^2026-01-02 03:04$/);

        expect(unicodeHexToEmoji("1f469-200d-1f4bb")).toBe("👩‍💻");
        expect(unicodeHexToEmoji("xyz")).toBe("");
        expect(unicodeHexToEmoji("ffffff")).toBe("");

        expect(formatFullHPath("", "")).toBe("/");
        expect(formatFullHPath("Box", "")).toBe("/Box");
        expect(formatFullHPath("Box/", "/Sub/Doc")).toBe("Box/Sub/Doc");

        expect(extractMarkdownSummary("")).toBe("");
        const longMd = "---\ntitle: X\n---\n# Title\n- item {: id=\"1\"}\n![img](a.png) [link](https://example.com) `code`";
        expect(extractMarkdownSummary(longMd, 200)).toBe("Title\nitem\nlink code");
        expect(extractMarkdownSummary("abcdefghij", 5)).toBe("abcde…");
        // 正文中的两条 --- 分割线不得被误判为 YAML frontmatter 删掉
        const hrMd = "Intro\n---\nKeep middle\n---\nOutro";
        expect(extractMarkdownSummary(hrMd, 200)).toContain("Keep middle");
        // IAL 属性中的 HTML 实体应正确解码
        expect(parseIalAttributes('bookmark="R&amp;D &quot;A&quot;" tags="A&lt;B"')).toEqual({
            bookmark: 'R&D "A"',
            tags: "A<B",
        });
    });
});
