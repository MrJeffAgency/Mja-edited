import { type InputHost } from "./input";
export interface MenuControl {
    writable(): boolean;
    focus(): void;
    holdFocus(hold: boolean): void;
}
export declare class NativeContextMenu {
    private host;
    private ctl;
    private el;
    private armed;
    private open;
    private disarmTimer;
    private handlers;
    constructor(host: InputHost, view: unknown, ctl: MenuControl);
    get focused(): boolean;
    owns(e: Event): boolean;
    arm(x: number, y: number): void;
    show(): void;
    close(refocus: boolean): void;
    private create;
    private onCopy;
    private onPaste;
    private onBeforeInput;
    private onSelectionChange;
    private onKeyDown;
    private onBlur;
    destroy(): void;
}
