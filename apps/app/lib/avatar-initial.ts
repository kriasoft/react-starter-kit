const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function getAvatarInitial(name: string): string | undefined {
  return graphemes.segment(name.trim()).containing(0)?.segment.toUpperCase();
}
