// 核对 package.zip 的内容：按 plugin.json 动态检查必需文件、扁平布局与图片体积上限。
// 本地交付、CI 与 CD 共用同一份校验；内置 zip 中央目录解析，零外部依赖。
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ZIP = path.join(ROOT, "package.zip");
const MANIFEST_PATH = path.join(ROOT, "plugin.json");

const ICON_MAX_BYTES = 64 * 1024;
const PREVIEW_MAX_BYTES = 512 * 1024;

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

const readEntries = (buffer) => {
    let eocd = -1;
    const minOffset = Math.max(0, buffer.length - 22 - 65535);
    for (let offset = buffer.length - 22; offset >= minOffset; offset--) {
        if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
            const commentLen = buffer.readUInt16LE(offset + 20);
            if (offset + 22 + commentLen === buffer.length) {
                eocd = offset;
                break;
            }
        }
    }
    if (eocd < 0) {
        throw new Error("package.zip has no end of central directory record");
    }
    const entries = [];
    let offset = buffer.readUInt32LE(eocd + 16);
    const cdSize = buffer.readUInt32LE(eocd + 12);
    const cdEnd = offset + cdSize;
    if (cdEnd > eocd) {
        throw new Error("package.zip central directory exceeds file bounds");
    }
    const total = buffer.readUInt16LE(eocd + 10);
    for (let index = 0; index < total; index++) {
        if (offset + 46 > cdEnd || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
            throw new Error("package.zip central directory is corrupt");
        }
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const nextOffset = offset + 46 + nameLength + extraLength + commentLength;
        if (nextOffset > cdEnd) {
            throw new Error("package.zip central directory entry exceeds bounds");
        }
        entries.push({
            name: buffer.toString("utf8", offset + 46, offset + 46 + nameLength),
            size: buffer.readUInt32LE(offset + 24),
        });
        offset = nextOffset;
    }
    return entries;
};

if (!fs.existsSync(ZIP)) {
    console.error("package.zip is missing, run `pnpm run build` first");
    process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
const iconName = manifest.icon || "icon.png";
const previewName = manifest.preview
    || (fs.existsSync(path.join(ROOT, "assets", "preview.png")) ? "preview.png" : "");

const readmes = [...new Set(Object.values(manifest.readme ?? {}))];
if (readmes.length === 0) {
    readmes.push("README.md", "README.zh-CN.md");
}

const i18nDir = path.join(ROOT, "src", "i18n");
const i18nFiles = fs.existsSync(i18nDir)
    ? fs.readdirSync(i18nDir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => `i18n/${name}`)
    : [];
for (const mandatory of ["i18n/en.json", "i18n/zh-CN.json"]) {
    if (!i18nFiles.includes(mandatory)) {
        i18nFiles.push(mandatory);
    }
}

const required = [
    "plugin.json",
    "index.js",
    "index.css",
    "LICENSE",
    iconName,
    ...(previewName ? [previewName] : []),
    ...(Array.isArray(manifest.kernels) && manifest.kernels.length > 0 ? ["kernel.js"] : []),
    ...readmes,
    ...i18nFiles,
];
const requiredSet = new Set(required);

// 集市限制：icon <= 64 KiB，preview <= 512 KiB
const imageLimits = new Map([
    [iconName, ICON_MAX_BYTES],
    ...(previewName ? [[previewName, PREVIEW_MAX_BYTES]] : []),
]);

const entries = readEntries(fs.readFileSync(ZIP));
const names = entries.map((entry) => entry.name);
const problems = [];

const seenNames = new Set();
for (const name of names) {
    if (seenNames.has(name)) {
        problems.push(`duplicate entry ${name}`);
    }
    seenNames.add(name);
}

required
    .filter((file) => !names.includes(file))
    .forEach((file) => problems.push(`missing ${file}`));

names
    .filter((name) => name.endsWith("/") && name !== "i18n/")
    .forEach((name) => problems.push(`unexpected directory entry ${name}`));

names
    .filter((name) => !requiredSet.has(name) && !name.endsWith("/"))
    .forEach((name) => problems.push(`unexpected file ${name}`));

for (const [name, limit] of imageLimits) {
    const entry = entries.find((item) => item.name === name);
    if (entry && entry.size > limit) {
        problems.push(`${name} is ${entry.size} bytes, over the ${limit} byte limit`);
    }
}

if (problems.length > 0) {
    problems.forEach((problem) => console.error(`::error::${problem}`));
    process.exit(1);
}

const total = entries.reduce((sum, entry) => sum + entry.size, 0);
console.log(`package.zip ok: ${names.length} files, ${total} bytes uncompressed`);
