import React from "react";
import Svg, { Path } from "react-native-svg";

import { COLORS } from "../styles";

/** Outline icons on a 24 px grid. Drawn here: emoji change shape and colour from one phone to another. */
const PATHS = {
  home: "M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5.5h4V20",
  temperature: "M14 14.2V5.5a2.5 2.5 0 0 0-5 0v8.7a4.5 4.5 0 1 0 5 0ZM11.5 9v8.5M17.5 6h3M17.5 10h3",
  cleaning: "M9 9.5h6l2 3V20H7v-7.5l2-3ZM10 9.5V6h6M10 6V4h5.5L17 7M7 15h10M20 4v.01M20 8v.01M21.5 6v.01",
  label: "M4 4.5h7.5l8.5 8.5-7 7L4.5 11.5 4 4.5ZM8.2 8.5v.01",
  inventory: "M4 8l8-4 8 4v8.5l-8 4-8-4V8ZM4 8l8 4 8-4M12 12v8.5",
  delivery: "M2.5 6h11v10.5h-11V6ZM13.5 9.5h4l4 4v3h-8M6.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM9 19.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z",
  person: "M12 11.5a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4ZM4.5 20c.8-3.6 3.7-5.5 7.5-5.5s6.7 1.9 7.5 5.5",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 3.5v4h-4",
  check: "M5 12.5l4.7 4.7L19.5 7.5",
  chevron: "M9 5l7 7-7 7",
  down: "M5 9l7 7 7-7",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  alert: "M12 3.8 21.5 20h-19L12 3.8ZM12 10v4.5M12 17.2v.01",
  file: "M6 3.5h8l4.5 4.5v12.5H6v-17ZM14 3.5V8h4.5M9 12.5h6M9 16h6",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24, color = COLORS.text, weight = 2 }: { name: IconName; size?: number; color?: string; weight?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={PATHS[name]} stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
