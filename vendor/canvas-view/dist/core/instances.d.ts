import type { PackedColor } from "./color";
export declare class InstanceBuffer {
    readonly stride: number;
    buffer: ArrayBuffer;
    f32: Float32Array;
    u32: Uint32Array;
    u16: Uint16Array;
    count: number;
    dirtyFrom: number;
    constructor(stride: number, capacity?: number);
    get capacity(): number;
    get byteLength(): number;
    reset(): void;
    touch(index: number): void;
    markClean(): void;
    alloc(n: number): number;
}
export declare const GLYPH_STRIDE = 5;
export declare const RECT_STRIDE = 5;
export declare function pushRect(buf: InstanceBuffer, x: number, y: number, w: number, h: number, color: PackedColor): void;
export declare function pushGlyph(buf: InstanceBuffer, x: number, y: number, g: {
    u: number;
    v: number;
    w: number;
    h: number;
    colored: boolean;
}, color: PackedColor): void;
export declare function pushGlyphPart(buf: InstanceBuffer, x: number, y: number, g: {
    u: number;
    v: number;
    w: number;
    h: number;
    colored: boolean;
}, du: number, w: number, color: PackedColor): void;
