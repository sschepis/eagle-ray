// occt-import-js (STEP/IGES/BRep → tessellated mesh) integration wrapper.
// The emscripten factory locates its .wasm next to the script; under Vite we point
// `locateFile` at the asset URL explicitly.
import occtFactory from 'occt-import-js';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';

let occtPromise = null;

export function getOCCT() {
    if (!occtPromise) {
        occtPromise = occtFactory({
            locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path),
        });
    }
    return occtPromise;
}
