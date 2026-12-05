import { type ChangeDesc, type Text } from "@codemirror/state";
import { type Decoration, type DecorationSet, EditorView, type WidgetType } from "@codemirror/view";
import { type PackedColor } from "../core/color";
export interface MarkStyle {
    color?: string;
    background?: string;
    rounded?: boolean;
    underline?: "solid" | "wavy";
    underlineColor?: string;
    strike?: boolean;
    bold?: boolean;
    italic?: boolean;
    border?: string;
}
export interface ResolvedMark {
    color: PackedColor | null;
    background: PackedColor | null;
    underline: number;
    underlineColor: PackedColor | null;
    strike: boolean;
    bold: boolean | null;
    italic: boolean | null;
    border: PackedColor | null;
    rounded: boolean;
}
export interface CanvasWidgetSpec {
    text: string;
    style?: MarkStyle;
    padLeft?: number;
    padRight?: number;
    cells?: number;
    draw?: (cx: OffscreenCanvasRenderingContext2D, width: number, height: number) => void;
    key?: string;
    point?: string;
}
export interface PointDeco {
    from: number;
    to: number;
    deco: Decoration;
    side: number;
    joins: boolean;
    block: boolean;
    blockReplace: boolean;
}
export declare class DecoState {
    private classStyle;
    private dark;
    private cssStyle;
    sets: readonly DecorationSet[];
    blockCount: number;
    coverCount: number;
    points: PointDeco[];
    joins: number[];
    private styleCache;
    private decoIds;
    private single;
    private nextId;
    private combos;
    marks: ResolvedMark[];
    private widgetSpecs;
    readonly widgetDOM: WeakMap<HTMLElement, WidgetType>;
    onWidgetChange: (ranges: number[]) => void;
    private observer;
    private view;
    constructor(classStyle: (cls: string) => MarkStyle | null, dark: () => boolean, cssStyle?: (cls: string, builtin: boolean) => MarkStyle | null);
    private styleOf;
    get empty(): boolean;
    update(view: EditorView, doc: Text, changes: ChangeDesc | null): {
        marks: number[];
        points: number[];
    } | null;
    private rebuildPoints;
    private reuseWidgets;
    private domChanged;
    destroy(): void;
    clear(): void;
    reset(view: EditorView, doc: Text): void;
    pointsIn(from: number, to: number, out?: PointDeco[]): PointDeco[];
    joinAt(pos: number): number;
    resolve(deco: Decoration): ResolvedMark | null;
    combo(active: readonly Decoration[]): number;
    markRuns(from: number, to: number, base: number, out: number[], onLine?: (pos: number, deco: Decoration) => void): number[];
    lineStyle(lineFrom: number): ResolvedMark | null;
    widgetSpec(widget: WidgetType, view: EditorView): CanvasWidgetSpec;
    private readDOM;
    widgetElement(widget: WidgetType, view: EditorView): HTMLElement | null;
    private lazyDOM;
    clearStyles(): void;
}
export declare function resolveMark(s: MarkStyle): ResolvedMark;
export declare function parseInlineStyle(css: string): MarkStyle | null;
