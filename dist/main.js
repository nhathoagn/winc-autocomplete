import { AutocompleteController } from "./autocomplete.js";
import { RpcTransport, logDebug } from "./protocol.js";
const transport = new RpcTransport(process.stdin, process.stdout);
const controller = new AutocompleteController({ rpc: transport });
function shutdown() {
    controller.dispose();
    transport.dispose();
    process.exit(0);
}
transport.onNotification(async (method, params) => {
    if (method === "winc/exit") {
        shutdown();
        return;
    }
    await controller.handleNotification(method, params);
});
transport.onRequest((method, params) => controller.handleRequest(method, params));
process.on("uncaughtException", (err) => {
    logDebug(`uncaughtException: ${err.message}`);
});
process.on("unhandledRejection", (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    logDebug(`unhandledRejection: ${message}`);
});
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
transport.start();
