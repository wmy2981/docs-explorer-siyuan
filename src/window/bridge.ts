import {logger} from "../utils/logger";
import {BRIDGE_CHANNEL_NAME, type ExplorerBridgeMessage} from "./types";

/** 基于同源 BroadcastChannel 的主窗口与独立原生窗口双向通信桥。 */
export class ExplorerWindowBridge {
    private channel: BroadcastChannel | null = null;
    private readonly listeners = new Set<(message: ExplorerBridgeMessage) => void>();

    public constructor(channelName = BRIDGE_CHANNEL_NAME) {
        if (typeof BroadcastChannel === "undefined") {
            return;
        }
        try {
            this.channel = new BroadcastChannel(channelName);
            this.channel.onmessage = (event: MessageEvent<unknown>) => {
                const payload = event.data;
                if (!payload || typeof payload !== "object" || typeof (payload as {type?: unknown}).type !== "string") {
                    return;
                }
                for (const listener of [...this.listeners]) {
                    try {
                        listener(payload as ExplorerBridgeMessage);
                    } catch (error) {
                        logger.warn("ExplorerWindowBridge listener error:", error);
                    }
                }
            };
        } catch (error) {
            logger.warn("Failed to create BroadcastChannel for explorer window bridge:", error);
            this.channel = null;
        }
    }

    public post(message: ExplorerBridgeMessage): boolean {
        if (!this.channel) {
            return false;
        }
        try {
            this.channel.postMessage(message);
            return true;
        } catch (error) {
            logger.warn("Failed to post bridge message:", error);
            return false;
        }
    }

    public subscribe(listener: (message: ExplorerBridgeMessage) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    public close(): void {
        this.listeners.clear();
        if (this.channel) {
            try {
                this.channel.close();
            } catch {
                // 忽略重复关闭
            }
            this.channel = null;
        }
    }
}
