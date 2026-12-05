export declare function splinePosition(t: number): number;
export declare function splineVelocity(t: number): number;
export interface Fling {
    distance: number;
    duration: number;
    velocity: number;
}
export declare function computeFling(velocity: number, dpr: number): Fling;
export declare class VelocityTracker {
    private t;
    private x;
    private static horizon;
    private static maxSamples;
    reset(): void;
    add(time: number, pos: number): void;
    velocity(now: number): number;
}
