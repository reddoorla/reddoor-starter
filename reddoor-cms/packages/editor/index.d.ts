// What dist/index.js holds. build.ts writes it.

/** One file of the app, as text that `Buffer.from(body, encoding)` reads. */
export interface AppFile {
  type: string;
  encoding: "utf8" | "base64";
  body: string;
}

/** The files, by name. Each name has a hash of what is in the file. */
export declare const files: Readonly<Record<string, AppFile>>;
/** Every address of the app, as a path the gate can serve. All of them answer with `page`. */
export declare const addresses: readonly string[];
/** Those of them where somebody who signs in can land. */
export declare const landings: readonly string[];
/** The app's one page, with the nonce of the answer that carries it. */
export declare function page(nonce: string): string;
