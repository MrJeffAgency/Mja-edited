import type { Text } from "@codemirror/state";
import type { Input } from "@lezer/common";
import type { EncodedTree } from "./treecodec";
export declare const SYNTAX_PROTOCOL = 1;
export type ToWorker = {
    t: "hello";
    protocol: number;
} | {
    t: "open";
    id: number;
    lang: string;
    fp: string;
    text: string;
    version: number;
    visible: number;
    seed: EncodedTree | null;
    seedLen: number;
} | {
    t: "edit";
    id: number;
    version: number;
    changes: unknown;
} | {
    t: "visible";
    id: number;
    to: number;
} | {
    t: "close";
    id: number;
};
export type FromWorker = {
    t: "hello";
    protocol: number;
} | {
    t: "tree";
    id: number;
    version: number;
    len: number;
    tree: EncodedTree;
} | {
    t: "busy";
} | {
    t: "unsupported";
    id: number;
    reason: string;
} | {
    t: "error";
    id?: number;
    message: string;
};
export declare class TextInput implements Input {
    readonly doc: Text;
    private cursorPos;
    private string;
    private cursor;
    constructor(doc: Text);
    get length(): number;
    get lineChunks(): boolean;
    private syncTo;
    chunk(pos: number): string;
    read(from: number, to: number): string;
}
