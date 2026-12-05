import type { WidgetType } from "@codemirror/view";
import type { PointDeco } from "./decorations";
export interface BlockHost {
    readonly lineHeight: number;
    blockResized(point: PointDeco): void;
    isLive(widget: WidgetType): boolean;
}
export declare class BlockLayer {
    private host;
    private view;
    readonly dom: HTMLElement;
    private entries;
    private points;
    private byDom;
    private heights;
    private typical;
    private spare;
    private observer;
    constructor(host: BlockHost, view: unknown, parent: HTMLElement);
    private rowsOf;
    private setHeight;
    rows(point: PointDeco): number;
    private entry;
    private placed;
    private left;
    setLeft(px: number): void;
    begin(): void;
    place(point: PointDeco, x: number, y: number, width: number): void;
    end(): void;
    private drop;
    contains(target: EventTarget | null): boolean;
    get size(): number;
    destroy(): void;
}
