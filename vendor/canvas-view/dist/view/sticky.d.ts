import type { EditorState } from "@codemirror/state";
import type { Tree } from "@lezer/common";
export interface Scope {
    header: number;
    end: number;
}
export interface StickyHeaders {
    lines: readonly number[];
    pushed: number;
}
export interface StickyRows {
    lineAtRow(row: number): number;
    lastLine(n: number): number;
    lastRow(): number;
}
export declare function indentWidth(text: string, tabSize: number): number;
export declare class ScopeFinder {
    private chains;
    private parents;
    private key;
    private state;
    private tree;
    private treeLen;
    private tabSize;
    private syntax;
    private last;
    sync(state: EditorState, tree: Tree | null, treeLen: number, tabSize: number): void;
    get version(): unknown[];
    chain(n: number): readonly Scope[];
    private syntaxChain;
    private signatureLine;
    private indent;
    private indentChain;
    private nextIndent;
    private parentOf;
    private parentBelow;
    headers(rows: StickyRows, probe: number, maxLines: number, rowsVersion: unknown): StickyHeaders;
}
