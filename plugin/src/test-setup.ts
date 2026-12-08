// Plugin code calls window.setTimeout and friends (popout windows); under Node, window is the global.
(globalThis as { window?: unknown }).window ??= globalThis;
