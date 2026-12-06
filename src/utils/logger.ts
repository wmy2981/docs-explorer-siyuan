const LOG_PREFIX = "[docs-explorer-siyuan]";

/** 全局日志封装，默认不输出调试级别细节，仅状态变化与异常输出。 */
class PluginLogger {
    public verbose = false;

    public info(message: string, ...args: unknown[]): void {
        console.info(`${LOG_PREFIX} ${message}`, ...args);
    }

    public warn(message: string, ...args: unknown[]): void {
        console.warn(`${LOG_PREFIX} ${message}`, ...args);
    }

    public error(message: string, ...args: unknown[]): void {
        console.error(`${LOG_PREFIX} ${message}`, ...args);
    }

    public debug(message: string, ...args: unknown[]): void {
        if (!this.verbose) {
            return;
        }
        console.debug(`${LOG_PREFIX} ${message}`, ...args);
    }
}

export const logger = new PluginLogger();
