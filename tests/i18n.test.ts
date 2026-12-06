import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {describe, expect, it} from "vitest";

const en = JSON.parse(readFileSync(resolve("src/i18n/en.json"), "utf8")) as Record<string, string>;
const zhCN = JSON.parse(readFileSync(resolve("src/i18n/zh-CN.json"), "utf8")) as Record<string, string>;

function extractPlaceholders(value: string): string[] {
    const matches = value.match(/\$\{([a-zA-Z0-9_]+)\}/g) ?? [];
    return [...new Set(matches)].sort();
}

describe("i18n locale parity", () => {
    it("keeps identical sorted key sets between en.json and zh-CN.json", () => {
        const enKeys = Object.keys(en).sort();
        const zhKeys = Object.keys(zhCN).sort();
        expect(enKeys).toEqual(zhKeys);
        expect(enKeys.length).toBeGreaterThan(200);
    });

    it("ensures every translation entry is non-empty and preserves matching placeholders", () => {
        for (const [key, enValue] of Object.entries(en)) {
            const zhValue = zhCN[key];
            expect(typeof enValue).toBe("string");
            expect(typeof zhValue).toBe("string");
            expect(enValue.trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
            expect(zhValue.trim().length, `empty zh-CN key: ${key}`).toBeGreaterThan(0);
            expect(
                extractPlaceholders(zhValue),
                `placeholder mismatch on key: ${key}`,
            ).toEqual(extractPlaceholders(enValue));
        }
    });
});
