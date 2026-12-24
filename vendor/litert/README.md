LiteRT.js 2.6.0 (`@litertjs/core`, `@litertjs/wasm-utils`), Google, Apache License 2.0. https://github.com/google-ai-edge/LiteRT

Runs the finger-landmark network in the browser through WebGPU. Changes from the published packages:

- `litert.js` imports `./wasm_utils.js` instead of `@litertjs/wasm-utils`, so that it also loads in a worker (import maps do not apply there).
- Only the two single-threaded WebAssembly builds are kept (with and without relaxed SIMD); source maps are removed.
