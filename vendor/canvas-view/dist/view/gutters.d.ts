import type { RangeSet } from "@codemirror/state";
import { type GutterMarker } from "@codemirror/view";
import { type PackedColor } from "../core/color";
export interface GutterConfig {
    class: string;
    markers: (view: any) => RangeSet<GutterMarker> | readonly RangeSet<GutterMarker>[];
    lineMarker: (view: any, line: any, others: readonly GutterMarker[]) => GutterMarker | null;
    domEventHandlers: {
        [event: string]: (view: any, line: any, event: Event) => boolean;
    };
    side?: "before" | "after";
}
export interface MarkerLook {
    shape: "dot" | "triangle" | "square" | "bar" | null;
    color: PackedColor | null;
    text: string;
    textColor: PackedColor | null;
    dom: HTMLElement | null;
}
export declare class Gutters {
    private looks;
    columns(state: any): readonly GutterConfig[];
    hasLineMarker(g: GutterConfig): boolean;
    markerSets(g: GutterConfig, view: any): readonly RangeSet<GutterMarker>[];
    look(marker: GutterMarker, view: any): MarkerLook;
}
