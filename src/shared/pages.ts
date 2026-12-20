// The shop's full-screen pages beside the tickets, in the order the nav shows them: the engine serves each at
// `/<token>/<page>` and Open full screen can open any of them.
export const SCREENS = ["counter", "floor", "dock", "ledger", "start", "presets"] as const;
export type Screen = (typeof SCREENS)[number];

/** The page a caller named, when it names one of the shop's. */
export const screenOf = (value: unknown): Screen | null => SCREENS.find((screen) => screen === value) ?? null;
