/** OnFlow V1. Keep existing semantic aliases for shared controls. */
export const color = {
  bg: "#0B0C0E",
  /** One step off the background. Used for wells and inputs, not for cards. */
  surface: "#15171B",
  /** Pressed / selected fill. */
  surfaceAlt: "#1C1C1C",

  hairline: "#242424",
  hairlineHi: "#3A3A3A",

  textPrimary: "#F4F5F7",
  textSecondary: "#9A9A9A",
  textTertiary: "#898D96",

  /**
   * Primary action, positive state, landed. Carries hierarchy or state —
   * never decoration, never a background wash.
   */
  neon: "#F5A623",
  /** Warning / uncertain. Closed by DOC-001; carries `limited` readiness. */
  amber: "#F5A623",
  /** Errors and destructive actions only. Never decorative. */
  red: "#FF3B30",
  /** Outlines, technical labels, missed outcome. */
  alum: "#9EA1A6",
} as const;

/** Camera convention. Not an error. Kept out of the semantic namespace. */
export const media = {
  recording: "#FF3B30",
} as const;

export const scrim = {
  top: "rgba(8,8,8,0.72)",
  bottom: "rgba(8,8,8,0.88)",
} as const;

export type ColorToken = keyof typeof color;
