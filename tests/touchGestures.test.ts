// @vitest-environment node
import {describe, expect, it} from "vitest";
import {
    clampPaneWidth,
    computeAutoScrollDelta,
    computeDialogMoveResizeRect,
    isDoubleTapMatch,
    isMoveBeyondThreshold,
} from "../src/state/touchLogic";

describe("touchLogic", () => {
    it("clamps pane widths within defaults and protects main content width on tablets", () => {
        expect(clampPaneWidth("left", 100, 1280, true, 280)).toBe(160);
        expect(clampPaneWidth("left", 520, 1280, true, 280)).toBe(480);
        // body=760, right=280, main>=200, reserve=12 => left max is 760 - 200 - 12 - 280 = 268
        expect(clampPaneWidth("left", 420, 760, true, 280)).toBe(268);
        expect(clampPaneWidth("right", 500, 760, true, 240)).toBe(308);
    });

    it("moves and resizes dialog within viewport and topbar bounds", () => {
        const startRect = {left: 100, top: 80, width: 600, height: 420};
        const viewport = {width: 1024, height: 768, topOffset: 40, minWidth: 320, minHeight: 240};

        expect(
            computeDialogMoveResizeRect("move", startRect, {x: 200, y: 100}, {x: 50, y: 20}, viewport),
        ).toEqual({left: 0, top: 40, width: 600, height: 420});

        expect(
            computeDialogMoveResizeRect("rd", startRect, {x: 700, y: 500}, {x: 1200, y: 900}, viewport),
        ).toEqual({left: 100, top: 80, width: 924, height: 688});

        expect(
            computeDialogMoveResizeRect("lt", startRect, {x: 100, y: 80}, {x: 500, y: 400}, viewport),
        ).toEqual({left: 380, top: 260, width: 320, height: 240});

        expect(
            computeDialogMoveResizeRect("t", startRect, {x: 300, y: 80}, {x: 300, y: 5}, viewport),
        ).toEqual({left: 100, top: 40, width: 600, height: 460});
    });

    it("detects movement threshold, double-tap, and drag auto-scroll deltas", () => {
        expect(isMoveBeyondThreshold(100, 100, 106, 107, 10)).toBe(false);
        expect(isMoveBeyondThreshold(100, 100, 108, 107, 10)).toBe(true);

        const first = {id: "doc-1", time: 1000, x: 120, y: 200};
        expect(isDoubleTapMatch(first, {id: "doc-1", time: 1250, x: 130, y: 210})).toBe(true);
        expect(isDoubleTapMatch(first, {id: "doc-2", time: 1200, x: 120, y: 200})).toBe(false);
        expect(isDoubleTapMatch(first, {id: "doc-1", time: 1400, x: 120, y: 200})).toBe(false);
        expect(isDoubleTapMatch(first, {id: "doc-1", time: 1150, x: 180, y: 200})).toBe(false);

        expect(computeAutoScrollDelta(104, {top: 100, bottom: 500})).toBeLessThan(0);
        expect(computeAutoScrollDelta(300, {top: 100, bottom: 500})).toBe(0);
        expect(computeAutoScrollDelta(496, {top: 100, bottom: 500})).toBeGreaterThan(0);
    });

    it("handles desktop pane limits, all resize edges, double-tap boundaries, and degenerate scroll rects", () => {
        // Even with otherPaneVisible=false, clampPaneWidth protects >=200px main area on narrow containers
        expect(clampPaneWidth("left", 100, 600, false, 280)).toBe(160);
        expect(clampPaneWidth("left", 470, 600, false, 280)).toBe(394);
        expect(clampPaneWidth("left", 470, 1200, false, 280)).toBe(470);
        expect(clampPaneWidth("right", 200, 600, false, 240)).toBe(220);

        // Tablet left+right tiny viewport falls back to minimum pane floor safely
        expect(clampPaneWidth("left", 300, 400, true, 280)).toBe(160);

        const rect = {left: 150, top: 100, width: 600, height: 420};
        const viewport = {width: 1280, height: 800, topOffset: 40, minWidth: 500, minHeight: 360};
        const startPt = {x: 150, y: 100};
        // Drag top-left outward past topOffset/0 and bottom-right inward past min size
        expect(computeDialogMoveResizeRect("lt", rect, startPt, {x: startPt.x - 300, y: startPt.y - 200}, viewport)).toEqual({
            left: 0,
            top: 40,
            width: 750,
            height: 480,
        });
        expect(computeDialogMoveResizeRect("rd", rect, startPt, {x: startPt.x - 400, y: startPt.y - 400}, viewport)).toEqual({
            left: 150,
            top: 100,
            width: 500,
            height: 360,
        });

        // Double-tap exact thresholds and negative clock skew
        const prev = {id: "d1", time: 1000, x: 100, y: 100};
        expect(isDoubleTapMatch(null, prev)).toBe(false);
        expect(isDoubleTapMatch(prev, {id: "d1", time: 999, x: 100, y: 100})).toBe(false);
        expect(isDoubleTapMatch(prev, {id: "d1", time: 1350, x: 124, y: 100})).toBe(true);
        expect(isDoubleTapMatch(prev, {id: "d1", time: 1351, x: 100, y: 100})).toBe(false);

        // Degenerate auto-scroll zones
        expect(computeAutoScrollDelta(100, {top: 100, bottom: 100})).toBe(0);
        expect(computeAutoScrollDelta(110, {top: 100, bottom: 500}, 0, 14)).toBe(0);
        expect(computeAutoScrollDelta(50, {top: 100, bottom: 500})).toBe(0);
        expect(computeAutoScrollDelta(550, {top: 100, bottom: 500})).toBe(0);
    });
});
