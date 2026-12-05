import type { ChangeDesc, Text } from "@codemirror/state";
import type { WidgetType } from "@codemirror/view";
import type { CanvasWidgetSpec, DecoState, PointDeco } from "./decorations";
import { type LevelRun, type Span } from "./bidi";
import { type Cluster, type LineLayouts } from "./layout";
import { RowMap } from "./rowmap";
export declare const enum PieceKind {
    Text = 0,
    Widget = 1,
    Replace = 2
}
export interface Piece {
    kind: PieceKind;
    from: number;
    to: number;
    col: number;
    cells: number;
    text: string;
    lineStart: number;
    colBase: number;
    layout: Cluster[] | null;
    point: PointDeco | null;
    label: CanvasWidgetSpec | null;
}
export interface VLine {
    first: number;
    last: number;
    from: number;
    to: number;
    text: string;
    layout: Cluster[] | null;
    pieces: Piece[] | null;
    width: number;
    breaks: number[] | null;
    breakPos: number[] | null;
    rows: number;
    indent: number;
    blocks: {
        point: PointDeco;
        rows: number;
    }[] | null;
    blockRows: number;
    cover: PointDeco | null;
    inner: {
        point: PointDeco;
        row: number;
        rows: number;
    }[] | null;
    flush: number[] | null;
    bidi: BidiRow[] | null;
    rtl: boolean;
}
export interface BidiRow {
    runs: LevelRun[];
    x0: number;
    width: number;
}
export type TextDirectionMode = "ltr" | "rtl" | "auto";
export type WrapIndent = "none" | "same" | "indent" | "deepIndent" | number;
export interface LineModelHost {
    readonly doc: Text;
    readonly layouts: LineLayouts;
    readonly decos: DecoState;
    widgetSpec(widget: WidgetType): CanvasWidgetSpec;
    blockRows(point: PointDeco): number;
    noteWidth?(cells: number): void;
}
export declare class LineModel {
    private host;
    private map;
    private cache;
    wrap: number;
    version: number;
    dirty: boolean;
    wrapIndent: WrapIndent;
    private lastJoins;
    private hadBlocks;
    direction: TextDirectionMode;
    alignCols: number;
    bidiVersion: number;
    private spanCache;
    constructor(host: LineModelHost);
    get identity(): boolean;
    setWrap(cols: number, indent?: WrapIndent): boolean;
    setDirection(direction: TextDirectionMode, alignCols: number): boolean;
    baseLevel(text: string): 0 | 1;
    private syncMode;
    private rebuildNoWrap;
    get totalRows(): number;
    private head;
    get headBlocks(): {
        point: PointDeco;
        rows: number;
    }[] | null;
    get headRows(): number;
    vlineStart(n: number): number;
    innerAt(vl: VLine, r: number): {
        point: PointDeco;
        row: number;
        rows: number;
    } | null;
    textRow(vl: VLine): {
        row: number;
        line: number;
    };
    covered(n: number): boolean;
    hidden(n: number): boolean;
    rowOf(n: number): number;
    lineAtRow(row: number): {
        line: number;
        rowStart: number;
    };
    rowsAt(n: number): number;
    vline(n: number): VLine;
    mapChanges(changes: ChangeDesc, startDoc: Text, doc: Text): void;
    invalidate(ranges: readonly number[]): void;
    saveRows(): RowMap | null;
    restoreRows(saved: RowMap): boolean;
    private invalidateDecorated;
    reset(): void;
    measure(a: number, b: number, anchor: number): {
        above: number;
        total: number;
    };
    measureIdle(around: number, anchor: number, deadline: number): {
        above: number;
        total: number;
        done: boolean;
    };
    private idleAt;
    private measurePart;
    private measureChunk;
    private scratch;
    private lineRows;
    private build;
    private buildBidi;
    lineSpans(text: string): Span[];
    private buildPieces;
    indentOf(text: string): number;
    private blockBefore;
    colAt(vl: VLine, pos: number, side?: number): number;
    posAtCol(vl: VLine, col: number): number;
    rowAt(vl: VLine, pos: number, side?: number): number;
    rowStartCol(vl: VLine, r: number): number;
    rowX(vl: VLine, r: number): number;
    rowEndCol(vl: VLine, r: number): number;
    guideRows(vl: VLine, col: number, f: (r0: number, r1: number) => void): void;
    coordsIn(vl: VLine, pos: number, side?: number): {
        row: number;
        x: number;
    };
    colAtX(vl: VLine, r: number, x: number): {
        col: number;
        run: LevelRun | null;
    };
    boxX(vl: VLine, r: number, col: number, cells: number): number;
    runAtCol(vl: VLine, r: number, col: number): LevelRun | null;
    rowRight(vl: VLine, r: number): number;
    colSpans(vl: VLine, a: number, b: number, f: (r: number, x: number, w: number) => void): void;
    colWindow(vl: VLine, r: number, x1: number, x2: number): {
        from: number;
        to: number;
    };
    posInRow(vl: VLine, r: number, x: number): {
        pos: number;
        side: number;
    };
}
export declare function clustersOf(layouts: LineLayouts, x: {
    text: string;
    layout: Cluster[] | null;
}): Cluster[] | null;
export declare function wrapIndentColumns(text: string, tabSize: number, limit: number, mode: WrapIndent): number;
export declare function asciiRows(text: string, cols: number, indent?: number): number;
export declare function asciiBreaks(text: string, cols: number, out: number[], indent?: number): number[];
