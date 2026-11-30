// Types for meshopt-decoder.js: meshoptimizer 1.3.0's meshopt_decoder_reference.js, copied unchanged (MIT; LICENSE-meshoptimizer.md).
// It is plain JavaScript, so it runs under the page's CSP, which allows no WebAssembly.
export declare const MeshoptDecoder: {
  supported: boolean;
  ready: Promise<void>;
  decodeGltfBuffer(target: Uint8Array, count: number, size: number, source: Uint8Array, mode: string, filter?: string): void;
};
