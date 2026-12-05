import { EditorSelection, EditorState, type SelectionRange } from "@codemirror/state";
import { type ViewUpdate } from "@codemirror/view";
export interface MouseSelectionStyle {
    get(curEvent: MouseEvent, extend: boolean, multiple: boolean): EditorSelection;
    update(update: ViewUpdate): boolean | void;
}
export interface MouseHost {
    readonly state: EditorState;
    readonly surface: HTMLElement;
    readonly lineHeight: number;
    readonly font: {
        family: string;
        size: number;
    };
    readonly dark: boolean;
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
    focus(): void;
    holdFocus(hold: boolean): void;
    runEventHandlers(type: string, event: Event): boolean;
    setDropPos(pos: number | null): void;
}
export declare function basicMouseSelection(host: MouseHost, event: MouseEvent, type: number): MouseSelectionStyle;
export declare class MouseSelection {
    private host;
    private startEvent;
    private style;
    private mustSelect;
    private onDestroy;
    dragging: boolean | null;
    moved: boolean;
    private lastEvent;
    private extend;
    private multiple;
    private scrollSpeed;
    private scrollFrame;
    private destroyed;
    constructor(host: MouseHost, startEvent: MouseEvent, style: MouseSelectionStyle, mustSelect: boolean, clickCount: number, onDestroy: () => void);
    start(): void;
    private move;
    private up;
    private cancel;
    private setScrollSpeed;
    private select;
    update(update: ViewUpdate): void;
    destroy(): void;
}
export declare class TextDragDrop {
    private host;
    dragged: SelectionRange | null;
    private scrollTime;
    constructor(host: MouseHost);
    prepare(): void;
    private onDragStart;
    private setDragImage;
    private onDragOver;
    private autoscroll;
    private onDragLeave;
    private onDrop;
    private dropText;
    private onDragEnd;
    destroy(): void;
}
