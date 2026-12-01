export interface CardInfo {
    prefix: string;
    details: CardDetail[];

}

export interface CardDetail {
    row: number;
    col: number;
    title : string;
    type: string;
    /** Canonical target key for readings (DG1..DG4), not the API source prefix. */
    telemetryKeyPrefix?: string;
    /** Physical shaft key, independent of the dashboard slot. */
    shaftTelemetryPrefix?: string;
    /** Resolved horizontal bands; undefined keeps legacy behaviour. */
    visibleSections?: string[];
    /** Explicitly unsupported sensor readings; undefined keeps legacy behaviour. */
    hiddenParameters?: string[];
}


