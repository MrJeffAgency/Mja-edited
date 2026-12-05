import type { EditorState } from "@codemirror/state";
import { type PackedColor } from "../core/color";
import { StyleSheetModel } from "./cssresolve";
import type { MarkStyle } from "./decorations";
import { type CanvasThemeSpec, type TokenStyle } from "./theme";
export declare class ThemeCSS {
    readonly model: StyleSheetModel;
    private env;
    private editor;
    private focused;
    private line;
    private vars;
    pending: boolean;
    constructor(model: StyleSheetModel, classes: string, env: (name: string) => string | null | undefined);
    private lookup;
    private get;
    private under;
    defines(classes: readonly string[]): boolean;
    token(classes: string): TokenStyle | undefined;
    mark(classes: string, without?: string): MarkStyle | null;
    private edge;
    gutterElement(gutter: string, classes: string): PackedColor | null | undefined;
    themeSpec(): Partial<CanvasThemeSpec>;
}
export declare function themeCSSOf(state: EditorState, extra?: string, env?: (name: string) => string | null | undefined): ThemeCSS;
export declare function cssThemeSpec(state: EditorState, css?: ThemeCSS): CanvasThemeSpec;
