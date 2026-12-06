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
});
