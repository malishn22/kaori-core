/** A new item's id: the time, as ids always were, plus a random end so two devices can't pick the same. */
export function createId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
