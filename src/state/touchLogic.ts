export type DialogResizeDirection =
    | "move"
    | "l"
    | "r"
    | "t"
    | "d"
    | "lt"
    | "rt"
    | "ld"
    | "rd";

export interface RectBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface Point2D {
    x: number;
    y: number;
}

export interface DialogViewportBounds {
    width: number;
    height: number;
    topOffset: number;
    minWidth?: number;
    minHeight?: number;
}

export interface TapRecord {
    id: string;
    time: number;
    x: number;
    y: number;
}

/**
 * 动态约束左/右窗格宽度，在常规范围（左 160–480 / 右 220–560）基础上
 * 保证中间主内容区在平板或窄屏窗口下至少保留 200px 宽度。
 */
export function clampPaneWidth(
    side: "left" | "right",
    desiredWidth: number,
    bodyWidth: number,
    otherPaneVisible: boolean,
    otherPaneWidth: number,
): number {
    const minWidth = side === "left" ? 160 : 220;
    const baseMax = side === "left" ? 480 : 560;
    const safeDesired = Number.isFinite(desiredWidth) ? desiredWidth : minWidth;
    const safeBodyWidth = Number.isFinite(bodyWidth) ? bodyWidth : 0;
    const safeOtherWidth = Number.isFinite(otherPaneWidth) ? otherPaneWidth : 0;
    if (safeBodyWidth <= 0) {
        return Math.round(Math.min(baseMax, Math.max(minWidth, safeDesired)));
    }
    const minMainWidth = 200;
    const splitterReserve = otherPaneVisible ? 12 : 6;
    const availableMax = safeBodyWidth - minMainWidth - splitterReserve - (otherPaneVisible ? safeOtherWidth : 0);
    const effectiveMax = Math.max(minWidth, Math.min(baseMax, availableMax));
    return Math.round(Math.min(effectiveMax, Math.max(minWidth, safeDesired)));
}

/**
 * 计算浮窗在触摸拖动或 8 方向缩放后的位置与尺寸，严格约束在可视区域与顶栏下方。
 */
export function computeDialogMoveResizeRect(
    dir: DialogResizeDirection,
    startRect: RectBox,
    startPoint: Point2D,
    currentPoint: Point2D,
    viewport: DialogViewportBounds,
): RectBox {
    const minWidth = Math.min(viewport.width, viewport.minWidth ?? 320);
    const minTop = Math.max(0, viewport.topOffset);
    const maxAvailHeight = Math.max(120, viewport.height - minTop);
    const minHeight = Math.min(maxAvailHeight, viewport.minHeight ?? 240);

    const dx = currentPoint.x - startPoint.x;
    const dy = currentPoint.y - startPoint.y;

    if (dir === "move") {
        const maxLeft = Math.max(0, viewport.width - startRect.width);
        const maxTop = Math.max(minTop, viewport.height - startRect.height);
        return {
            left: Math.round(Math.min(maxLeft, Math.max(0, startRect.left + dx))),
            top: Math.round(Math.min(maxTop, Math.max(minTop, startRect.top + dy))),
            width: Math.round(startRect.width),
            height: Math.round(startRect.height),
        };
    }

    let left = startRect.left;
    let top = startRect.top;
    let width = startRect.width;
    let height = startRect.height;

    const rightEdge = startRect.left + startRect.width;
    const bottomEdge = startRect.top + startRect.height;

    if (dir.includes("r")) {
        const maxW = Math.max(minWidth, viewport.width - startRect.left);
        width = Math.min(maxW, Math.max(minWidth, startRect.width + dx));
    }
    if (dir.includes("l")) {
        const minL = 0;
        const maxL = Math.max(minL, rightEdge - minWidth);
        const clampedLeft = Math.min(maxL, Math.max(minL, startRect.left + dx));
        left = clampedLeft;
        width = Math.max(minWidth, rightEdge - clampedLeft);
    }
    if (dir.includes("d")) {
        const maxH = Math.max(minHeight, viewport.height - startRect.top);
        height = Math.min(maxH, Math.max(minHeight, startRect.height + dy));
    }
    if (dir.includes("t")) {
        const maxT = Math.max(minTop, bottomEdge - minHeight);
        const clampedTop = Math.min(maxT, Math.max(minTop, startRect.top + dy));
        top = clampedTop;
        height = Math.max(minHeight, bottomEdge - clampedTop);
    }

    return {
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
    };
}

/** 判定指针位移是否超过阈值。 */
export function isMoveBeyondThreshold(
    startX: number,
    startY: number,
    currentX: number,
    currentY: number,
    thresholdPx: number,
): boolean {
    return Math.hypot(currentX - startX, currentY - startY) >= thresholdPx;
}

/** 判定两次触摸轻点是否构成同一条目的双击手势。 */
export function isDoubleTapMatch(
    prev: TapRecord | null,
    next: TapRecord,
    maxDelayMs = 350,
    maxDistancePx = 24,
): boolean {
    if (!prev || prev.id !== next.id) {
        return false;
    }
    const dt = next.time - prev.time;
    if (dt < 0 || dt > maxDelayMs) {
        return false;
    }
    return Math.hypot(next.x - prev.x, next.y - prev.y) <= maxDistancePx;
}

/** 拖拽接近可滚动容器上下边缘时计算自动滚动步长（px/帧）。 */
export function computeAutoScrollDelta(
    clientY: number,
    rect: {top: number; bottom: number},
    edgeZonePx = 44,
    maxStepPx = 14,
): number {
    if (edgeZonePx <= 0 || maxStepPx <= 0 || rect.bottom <= rect.top) {
        return 0;
    }
    const topDist = clientY - rect.top;
    if (topDist >= 0 && topDist < edgeZonePx) {
        const ratio = (edgeZonePx - topDist) / edgeZonePx;
        return -Math.max(1, Math.round(ratio * maxStepPx));
    }
    const bottomDist = rect.bottom - clientY;
    if (bottomDist >= 0 && bottomDist < edgeZonePx) {
        const ratio = (edgeZonePx - bottomDist) / edgeZonePx;
        return Math.max(1, Math.round(ratio * maxStepPx));
    }
    return 0;
}
