export interface FontSpec {
    family: string;
    size: number;
    lineHeight: number;
}
export interface FontMetrics {
    readonly spec: FontSpec;
    readonly dpr: number;
    readonly cellWidthDev: number;
    readonly lineHeightDev: number;
    readonly baselineDev: number;
    readonly cellWidth: number;
    readonly lineHeight: number;
    readonly advanceDev: number;
}
export declare function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement;
export declare function fontString(spec: FontSpec, dpr: number, bold?: boolean, italic?: boolean): string;
export declare function measureFont(spec: FontSpec, dpr: number, lineHeight?: number): FontMetrics;
