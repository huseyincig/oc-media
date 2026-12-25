import { registerHooks } from "node:module";
const NOOP_OPEN_URL = "oc-studio-noop://open";
const NOOP_OPEN_SOURCE = "export default async function open() { return undefined; }\nexport const apps = {};\n";
if (typeof registerHooks === "function") {
    registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "open") {
                return { url: NOOP_OPEN_URL, shortCircuit: true };
            }
            return nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
            if (url === NOOP_OPEN_URL) {
                return {
                    format: "module",
                    source: NOOP_OPEN_SOURCE,
                    shortCircuit: true,
                };
            }
            return nextLoad(url, context);
        },
    });
}
//# sourceMappingURL=clip-no-open.js.map