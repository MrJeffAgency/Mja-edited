import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { type ChangeSet, type Extension, type Text } from "@codemirror/state";
export interface WordCompletionConfig {
    maxOptions?: number;
    nearbyLines?: number;
    minLength?: number;
    syncIndexLimit?: number;
}
export declare class WordSet {
    readonly wordChars: string;
    base: Text;
    private minLength;
    readonly counts: Map<string, number>;
    private sorted;
    private lower;
    private added;
    private dead;
    private scanned;
    built: boolean;
    pending: ChangeSet | null;
    readonly re: RegExp;
    constructor(wordChars: string, base: Text, minLength: number);
    private count;
    noteChanges(changes: ChangeSet): void;
    build(deadline: number): boolean;
    sync(doc: Text): boolean;
    reset(doc: Text): void;
    private sort;
    private tidy;
    eachWithPrefix(prefix: string, f: (word: string) => boolean): void;
}
export declare function wordIndex(config?: WordCompletionConfig): Extension;
export declare function completeWords(context: CompletionContext): CompletionResult | null;
export declare function wordCompletion(config?: WordCompletionConfig): Extension;
