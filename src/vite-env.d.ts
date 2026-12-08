/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APPS_SCRIPT_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'verovio/wasm' {
  const createVerovioModule: () => Promise<unknown>;
  export default createVerovioModule;
}

declare module 'verovio/esm' {
  export class VerovioToolkit {
    constructor(module: unknown);
    setOptions(options: Record<string, unknown>): void;
    loadData(data: string): boolean;
    getPageCount(): number;
    renderToSVG(pageNo?: number, xmlDeclaration?: boolean): string;
    renderToTimemap(options?: Record<string, unknown>): Array<{
      qstamp: number;
      tstamp: number;
      on?: string[];
      off?: string[];
      restsOn?: string[];
      restsOff?: string[];
      measureOn?: string;
      tempo?: number;
    }>;
    getElementAttr(xmlId: string): Record<string, string>;
    getMIDIValuesForElement(xmlId: string): {
      duration?: number;
      pitch?: number;
      time?: number;
    };
    getTimeForElement(xmlId: string): number;
    getVersion(): string;
    destroy(): void;
  }
}
