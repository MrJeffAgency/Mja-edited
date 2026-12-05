export type PathElement = readonly string[];
export type Declarations = {
    readonly [prop: string]: string;
};
export declare function splitTop(text: string, sep: string): string[];
export declare function cssLength(value: string, em?: number): number | null;
export type StyleSource = {
    getRules(): string;
} | string;
export declare class StyleSheetModel {
    private byClass;
    private classes;
    private cache;
    readonly ruleCount: number;
    constructor(sources: readonly StyleSource[]);
    static of(modules: readonly StyleSource[], extra?: readonly StyleSource[]): StyleSheetModel;
    defines(cls: string): boolean;
    resolve(path: readonly PathElement[], without?: string): Declarations;
    inherited(path: readonly PathElement[], prop: string, without?: string): string | null;
    value(value: string | null | undefined, path: readonly PathElement[], env?: (name: string) => string | null, depth?: number): string | null;
}
export declare function insetFrame(shadow: string | null | undefined): {
    color: string;
    width: number;
} | null;
