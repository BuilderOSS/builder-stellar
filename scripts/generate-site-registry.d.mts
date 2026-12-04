export declare const MAX_ASSET_BYTES: number;
export declare function collectSites(root: string, publicDirectory: string): unknown[];
export declare function checkSites(sources: unknown[]): unknown[];
export declare function registrySource(sources: unknown[]): string;
export declare function originsOf(sites: unknown[]): { domains: string[]; connect: string[]; images: string[] };
export declare function originsSource(origins: { domains: string[]; connect: string[]; images: string[] }): string;
export declare function walletConnectOriginsText(origins: { domains: string[] }): string;
