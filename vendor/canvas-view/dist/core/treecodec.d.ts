import { type Input, type NodeSet, type Parser, Tree, TreeBuffer } from "@lezer/common";
export declare function setFingerprint(set: NodeSet): string;
export declare function parserFingerprint(parser: Parser): string;
export interface EncodedTree {
    data: Float64Array;
    buffer: Uint16Array;
    sets: string[];
    released: number[];
}
export declare function transferables(enc: EncodedTree): ArrayBuffer[];
export declare class TreeEncoder {
    private sent;
    private nextId;
    private sets;
    private fingerprints;
    private data;
    private buffers;
    private bufferSize;
    private live;
    private codes;
    constructor();
    encode(tree: Tree, set: NodeSet, keep?: readonly Tree[]): EncodedTree;
    adopt(decoder: TreeDecoder): void;
    known(): Iterable<[number, Tree | TreeBuffer]>;
    private setIndex;
    private typeSet;
    private ref;
    private keepLive;
    private markLive;
    private tree;
    private buffer;
}
export interface MountContainer {
    parser: Parser;
    tree: Tree;
    from: number;
}
export interface DecodeContext {
    set(fingerprint: string): NodeSet | null;
    mount(container: MountContainer, target: Tree, from: number, fingerprint: string): Parser | null;
}
export declare class TreeDecoder {
    private objects;
    private codes;
    decode(enc: EncodedTree, parser: Parser, ctx: DecodeContext): Tree;
    adopt(encoder: TreeEncoder): void;
    known(): Iterable<[number, Tree | TreeBuffer]>;
}
export declare function nestedParser(input: Input): (container: MountContainer, target: Tree, from: number, fingerprint: string) => Parser | null;
