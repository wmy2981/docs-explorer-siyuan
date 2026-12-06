import {describe, expect, it} from "vitest";
import {
    classifyIconValue,
    extractMarkdownSummary,
    formatBytes,
    formatFullHPath,
    formatTimestamp,
    normalizeDocPath,
    normalizeDynamicIconSrc,
    parseIalAttributes,
    parseSiyuanTime,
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
        expect(normalizeDocPath("a/b/c/")).toBe("/a/b/c");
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

    it("extracts readable markdown summary", () => {
        const md = "---\ntitle: Test\n---\n# Heading\n- **Bold** item [link](https://example.com){: id=\"1\"}";
        const summary = extractMarkdownSummary(md, 100);
        expect(summary).toBe("Heading\n**Bold** item link");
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
});
