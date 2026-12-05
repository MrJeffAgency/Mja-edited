import type { GlyphAtlas } from "../core/atlas";
export declare const enum ClusterKind {
    Text = 0,
    Tab = 1,
    Control = 2,
    Shaped = 3
}
export interface Cluster {
    from: number;
    to: number;
    col: number;
    cells: number;
    text: string;
    kind: ClusterKind;
}
export declare const simpleLine: RegExp;
export declare function tabCells(x: number, tab: number): number;
export declare function retab(clusters: Cluster[], from: number, shift: number, tab: number): Cluster[];
export declare class LineLayouts {
    private atlas;
    tabSize: number;
    private cache;
    constructor(atlas: () => GlyphAtlas, tabSize: number);
    clear(): void;
    get(text: string): Cluster[] | null;
    private layout;
    columnAt(text: string, offset: number, clusters?: Cluster[] | null): number;
    offsetAtColumn(text: string, column: number, clusters?: Cluster[] | null): number;
    width(text: string): number;
}
