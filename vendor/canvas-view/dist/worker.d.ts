import type { Parser } from "@lezer/common";
export type SyntaxLanguages = readonly {
    readonly name: string;
    readonly parser: Parser;
}[] | ((name: string) => Parser | readonly Parser[] | null | undefined | Promise<Parser | readonly Parser[] | null | undefined>);
export interface SyntaxWorkerScope {
    postMessage(message: unknown, transfer: Transferable[]): void;
    addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
    start?(): void;
}
export declare function serveSyntax(languages: SyntaxLanguages, scope?: SyntaxWorkerScope): void;
