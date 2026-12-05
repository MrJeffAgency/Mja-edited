import { EditorSelection, EditorState, Facet, type Transaction } from "@codemirror/state";
import type { MagnifierConfig } from "./magnifier";
export type HandleKind = "cursor" | "start" | "end";
export type SelectionMenuEvent = {
    type: "show";
    trigger: "cursor" | "selection";
    selectionRect: DOMRect;
    handleRect: DOMRect | null;
    readOnly: boolean;
} | {
    type: "hide";
    transient: boolean;
};
export interface TouchSelectionConfig {
    style?: "android" | "ios";
    handleSize?: number;
    cursorHandleTimeout?: number;
    onMenu?: (event: SelectionMenuEvent) => void;
    onHaptic?: (kind: "word" | "line" | "drag") => void;
    wordRange?: (state: EditorState, pos: number) => {
        from: number;
        to: number;
    } | null;
    magnifier?: boolean | MagnifierConfig;
}
export interface TouchSelectionHost {
    readonly state: EditorState;
    readonly surface: HTMLElement;
    readonly lineHeight: number;
    readonly width: number;
    readonly height: number;
    scrollTop: number;
    scrollLeft: number;
    dispatch(...specs: any[]): void;
    posAtClient(x: number, y: number): number;
    posAndSideAtClient(x: number, y: number): {
        pos: number;
        side: number;
    };
    handleAnchor(pos: number, side?: number): {
        x: number;
        y: number;
    };
    setDropPos(pos: number | null): void;
    requestFrame(): void;
    focus(): void;
}
export declare class TouchSelection {
    private host;
    private config;
    mode: "none" | "cursor" | "selection";
    version: number;
    readonly handleSize: number;
    readonly style: "android" | "ios";
    private menuWanted;
    private menuShown;
    private menuTrigger;
    private cursorTimer;
    private lastTap;
    private drag;
    private autoscrollFrame;
    private own;
    magnifierPoint: {
        x: number;
        y: number;
    } | null;
    constructor(host: TouchSelectionHost, config?: TouchSelectionConfig);
    get dragging(): boolean;
    private setMode;
    private select;
    private showMenu;
    private emitShow;
    hideMenu(transient?: boolean): void;
    openMenu(): void;
    private selectionRect;
    handles(): {
        kind: HandleKind;
        pos: number;
        side: number;
    }[];
    handleRect(kind: HandleKind): DOMRect;
    private hitHandle;
    onTap(x: number, y: number, e: PointerEvent): void;
    private biasAt;
    private selectWord;
    claimTouch(x: number, y: number): boolean;
    onLongPress(x: number, y: number): boolean;
    gestureMove(x: number, y: number): void;
    private onSelection;
    private applyDrag;
    private magnify;
    private endMagnifier;
    private edgeDelta;
    private autoscroll;
    gestureEnd(_x: number, _y: number, cancelled?: boolean): void;
    private dropText;
    onScrollStart(): void;
    onScrollEnd(): void;
    onUpdate(trs: readonly Transaction[]): void;
    reset(): void;
    destroy(): void;
}
export declare const mac: boolean;
export declare const ios: boolean;
export declare function addsSelectionRange(state: EditorState, event: MouseEvent): boolean;
export declare const clickExtendsSelection: Facet<(event: MouseEvent) => boolean, readonly ((event: MouseEvent) => boolean)[]>;
export declare function extendsSelection(state: EditorState, event: MouseEvent): boolean;
export declare function removeRangeAround(sel: EditorSelection, pos: number): EditorSelection | null;
export declare function wordRangeAt(state: EditorState, pos: number, bias?: number): {
    from: number;
    to: number;
} | null;
