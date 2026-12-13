

export interface BulkRecordImportItem {
    readonly owner_name?: string;
    readonly data: Readonly<Record<string, unknown>>;
}
