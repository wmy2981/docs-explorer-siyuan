import path from "node:path";
import {fileURLToPath} from "node:url";
import {defineConfig} from "vitest/config";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    resolve: {
        alias: {
            siyuan: path.join(rootDir, "tests/mocks/siyuan.ts"),
        },
    },
    test: {
        environment: "node",
        include: ["tests/**/*.test.ts"],
        exclude: ["node_modules/**", "dist/**"],
        server: {
            deps: {
                inline: ["@wmy2981/plugin-settings-panel-siyuan"],
            },
        },
    },
});
