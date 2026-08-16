// Storage-agnostic CRUD contract. Each platform supplies its own concrete
// implementation (kaori-desktop: SQLite via Tauri's SQL plugin; kaori-app could later
// implement one backed by AsyncStorage, if/when it's migrated to depend on this package).
export interface StorageAdapter<T extends { id: string }> {
  list(): Promise<T[]>;
  create(item: T): Promise<void>;
  update(id: string, patch: Partial<T>): Promise<void>;
  remove(id: string): Promise<void>;
}
