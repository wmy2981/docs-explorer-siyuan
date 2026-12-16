import {beforeEach, describe, expect, it, vi} from "vitest";
import {fetchSyncPost} from "siyuan";
import * as api from "../src/api/siyuanApi";

const mockFetchSyncPost = vi.mocked(fetchSyncPost);

describe("siyuanApi wrappers", () => {
    beforeEach(() => {
        mockFetchSyncPost.mockReset();
    });

    it("lists notebooks and converts to explorer entries", async () => {
        mockFetchSyncPost.mockResolvedValueOnce({
            code: 0,
            msg: "",
            data: {
                notebooks: [
                    {id: "nb1", name: "Notes", icon: "1f4d6", closed: false, sort: 1, sortMode: 0},
                    null,
                ],
            },
        });

        const list = await api.listNotebooks();
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({id: "nb1", name: "Notes", icon: "1f4d6", closed: false});
        expect(api.notebookToEntry(list[0])).toMatchObject({kind: "notebook", id: "nb1", path: "/"});
    });

    it("normalizes .sy file names and builds readable hPath in listDocsByPath", async () => {
        mockFetchSyncPost
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {
                    files: [
                        {
                            id: "d2",
                            path: "/d1/d2.sy",
                            name: "Child Note.sy",
                            icon: "api/icon/getDynamicIcon?type=8&content=N",
                            subFileCount: 0,
                            size: 2048,
                            mtime: 1_700_000_000,
                            ctime: 1_700_000_000,
                        },
                    ],
                },
            })
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: "/Parent Folder",
            });

        const res = await api.listDocsByPath("nb1", "Notes", "/d1.sy", false);
        expect(res.entries).toHaveLength(1);
        expect(res.entries[0].name).toBe("Child Note");
        expect(res.entries[0].hPath).toBe("/Parent Folder/Child Note");
        expect(res.entries[0].icon).toBe("api/icon/getDynamicIcon?type=8&content=N");
    });

    it("falls back to duplicateDoc when duplicateDocTree fails", async () => {
        mockFetchSyncPost
            .mockRejectedValueOnce(new Error("unsupported"))
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {id: "copy-1", notebook: "nb1", path: "/copy-1.sy", hPath: "/Copy"},
            });

        const res = await api.duplicateDoc("orig-1", true);
        expect(res.id).toBe("copy-1");
        expect(res.childrenSkipped).toBe(true);
    });

    it("reads block attrs and degrades gracefully when getNotebookConf fails", async () => {
        mockFetchSyncPost.mockResolvedValueOnce({
            code: 0,
            msg: "",
            data: {title: "Doc", bookmark: "Fav"},
        });
        const attrs = await api.getBlockAttrs("doc-99");
        expect(attrs).toEqual({title: "Doc", bookmark: "Fav", id: "doc-99"});

        mockFetchSyncPost.mockResolvedValueOnce({
            code: 1,
            msg: "closed notebook",
            data: null,
        });
        const conf = await api.getNotebookConf("nb-closed");
        expect(conf).toBeNull();
    });

    it("throws descriptive error when kernel returns non-zero code", async () => {
        mockFetchSyncPost.mockResolvedValueOnce({
            code: -1,
            msg: "permission denied",
            data: null,
        });
        await expect(api.renameNotebook("nb1", "Renamed")).rejects.toThrow("permission denied");
    });

    it("renames/removes docs by ID and rolls back deleted doc trees parent-first", async () => {
        mockFetchSyncPost
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: null});

        await api.renameDocByID("doc-1", "Restored Name");
        await api.removeDocByID("doc-1");
        expect(mockFetchSyncPost).toHaveBeenNthCalledWith(1, "/api/filetree/renameDocByID", {
            id: "doc-1",
            title: "Restored Name",
        });
        expect(mockFetchSyncPost).toHaveBeenNthCalledWith(2, "/api/filetree/removeDocByID", {
            id: "doc-1",
        });

        mockFetchSyncPost
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {histories: ["1700000100"]},
            })
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {items: [{id: "doc-1", path: "1700000100/nb1/doc-1.sy"}]},
            })
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {
                    items: [
                        {id: "child-1", path: "1700000100/nb1/doc-1/child-1.sy"},
                    ],
                },
            })
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: null});

        const rollbackRes = await api.rollbackDeletedDoc("doc-1", "nb1", "/doc-1.sy", 1_700_000_100_000);
        expect(rollbackRes.restoredCount).toBe(2);
        expect(mockFetchSyncPost).toHaveBeenNthCalledWith(6, "/api/history/rollbackDocHistory", {
            historyPath: "1700000100/nb1/doc-1.sy",
        });
        expect(mockFetchSyncPost).toHaveBeenNthCalledWith(7, "/api/history/rollbackDocHistory", {
            historyPath: "1700000100/nb1/doc-1/child-1.sy",
        });

        mockFetchSyncPost.mockResolvedValueOnce({
            code: 0,
            msg: "",
            data: {histories: []},
        });
        await expect(
            api.rollbackDeletedDoc("missing", "nb1", "/missing.sy", 1_700_000_200_000),
        ).rejects.toThrow("NO_DELETE_HISTORY");
    });

    it("supports notebook config merge, icons, daily notes, removeNotebook, export and template conflicts", async () => {
        mockFetchSyncPost
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {
                    name: "Work",
                    conf: {
                        name: "Work",
                        closed: false,
                        dailyNoteSavePath: "/Daily/{{now}}",
                        sortMode: 0,
                    },
                },
            })
            .mockResolvedValueOnce({code: 0, msg: "", data: null});

        await api.setNotebookConf("nb1", {sortMode: 6});
        expect(mockFetchSyncPost).toHaveBeenNthCalledWith(2, "/api/notebook/setNotebookConf", {
            notebook: "nb1",
            conf: {
                name: "Work",
                closed: false,
                dailyNoteSavePath: "/Daily/{{now}}",
                sortMode: 6,
            },
        });

        mockFetchSyncPost
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: {id: "daily-1"}})
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: {zip: "export/doc.sy.zip"}})
            .mockResolvedValueOnce({code: 0, msg: "", data: {content: "# Hello"}})
            .mockResolvedValueOnce({code: 1, msg: "duplicate", data: null});

        await api.setNotebookIcon("nb1", "1f4d6");
        await api.setBlockIcon("doc-1", "1f4dd");
        const daily = await api.createDailyNote("nb1");
        expect(daily.id).toBe("daily-1");

        await api.removeNotebook("nb1");
        const zipRes = await api.exportDocSY("doc-1");
        expect(zipRes.zip).toBe("export/doc.sy.zip");

        const mdContent = await api.exportDocMdContent("doc-1");
        expect(mdContent).toBe("# Hello");

        const tplRes = await api.docSaveAsTemplate("doc-1", "MyTpl", false);
        expect(tplRes.conflict).toBe(true);
    });

    it("handles rollbackDeletedDoc child discovery, errors, and duplicate/paste fallbacks", async () => {
        mockFetchSyncPost.mockResolvedValueOnce({code: 0, msg: "", data: {histories: []}});
        await expect(api.rollbackDeletedDoc("d1", "nb1", "/d1.sy", 1_700_000_000_000)).rejects.toThrow("NO_DELETE_HISTORY");

        mockFetchSyncPost
            .mockResolvedValueOnce({code: 0, msg: "", data: {histories: ["1699999900", "1700000010"]}})
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {items: [{path: "/nb1/d1.sy"}]},
            })
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {
                    items: [
                        {path: "/nb1/d1/c1.sy"},
                        {path: "/nb1/other.sy"},
                    ],
                },
            })
            .mockResolvedValue({code: 0, msg: "", data: null});

        const rollbackRes = await api.rollbackDeletedDoc("d1", "nb1", "/d1.sy", 1_700_000_000_000);
        expect(rollbackRes.restoredCount).toBe(2);
        const rollbackCalls = mockFetchSyncPost.mock.calls
            .filter(([ep]) => ep === "/api/history/rollbackDocHistory")
            .map((c) => c[1]);
        expect(rollbackCalls).toEqual([
            {historyPath: "/nb1/d1.sy"},
            {historyPath: "/nb1/d1/c1.sy"},
        ]);

        // setNotebookConf 读取现有配置失败时拒绝写回，防止空对象清空原配置
        mockFetchSyncPost.mockResolvedValueOnce({code: 1, msg: "read failed", data: null});
        await expect(api.setNotebookConf("nb1", {sortMode: 2})).rejects.toThrow(/Failed to read existing notebook configuration/);

        // rollbackDeletedDoc 跨分页收集全部子文档历史
        mockFetchSyncPost
            .mockResolvedValueOnce({code: 0, msg: "", data: {histories: ["1700000300"]}})
            .mockResolvedValueOnce({code: 0, msg: "", data: {items: [{path: "1700000300/nb1/p1.sy"}]}})
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {pageCount: 2, items: [{path: "1700000300/nb1/p1/c1.sy"}]},
            })
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {pageCount: 2, items: [{path: "1700000300/nb1/p1/c2.sy"}]},
            })
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: null})
            .mockResolvedValueOnce({code: 0, msg: "", data: null});
        const pagedRollback = await api.rollbackDeletedDoc("p1", "nb1", "/p1.sy", 1_700_000_300_000);
        expect(pagedRollback.restoredCount).toBe(3);

        // createDoc 仅由斜杠组成的标题回退为 Untitled
        mockFetchSyncPost.mockResolvedValueOnce({code: 0, msg: "", data: "new-doc-id"});
        await api.createDoc("nb1", "/", "///");
        expect(mockFetchSyncPost).toHaveBeenLastCalledWith("/api/filetree/createDocWithMd", {
            notebook: "nb1",
            path: "/Untitled",
            markdown: "",
        });

        // mapSqlDocRow 空字符串 row.tag 正确回退到 ial.tags
        mockFetchSyncPost.mockResolvedValueOnce({
            code: 0,
            msg: "",
            data: [{
                id: "d-tag",
                box: "nb1",
                path: "/d-tag.sy",
                hpath: "/TagDoc",
                content: "TagDoc",
                created: "20260101100000",
                updated: "20260101120000",
                ial: 'tags="Alpha,Beta"',
                tag: "",
            }],
        });
        const [tagRow] = await api.getRecentDocs(5, new Map([["nb1", "NB"]]));
        expect(tagRow.tags).toEqual(["Alpha", "Beta"]);

        // duplicateDoc falls back when duplicateDocTree & snapshot fail, and pasteCopiedDocs moves only when parent differs
        mockFetchSyncPost
            .mockResolvedValueOnce({code: 0, msg: "", data: {files: [{id: "existing", name: "D1.sy"}]}})
            .mockResolvedValueOnce({code: 500, msg: "unsupported", data: null})
            .mockRejectedValueOnce(new Error("list failed"))
            .mockResolvedValueOnce({code: 0, msg: "", data: {id: "copy-1", notebook: "nb1", path: "/copy-1.sy", hPath: "/D1 (Duplicated)"}})
            .mockResolvedValueOnce({code: 0, msg: "", data: null});

        const pasted = await api.pasteCopiedDocs(
            [
                {
                    id: "nb1",
                    kind: "notebook",
                    notebookId: "nb1",
                    notebookName: "NB",
                    name: "NB",
                    path: "/",
                    hPath: "/",
                    icon: "",
                    subFileCount: 0,
                    size: 0,
                    hSize: "",
                    mtime: 0,
                    ctime: 0,
                    hMtime: "",
                    hCtime: "",
                    sort: 0,
                    alias: "",
                    memo: "",
                    bookmark: "",
                    tags: [],
                },
                {
                    id: "d1",
                    kind: "doc",
                    notebookId: "nb1",
                    notebookName: "NB",
                    name: "D1",
                    path: "/d1.sy",
                    hPath: "/D1",
                    icon: "",
                    subFileCount: 2,
                    size: 0,
                    hSize: "",
                    mtime: 0,
                    ctime: 0,
                    hMtime: "",
                    hCtime: "",
                    sort: 0,
                    alias: "",
                    memo: "",
                    bookmark: "",
                    tags: [],
                },
            ],
            "nb2",
            "/",
        );
        expect(pasted).toEqual({createdIds: ["copy-1"], childrenSkipped: true});
        expect(mockFetchSyncPost).toHaveBeenLastCalledWith("/api/filetree/moveDocsByID", {
            fromIDs: ["copy-1"],
            toID: "nb2",
        });
    });

    it("reads document icons for the given ids in one batched query", async () => {
        mockFetchSyncPost.mockResolvedValueOnce({
            code: 0,
            msg: "",
            data: [
                {id: "d1", ial: 'icon="1f4d6"'},
                {id: "d2", ial: ""},
            ],
        });

        const icons = await api.getDocIcons(["d1", "d2", "d1"]);
        expect(icons.get("d1")).toBe("1f4d6");
        expect(icons.has("d2")).toBe(false);

        const [endpoint, payload] = mockFetchSyncPost.mock.calls[0];
        expect(endpoint).toBe("/api/query/sql");
        expect(String((payload as {stmt: string}).stmt)).toContain("id IN ('d1','d2')");

        expect(await api.getDocIcons([])).toEqual(new Map());
        expect(mockFetchSyncPost).toHaveBeenCalledTimes(1);
    });

    it("keeps a single tag containing spaces intact in rows and details", async () => {
        mockFetchSyncPost
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: [
                    {
                        id: "d1",
                        box: "nb1",
                        path: "/d1.sy",
                        hpath: "/Doc",
                        content: "Doc",
                        created: "20260101100000",
                        updated: "20260101120000",
                        ial: 'tags="Claude Code Automation,Code"',
                        tag: "Claude Code Automation,Code",
                    },
                ],
            })
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {
                    name: "Doc",
                    ial: {tags: "Claude Code Automation,Code"},
                },
            })
            .mockResolvedValueOnce({code: 0, msg: "", data: {content: "", hPath: "/Doc"}});

        const [entry] = await api.getRecentDocs(10, new Map([["nb1", "Notes"]]));
        expect(entry.tags).toEqual(["Claude Code Automation", "Code"]);

        const detail = await api.getDocDetail("d1", entry);
        expect(detail.tags).toEqual(["Claude Code Automation", "Code"]);
    });

    it("enriches bookmark docs, builds partial doc details, and handles zip import fetch responses", async () => {
        const nbMap = new Map([["nb1", "Work"]]);
        mockFetchSyncPost.mockResolvedValueOnce({code: 0, msg: "", data: []});
        expect(await api.getBookmarkDocs(nbMap)).toEqual([]);

        mockFetchSyncPost
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: [
                    {
                        name: "Star",
                        blocks: [
                            {
                                id: "b1",
                                rootID: "d1",
                                box: "nb1",
                                path: "/d1.sy",
                                hPath: "/Folder/DocOne",
                                content: "DocOne",
                                updated: "20260101120000",
                                created: "20260101100000",
                            },
                        ],
                    },
                ],
            })
            .mockResolvedValueOnce({code: 500, msg: "sql down", data: null});
        const fallbackBookmarks = await api.getBookmarkDocs(nbMap);
        expect(fallbackBookmarks).toHaveLength(1);
        expect(fallbackBookmarks[0]).toMatchObject({
            id: "d1",
            notebookName: "Work",
            name: "DocOne",
            bookmark: "Star",
        });

        mockFetchSyncPost
            .mockResolvedValueOnce({
                code: 0,
                msg: "",
                data: {
                    name: "Doc.sy",
                    icon: "1f4dd",
                    subFileCount: 3,
                    refCount: 5,
                    ial: {tags: "#a#, #b#", alias: "A1", "title-img": "banner.png"},
                },
            })
            .mockResolvedValueOnce({code: 500, msg: "md fail", data: null});

        const detail = await api.getDocDetail("d1", fallbackBookmarks[0]);
        expect(detail).toMatchObject({
            id: "d1",
            title: "Doc",
            tags: ["a", "b"],
            alias: "A1",
            titleImg: "banner.png",
            refCount: 5,
            subFileCount: 3,
            previewText: "",
        });

        const originalFetch = globalThis.fetch;
        try {
            globalThis.fetch = vi.fn(async () => ({
                ok: true,
                status: 200,
                json: async () => ({code: 0, msg: "", data: null}),
            }) as unknown as Response);
            await api.importSYZip(new File(["zip"], "pack.sy.zip"), "nb1", "/");
            expect(globalThis.fetch).toHaveBeenCalledWith(
                "/api/import/importSY",
                expect.objectContaining({method: "POST", credentials: "same-origin"}),
            );

            globalThis.fetch = vi.fn(async () => ({
                ok: false,
                status: 413,
                json: async () => ({}),
            }) as unknown as Response);
            await expect(api.importMarkdownZip(new File(["md"], "md.zip"), "nb1", "/")).rejects.toThrow("HTTP 413");
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it("粘贴无重名文档时恢复原始名，且 duplicateDocTree 不可用时递归复制完整子文档层级", async () => {
        const makeEntry = (id: string, name: string, path: string, subFileCount = 0) => ({
            id,
            kind: "doc" as const,
            notebookId: "nb1",
            notebookName: "NB1",
            name,
            path,
            hPath: `/${name}`,
            icon: "",
            subFileCount,
            size: 0,
            hSize: "",
            mtime: 0,
            ctime: 0,
            hMtime: "",
            hCtime: "",
            sort: 0,
            alias: "",
            memo: "",
            bookmark: "",
            tags: [],
        });

        const calls: Array<{endpoint: string; payload: Record<string, unknown>}> = [];
        let seq = 0;
        mockFetchSyncPost.mockImplementation(async (endpoint: string, payload: Record<string, unknown> = {}) => {
            calls.push({endpoint, payload});
            if (endpoint === "/api/filetree/listDocsByPath") {
                if (payload.notebook === "nb2" && payload.path === "/") {
                    return {code: 0, msg: "", data: {files: [{id: "other", name: "Other.sy"}]}};
                }
                if (payload.notebook === "nb1" && payload.path === "/p1.sy") {
                    return {
                        code: 0,
                        msg: "",
                        data: {files: [{id: "c1", name: "Child.sy", path: "/p1/c1.sy", subFileCount: 1}]},
                    };
                }
                if (payload.notebook === "nb1" && payload.path === "/p1/c1.sy") {
                    return {
                        code: 0,
                        msg: "",
                        data: {files: [{id: "g1", name: "GrandChild.sy", path: "/p1/c1/g1.sy", subFileCount: 0}]},
                    };
                }
                return {code: 0, msg: "", data: {files: []}};
            }
            if (endpoint === "/api/filetree/duplicateDocTree") {
                return {code: 500, msg: "unsupported", data: null};
            }
            if (endpoint === "/api/filetree/duplicateDoc") {
                seq += 1;
                const newId = `dup-${seq}`;
                return {
                    code: 0,
                    msg: "",
                    data: {id: newId, notebook: "nb1", path: `/${newId}.sy`, hPath: `/Copy ${seq}`},
                };
            }
            return {code: 0, msg: "", data: null};
        });

        // 同时传入父文档 p1 和其子文档 c1，应自动裁剪冗余子文档 c1，只复制一次整棵子树
        const res = await api.pasteCopiedDocs(
            [
                makeEntry("p1", "Parent", "/p1.sy", 1),
                makeEntry("c1", "Child", "/p1/c1.sy", 1),
            ],
            "nb2",
            "/",
        );

        expect(res).toEqual({createdIds: ["dup-1"], childrenSkipped: false});
        const moves = calls.filter((c) => c.endpoint === "/api/filetree/moveDocsByID").map((c) => c.payload);
        expect(moves).toEqual([
            {fromIDs: ["dup-2"], toID: "dup-1"},
            {fromIDs: ["dup-3"], toID: "dup-2"},
            {fromIDs: ["dup-1"], toID: "nb2"},
        ]);
        const renames = calls.filter((c) => c.endpoint === "/api/filetree/renameDocByID").map((c) => c.payload);
        expect(renames).toEqual([
            {id: "dup-2", title: "Child"},
            {id: "dup-3", title: "GrandChild"},
            {id: "dup-1", title: "Parent"},
        ]);

        // duplicateDocTree 必须以 process=false 静默调用，防止内核报 invalid or duplicate source block ID 时弹宿主全局错误提示
        const dupTreeCall = mockFetchSyncPost.mock.calls.find(([ep]) => ep === "/api/filetree/duplicateDocTree");
        expect(dupTreeCall).toEqual(["/api/filetree/duplicateDocTree", {id: "p1"}, undefined, false]);
    });
});
