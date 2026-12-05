import { type EditorState, type Transaction } from "@codemirror/state";
export interface InputHost {
    readonly surface: HTMLElement;
    readonly state: EditorState;
    dispatch(...specs: any[]): void;
    charRect(pos: number): DOMRect | null;
    cursorRect(): DOMRect | null;
    onFocusChange(focused: boolean): void;
    setComposition(ranges: {
        from: number;
        to: number;
        thick: boolean;
    }[] | null): void;
    noteInput(time: number): void;
    flushTreeSync(): void;
    runEventHandlers(type: string, event: Event): boolean;
}
export interface TextInput {
    readonly element: HTMLElement;
    readonly composing: boolean;
    readonly kind: "editcontext" | "textarea";
    focus(): void;
    blur(): void;
    hasFocus(): boolean;
    update(trs: readonly Transaction[], startState: EditorState): void;
    setState(state: EditorState): void;
    destroy(): void;
}
export declare function createInput(host: InputHost, prefer?: "auto" | "editcontext" | "textarea"): TextInput;
export declare function clipboardFilter(state: EditorState, kind: "input" | "output", text: string): string;
export declare function inputHandlers(host: InputHost, view: unknown, isComposing: () => boolean): {
    onKeyDown: (e: KeyboardEvent) => void;
    onCopy: (e: ClipboardEvent) => void;
    onPaste: (e: ClipboardEvent) => void;
};
