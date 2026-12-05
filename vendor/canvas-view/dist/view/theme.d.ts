import type { HighlightStyle } from "@codemirror/language";
import { type Highlighter, type Tag } from "@lezer/highlight";
import { type PackedColor } from "../core/color";
import type { MarkStyle } from "./decorations";
export interface TokenStyleSpec {
    tag: Tag | readonly Tag[];
    color?: string;
    backgroundColor?: string;
    fontWeight?: string | number;
    fontStyle?: string;
    textDecoration?: string;
    [prop: string]: unknown;
}
export interface CanvasThemeSpec {
    dark?: boolean;
    background: string;
    foreground: string;
    gutterBackground?: string;
    gutterForeground?: string;
    gutterActiveForeground?: string;
    gutterBorder?: string;
    activeLine?: string;
    activeLineBorder?: string;
    activeLineBorderWidth?: number;
    activeLineGutter?: string;
    selection?: string;
    cursor?: string;
    selectionHandle?: string;
    scrollbar?: string;
    indentGuide?: string;
    activeIndentGuide?: string;
    whitespace?: string;
    trailingSpace?: string;
    stickyBackground?: string;
    stickyShadow?: string;
    highlight?: HighlightStyle | readonly TokenStyleSpec[];
    classes?: Record<string, MarkStyle>;
}
export interface TokenStyle {
    color: PackedColor | null;
    background: PackedColor | null;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
}
export declare class CanvasTheme {
    readonly spec: CanvasThemeSpec;
    readonly dark: boolean;
    readonly background: PackedColor;
    readonly opaque: boolean;
    readonly foreground: PackedColor;
    readonly gutterBackground: PackedColor;
    readonly gutterForeground: PackedColor;
    readonly gutterActiveForeground: PackedColor;
    readonly gutterBorder: PackedColor;
    readonly activeLine: PackedColor;
    readonly activeLineBorder: PackedColor;
    readonly activeLineBorderWidth: number;
    readonly activeLineGutter: PackedColor;
    readonly selection: PackedColor;
    readonly cursor: PackedColor;
    readonly selectionHandle: PackedColor;
    readonly scrollbar: PackedColor;
    readonly indentGuide: PackedColor;
    readonly whitespace: PackedColor;
    readonly trailingSpace: PackedColor;
    readonly activeIndentGuide: PackedColor;
    readonly stickyBackground: PackedColor | null;
    readonly stickyShadow: PackedColor;
    readonly highlighter: Highlighter;
    private specs;
    private resolved;
    constructor(spec: CanvasThemeSpec);
    classStyle(cls: string): MarkStyle | null;
    tokenStyle(classes: string): TokenStyle;
}
export declare const darkTheme: CanvasThemeSpec;
export declare const lightTheme: CanvasThemeSpec;
