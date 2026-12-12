/** The built-in tools (core/packManifest TOOLS) in plain words, for the admin's pages. Pure. */
export const BUILT_IN: Record<string, string> = {
  guide: "Routes, fares and places to visit",
  nearest: "The nearest station to a place",
  screen: "Shows choices and takes the order",
  advise: "Recommends and compares the shop's products",
  explain: "Looks a term up on trusted websites",
};
export const builtInWords = (tools: string[]): string => tools.map((t) => BUILT_IN[t] ?? t).join(" · ");
