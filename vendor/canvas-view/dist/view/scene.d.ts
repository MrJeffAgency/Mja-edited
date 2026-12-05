import { type ChangeDesc, type Text } from "@codemirror/state";
import { type FontVariant, type GlyphAtlas, type GlyphEntry } from "../core/atlas";
import { type PackedColor } from "../core/color";
import { InstanceBuffer } from "../core/instances";
import { type CanvasWidgetSpec, type DecoState } from "./decorations";
import { type LineLayouts } from "./layout";
import { type LineModel, type VLine } from "./lines";
import type { LineRuns, SyntaxDriver } from "./syntax";
export interface TextStyle {
    variant: FontVariant;
    color: PackedColor;
}
export interface TokenDeco {
    bg: PackedColor | null;
    underline: boolean;
    strike: boolean;
    color: PackedColor;
}
export interface SceneHost {
    readonly atlas: GlyphAtlas;
    readonly layouts: LineLayouts;
    readonly lines: LineModel;
    readonly decos: DecoState;
    readonly lineHeight: number;
    readonly cellWidth: number;
    readonly styles: readonly TextStyle[];
    readonly defaultStyle: number;
    readonly gutterStyle: number;
    readonly gutterRight: number;
    styleForClass(id: number): number;
    decoForClass(id: number): TokenDeco | null;
    styleFor(variant: FontVariant, color: PackedColor): number;
    waveGlyph(): GlyphEntry;
    readonly indentGuideColor: PackedColor | null;
    readonly rainbowColors: readonly PackedColor[] | null;
    lineBrackets(n: number): readonly number[] | null;
    syntaxChanged(pos: number): void;
    widgetImage(label: CanvasWidgetSpec, w: number, h: number): GlyphEntry;
    roundedBox(w: number, h: number, outline: boolean): GlyphEntry;
    pointGlyph(): GlyphEntry;
    readonly dpr: number;
    readonly whitespace: {
        color: PackedColor;
        trailing: PackedColor | null;
        spaces: boolean;
        lineBreaks: boolean;
    } | null;
    guideInfo(n: number, text: string): {
        indent: number;
        step: number;
    };
}
export declare class Scene {
    private host;
    readonly glyphs: InstanceBuffer;
    readonly rects: InstanceBuffer;
    readonly gutter: InstanceBuffer;
    origin: number;
    private segments;
    private gutterSegs;
    private partial;
    private deadGlyphs;
    private deadRects;
    private deadGutter;
    private doc;
    private stamp;
    private ready;
    private lastWant;
    private key;
    private rowsVersion;
    private rowsDirty;
    private forced;
    private markScratch;
    private labelStyles;
    emitted: number;
    constructor(host: SceneHost);
    reset(origin: number): void;
    mapChanges(changes: ChangeDesc, doc: Text): void;
    invalidate(ranges: readonly number[]): void;
    private syncRows;
    ensure(doc: Text, syntax: SyntaxDriver, needFirst: number, needLast: number, wantFirst: number, wantLast: number, colFirst: number, colLast: number, rowFirst: number, rowLast: number, key: unknown[], deadline: number, lineNumbers: boolean, forward: boolean): void;
    private covers;
    private windowFor;
    coverage(first: number, last: number): {
        plain: number;
        approx: number;
    };
    private evict;
    private emitLine;
    private emitContent;
    emitRow(glyphs: InstanceBuffer, rects: InstanceBuffer, vl: VLine, runs: LineRuns | null, brackets: readonly number[] | null, y: number, colFrom: number, colTo: number, syntax: SyntaxDriver): void;
    private labelStyle;
    private numberAt;
    private emitNumber;
    private kill;
    private killGutter;
    private shiftY;
    private compactIfNeeded;
    private compactText;
    private compactGutter;
}
export declare function forcedSpans(ranges: readonly number[], doc: Text, lines: Pick<LineModel, "vlineStart">): number[];
export declare function sameRuns(a: LineRuns | null, b: LineRuns | null): boolean;
