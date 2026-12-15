export {
    BRIDGE_CHANNEL_NAME,
    NATIVE_TABBAR_HEIGHT,
    NATIVE_WINDOW_MIN_HEIGHT,
    NATIVE_WINDOW_MIN_WIDTH,
    STANDALONE_HOST_QUERY_KEY,
    STANDALONE_LOC_QUERY_KEY,
    STANDALONE_QUERY_KEY,
    type DisplayWorkArea,
    type ElectronRemoteLike,
    type ExplorerBridgeMessage,
    type NativeTitleBarMode,
    type NativeWindowOpenOptions,
    type RemoteBrowserWindowLike,
    type RemoteWebContentsLike,
    type StandaloneWindowController,
} from "../window/types";
export {
    buildStandaloneWindowUrl,
    computeNativeWindowBounds,
    detectDesktopPlatform,
    getElectronRemote,
    isNativeElectronWindowSupported,
    normalizeHexColor,
    normalizeOverlaySymbolColor,
    parseStandaloneWindowParams,
    resolveThemeAppearance,
} from "../window/platform";
export {ExplorerWindowBridge} from "../window/bridge";
export {NativeWindowManager} from "../window/manager";
export {createStandaloneWindowController} from "../window/controller";
