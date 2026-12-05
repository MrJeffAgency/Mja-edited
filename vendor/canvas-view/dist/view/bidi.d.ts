export declare const enum T {
    L = 1,
    R = 2,
    AL = 4,
    EN = 8,
    AN = 16,
    ES = 32,
    ET = 64,
    CS = 128,
    NI = 256,
    NSM = 512,
    Strong = 7,
    Num = 24
}
export declare function charType(ch: number): number;
export declare function mirrorChar(ch: number): number;
export declare const rtlChars: RegExp;
export declare function isBidiSpace(ch: number): boolean;
export declare function autoLevel(text: string): 0 | 1;
export declare function bidiLevels(line: string, base: number): Uint8Array;
export interface LevelRun {
    from: number;
    to: number;
    colFrom: number;
    colTo: number;
    level: number;
    x: number;
}
export declare function reorderRuns(runs: LevelRun[]): number;
export interface Span {
    from: number;
    to: number;
    level: number;
}
export declare function findSpan(order: readonly Span[], index: number, level: number, assoc: number): number;
export declare function moveVisually(length: number, order: readonly Span[], dir: number, head: number, assoc: number, bidiLevel: number, forward: boolean, next: (pos: number, forward: boolean) => number): {
    pos: number;
    assoc: number;
    level: number;
} | null;
export declare function lineSide(order: readonly Span[], dir: number, end: boolean): {
    pos: number;
    assoc: number;
};
