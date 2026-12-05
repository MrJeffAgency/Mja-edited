import { type Extension, Facet, type EditorState, StateEffect, type Transaction } from "@codemirror/state";
import { ViewPlugin, ViewUpdate } from "@codemirror/view";
import { StyleModule } from "style-mod";
export declare const domViews: WeakMap<Node, unknown>;
export declare const viewPluginFacet: Facet<{
    plugin: ViewPlugin<any, any>;
    arg: any;
}, readonly {
    plugin: ViewPlugin<any, any>;
    arg: any;
}[]>;
export declare const baseClasses: {
    base: string;
    light: string;
    dark: string;
};
export declare function findProvider(ext: unknown, test: (p: any) => boolean): any;
export declare function isReplacedPlugin(plugin: ViewPlugin<any, any>): boolean;
export declare const nativeEquivalents: {
    whitespace: Set<ViewPlugin<any, any>>;
    trailingWhitespace: Set<ViewPlugin<any, any>>;
};
export declare const canvasBaseTheme: Extension;
export declare const canvasBaseModule: StyleModule;
export interface MeasureRequest<T> {
    read(view: any): T;
    write?(measure: T, view: any): void;
    key?: any;
}
export declare function themeClassesOf(state: EditorState): string;
export interface CompatView {
    state: EditorState;
    readonly dom: HTMLElement;
    requestFrame(): void;
}
export declare class PluginHost {
    private view;
    private instances;
    private specs;
    private measures;
    private mountedModules;
    private classes;
    private attrs;
    private updating;
    specsVersion: number;
    constructor(view: CompatView, prev?: PluginHost);
    get isUpdating(): boolean;
    uses(plugins: Set<ViewPlugin<any, any>>): boolean;
    init(): void;
    private syncPlugins;
    private ensure;
    private runUpdate;
    private destroyInstance;
    private log;
    makeUpdate(state: EditorState, trs: readonly Transaction[], flags?: number): ViewUpdate;
    update(update: ViewUpdate): void;
    get(plugin: ViewPlugin<any, any>): any;
    observe(type: string, event: Event): void;
    handle(type: string, event: Event): boolean;
    requestMeasure<T>(req?: MeasureRequest<T>): void;
    get hasMeasures(): boolean;
    runMeasures(): void;
    get themeClasses(): string;
    private mountStyles;
    private syncEditorAttrs;
    focusEffects(focused: boolean): StateEffect<any>[];
    destroy(): void;
}
export declare function wantsLineWrapping(state: EditorState, view: unknown): boolean;
