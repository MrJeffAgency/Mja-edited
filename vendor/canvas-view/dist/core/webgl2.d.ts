import type { GlyphAtlas } from "./atlas";
import { type Canvas, type DrawPass, type RenderBackend } from "./backend";
import { type PackedColor } from "./color";
export declare class WebGL2Backend implements RenderBackend {
    readonly canvas: Canvas;
    readonly kind: "webgl2";
    readonly maxTextureSize: number;
    lost: boolean;
    onLost: ((permanent: boolean) => void) | null;
    onRestored: (() => void) | null;
    private gl;
    private program;
    private texture;
    private textureSize;
    private atlas;
    private buffers;
    private width;
    private height;
    private dpr;
    private atlasSize;
    readonly transparent: boolean;
    constructor(canvas: Canvas, options?: {
        lowLatency?: boolean;
        transparent?: boolean;
    });
    private handleLost;
    private handleRestored;
    private init;
    private link;
    resize(width: number, height: number, dpr: number): boolean;
    private createTexture;
    syncAtlas(atlas: GlyphAtlas): void;
    private upload;
    render(background: PackedColor, passes: readonly DrawPass[]): void;
    setTransparent(on: boolean): boolean;
    destroy(): void;
}
