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
});
