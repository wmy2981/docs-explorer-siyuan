import {readdirSync, readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {describe, expect, it} from "vitest";

const loadLocale = (name: string): Record<string, string> =>
    JSON.parse(readFileSync(resolve(`src/i18n/${name}.json`), "utf8")) as Record<string, string>;

const en = loadLocale("en");
const locales: Record<string, Record<string, string>> = {
    "zh-CN": loadLocale("zh-CN"),
    "zh-TW": loadLocale("zh-TW"),
};

function extractPlaceholders(value: string): string[] {
    const matches = value.match(/\$\{([a-zA-Z0-9_]+)\}/g) ?? [];
    return [...new Set(matches)].sort();
}

describe("i18n locale parity", () => {
    it.each(Object.keys(locales))("keeps identical sorted key sets between en.json and %s.json", (name) => {
        const enKeys = Object.keys(en).sort();
        const localeKeys = Object.keys(locales[name]).sort();
        expect(enKeys).toEqual(localeKeys);
        expect(enKeys.length).toBeGreaterThan(200);
    });

    it.each(Object.keys(locales))("ensures every %s translation is non-empty and preserves matching placeholders", (name) => {
        const locale = locales[name];
        for (const [key, enValue] of Object.entries(en)) {
            const localeValue = locale[key];
            expect(typeof enValue).toBe("string");
            expect(typeof localeValue).toBe("string");
            expect(enValue.trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
            expect(localeValue.trim().length, `empty ${name} key: ${key}`).toBeGreaterThan(0);
            expect(
                extractPlaceholders(localeValue),
                `placeholder mismatch on key: ${key}`,
            ).toEqual(extractPlaceholders(enValue));
        }
    });

    it("ensures every literal t(...) key referenced in src/ exists in locale files", () => {
        const collectTsFiles = (dir: string): string[] => {
            const out: string[] = [];
            for (const entry of readdirSync(dir, {withFileTypes: true})) {
                const full = join(dir, entry.name);
                if (entry.isDirectory()) {
                    out.push(...collectTsFiles(full));
                } else if (entry.isFile() && full.endsWith(".ts")) {
                    out.push(full);
                }
            }
            return out;
        };

        const missing: string[] = [];
        const callRe = /\b(?:ctx|this|actions)?\.?t\(\s*["']([a-zA-Z0-9_]+)["']/g;
        for (const file of collectTsFiles(resolve("src"))) {
            const content = readFileSync(file, "utf8");
            for (const match of content.matchAll(callRe)) {
                const key = match[1];
                if (!(key in en)) {
                    missing.push(`${file}: ${key}`);
                }
            }
        }
        expect(missing).toEqual([]);
    });
});
