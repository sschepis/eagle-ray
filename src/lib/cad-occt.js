// OpenCascade.js (B-rep kernel) integration wrapper.
// opencascade.js's own `index.js` imports the .wasm as a bare specifier, which Vite
// rejects; we import the emscripten glue + wasm directly and hand the URL to
// `locateFile`. Browser/bundler-only (the raw .wasm import has no Node equivalent).
import ocFactory from 'opencascade.js/dist/opencascade.wasm.js';
import wasmUrl from 'opencascade.js/dist/opencascade.wasm.wasm?url';

let ocPromise = null;

export function getOC() {
    if (!ocPromise) {
        ocPromise = ocFactory({
            locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path),
        });
    }
    return ocPromise;
}
