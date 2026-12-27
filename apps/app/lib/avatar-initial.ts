const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** By grapheme, because an emoji such as 👩‍🚀 or 🇫🇷 is several code points. */
export function getAvatarInitial(name: string): string | undefined {
  return segmenter.segment(name.trim()).containing(0)?.segment.toUpperCase();
}
