import type { EditorState } from "@codemirror/state";
import type { Highlighter } from "@lezer/highlight";
import type { FontSpec } from "../core/metrics";
import type { TokenStyle } from "./theme";
export declare function stateHighlighters(state: EditorState): readonly Highlighter[] | null;
export declare function sameHighlighters(a: readonly Highlighter[] | null, b: readonly Highlighter[] | null): boolean;
export declare class ClassStyleReader {
    private parent;
    private line;
    private token;
    private probe;
    constructor(parent: HTMLElement);
    read(classes: string): TokenStyle | null;
    private connect;
    lineHeight(font: FontSpec, multiple: number | null): number | null;
    ligatures(): boolean | null;
    destroy(): void;
}
