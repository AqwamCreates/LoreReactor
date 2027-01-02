// Browser globals that the DOM typings do not include.
interface TauriInternals {
    invoke?: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;
}

interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
    __TAURI__?: unknown;
    webkitAudioContext?: typeof AudioContext;
}
