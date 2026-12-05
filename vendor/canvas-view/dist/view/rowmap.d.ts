export declare class RowMap {
    private chunks;
    private lineStart;
    private rowStart;
    private dirtyFrom;
    private total;
    lines: number;
    gen: number;
    constructor(lines: number);
    rebuild(lines: number, valid?: boolean): void;
    get chunkCount(): number;
    get totalRows(): number;
    private fix;
    private dirty;
    private find;
    count(n: number): number;
    rowsBefore(n: number): number;
    lineAtRow(row: number): {
        line: number;
        rowStart: number;
    };
    splice(n: number, remove: number, insert: number): void;
    private repack;
    invalidate(a: number, b: number): void;
    invalidateAll(): void;
    clone(): RowMap;
    copyFrom(other: RowMap): void;
    chunkOf(n: number): number;
    isValid(i: number): boolean;
    chunkLines(i: number): {
        first: number;
        len: number;
    };
    measure(i: number, rows: (line: number) => number): number;
    markValid(i: number): void;
    setIn(i: number, k: number, count: number): number;
    fill(a: number, b: number, count: number): void;
    set(n: number, count: number): number;
}
