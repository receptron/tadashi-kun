// Joins message parts into one text, adding 。 between parts only where one is not already there.
export const sentences = (...parts: string[]): string =>
  parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part, index, all) =>
      index < all.length - 1 && !part.endsWith("。") ? `${part}。` : part,
    )
    .join("");
