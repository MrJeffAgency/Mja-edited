export type PackedColor = number;
export declare function packRGBA(r: number, g: number, b: number, a?: number): PackedColor;
export declare function unpackRGBA(c: PackedColor): [number, number, number, number];
export declare function parseColor(css: string): PackedColor;
export declare function colorToCSS(c: PackedColor): string;
