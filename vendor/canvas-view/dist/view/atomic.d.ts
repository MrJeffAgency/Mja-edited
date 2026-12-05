import { EditorSelection, type RangeSet } from "@codemirror/state";
export declare function skipAtomicRanges(atoms: readonly RangeSet<any>[], pos: number, bias: number): number;
export declare function skipAtomsForSelection(atoms: readonly RangeSet<any>[], sel: EditorSelection): EditorSelection;
