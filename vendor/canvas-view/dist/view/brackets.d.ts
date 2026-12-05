import type { ChangeDesc, Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import type { PackedColor } from "../core/color";
export declare const darkRainbow: string[];
export declare const lightRainbow: string[];
export declare class RainbowBrackets {
    readonly colors: PackedColor[];
    private depth;
    private brackets;
    private tree;
    private skipTypes;
    private pending;
    constructor(colors: PackedColor[]);
    invalidateFrom(n: number): void;
    mapEdit(changes: ChangeDesc, oldDoc: Text, doc: Text, tree: Tree | null, treeLen: number): void;
    lineBrackets(doc: Text, tree: Tree | null, treeLen: number, n: number): readonly number[] | null;
    depthAt(doc: Text, tree: Tree | null, treeLen: number, n: number): number | null;
    private trim;
    private scan;
}
