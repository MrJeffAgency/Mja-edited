import type { GlyphAtlas } from "./atlas";
import type { PackedColor } from "./color";
import type { InstanceBuffer } from "./instances";
export interface ClipRect {
    x: number;
    y: number;
    w: number;
    h: number;
}
export interface DrawPass {
    kind: "rect" | "glyph";
    buffer: InstanceBuffer;
    first: number;
    count: number;
    offsetX: number;
    offsetY: number;
    clip?: ClipRect | null;
}
export type BackendKind = "webgl2" | "webgpu";
export declare function deviceSize(px: number, dpr: number): number;
export interface RenderBackend {
    readonly kind: BackendKind;
    readonly maxTextureSize: number;
    readonly lost: boolean;
    readonly transparent: boolean;
    setTransparent(on: boolean): boolean;
    onLost: ((permanent: boolean) => void) | null;
    onRestored: (() => void) | null;
    resize(width: number, height: number, dpr: number): boolean;
    syncAtlas(atlas: GlyphAtlas): void;
    render(background: PackedColor, passes: readonly DrawPass[]): void;
    destroy(): void;
}
export type Canvas = HTMLCanvasElement | OffscreenCanvas;
