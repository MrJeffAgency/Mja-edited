export interface MagnifierConfig {
    zoom?: number;
    width?: number;
    height?: number;
}
export declare class Magnifier {
    private config;
    private style;
    readonly dom: HTMLCanvasElement;
    private cx;
    private shown;
    private size;
    private left;
    private top;
    constructor(parent: HTMLElement, config?: MagnifierConfig, style?: "android" | "ios");
    show(source: HTMLCanvasElement, x: number, y: number, view: {
        width: number;
        height: number;
        lineHeight: number;
        fontSize: number;
    }, background?: string | null): void;
    hide(): void;
    get visible(): boolean;
    destroy(): void;
}
