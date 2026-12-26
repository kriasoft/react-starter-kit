/** A count with its noun, as in "1 member" and "3 members". */
export const formatCount = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;
