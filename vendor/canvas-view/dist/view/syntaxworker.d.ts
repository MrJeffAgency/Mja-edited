import { type ChangeSet, type Extension, Facet, type Text } from "@codemirror/state";
import type { Parser, Tree } from "@lezer/common";
import { type FromWorker, type ToWorker } from "../core/syntaxprotocol";
import { TreeDecoder } from "../core/treecodec";
export interface SyntaxWorkerLike {
    postMessage(message: unknown, transfer: Transferable[]): void;
    addEventListener(type: "message" | "error" | "messageerror", listener: (event: any) => void): void;
    terminate?(): void;
    start?(): void;
}
export interface SyntaxWorkerOptions {
    timeout?: number;
}
export declare function syntaxWorker(create: () => SyntaxWorkerLike, options?: SyntaxWorkerOptions): Extension;
export declare const syntaxWorkerFacet: Facet<WorkerClient, WorkerClient | null>;
export interface RemoteDoc {
    edit(changes: ChangeSet, doc: Text): void;
    visible(to: number): void;
    close(): void;
}
export interface RemoteSpec {
    parser: Parser;
    lang: string;
    doc: Text;
    visible: number;
    seed: {
        tree: Tree;
        len: number;
        doc: Text;
    } | null;
    since: ChangeSet | null;
    onTree(tree: Tree, len: number, doc: Text, since: ChangeSet | null): void;
    onFail(reason: string): void;
}
declare class RemoteDocImpl implements RemoteDoc {
    readonly client: WorkerClient;
    readonly id: number;
    readonly spec: RemoteSpec;
    decoder: TreeDecoder;
    history: {
        version: number;
        doc: Text;
        changes: ChangeSet | null;
    }[];
    version: number;
    treeVersion: number;
    treeLen: number;
    closed: boolean;
    private sentVisible;
    constructor(client: WorkerClient, id: number, spec: RemoteSpec);
    get owed(): boolean;
    edit(changes: ChangeSet, doc: Text): void;
    visible(to: number): void;
    close(): void;
    receive(m: Extract<FromWorker, {
        t: "tree";
    }>): void;
    fail(reason: string, warn?: boolean): void;
}
export declare class WorkerClient {
    private create;
    private worker;
    private status;
    private queue;
    private docs;
    private nextId;
    private quiet;
    private timer;
    private tick;
    private limit;
    constructor(create: () => SyntaxWorkerLike, timeout: number);
    get dead(): boolean;
    open(spec: RemoteSpec): RemoteDoc | null;
    post(message: ToWorker, transfer?: Transferable[]): void;
    close(doc: RemoteDocImpl): void;
    private start;
    private receive;
    private watch;
    private fail;
}
export {};
