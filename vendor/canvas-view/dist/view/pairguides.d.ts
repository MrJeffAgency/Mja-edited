import type { Text } from "@codemirror/state";
export interface BracketPair {
    open: number;
    close: number;
    openLine: number;
    closeLine: number;
    depth: number;
    col: number;
}
export declare function bracketPairs(doc: Text, first: number, last: number, tabSize: number, lineBrackets: (n: number) => readonly number[] | null, depthAt: (n: number) => number | null): BracketPair[];
