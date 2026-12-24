// Démarre le site derrière `porte`. Next.js construit l'adresse de chaque requête avec le nom et le
// port donnés ici : sans la vraie adresse, tous les contrôles « même origine » refuseraient le site.
import { createServer } from "node:http";
import next from "next";

const site = new URL(process.env.NEXT_PUBLIC_APP_URL);
if (site.protocol !== "https:") throw new Error("NEXT_PUBLIC_APP_URL doit être en https.");
const app = next({ dev: false, hostname: site.hostname, port: Number(site.port) || 443 });
const handle = app.getRequestHandler();
await app.prepare();
const server = createServer((request, response) => {
  request.headers["x-forwarded-proto"] = "https";
  void handle(request, response);
});
server.listen(Number(process.env.PORT_ECOUTE) || 3000, process.env.ADRESSE_ECOUTE || "0.0.0.0", () => console.log(`Site prêt : ${site.origin}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close(() => process.exit(0)));
