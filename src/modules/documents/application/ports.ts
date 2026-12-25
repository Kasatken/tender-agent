export type DocumentText = {
  readonly documentId: string;
  readonly name: string;
  readonly pages: readonly string[];
};

export interface DocumentTextStore {
  save(documents: readonly DocumentText[]): Promise<void>;
  load(documentIds: readonly string[]): Promise<readonly DocumentText[]>;
  names(documentIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
