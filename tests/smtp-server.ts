// Faux serveur d'envoi pour les tests : protocole SMTP minimal sur 127.0.0.1, aucun e-mail réel.
import { createServer, type AddressInfo, type Socket } from "node:net";

export type FakeSmtp = { port: number; mails: string[]; sessions: number; mail: string; data: string | null; close(): Promise<void> };
/** `mail` et `data` : réponses à MAIL FROM et à la fin du message ; data null = coupure sans réponse. */
export async function fakeSmtp(): Promise<FakeSmtp> {
  const sockets = new Set<Socket>();
  const state: FakeSmtp = { port: 0, mails: [], sessions: 0, mail: "250 OK", data: "250 OK", close: async () => {} };
  const server = createServer((socket) => {
    sockets.add(socket); state.sessions++;
    let buffer = "", body = false;
    socket.on("error", () => {}).on("close", () => sockets.delete(socket));
    socket.write("220 essai\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const end = body ? "\r\n.\r\n" : "\r\n", at = buffer.indexOf(end);
        if (at < 0) return;
        const line = buffer.slice(0, at); buffer = buffer.slice(at + end.length);
        if (body) {
          body = false; state.mails.push(line);
          if (state.data === null) return void socket.destroy();
          socket.write(`${state.data}\r\n`);
        } else if (/^DATA/i.test(line)) { body = true; socket.write("354 Continuez\r\n"); }
        else if (/^MAIL/i.test(line)) socket.write(`${state.mail}\r\n`);
        else if (/^QUIT/i.test(line)) socket.end("221 Au revoir\r\n");
        else socket.write("250 OK\r\n");
      }
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  state.port = (server.address() as AddressInfo).port;
  state.close = () => new Promise((done) => { for (const socket of sockets) socket.destroy(); server.close(() => done()); });
  return state;
}
