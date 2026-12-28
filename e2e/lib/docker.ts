import { request } from "node:http";

// The Docker Engine API through the mounted socket: no Docker CLI in the browser image.
const project = process.env.COMPOSE_PROJECT ?? "c4rsys-e2e";

function call(method: string, path: string, body?: unknown): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const headers = body === undefined ? undefined : { "Content-Type": "application/json" };
    const req = request({ socketPath: "/var/run/docker.sock", path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        if ((res.statusCode ?? 500) >= 300) reject(new Error(`${method} ${path}: ${res.statusCode} ${body}`));
        else resolve(body);
      });
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function containerId(service: string): Promise<string> {
  const filters = JSON.stringify({
    label: [`com.docker.compose.project=${project}`, `com.docker.compose.service=${service}`],
  });
  const list = JSON.parse((await call("GET", `/containers/json?filters=${encodeURIComponent(filters)}`)).toString()) as {
    Id: string;
  }[];
  if (!list[0]) throw new Error(`No running container for ${service}`);
  return list[0].Id;
}

/** The latest code sent to `email`, from the «DEV MAIL» line of the server log. The code is
 * letters and digits only: in a JSON log line (audit item 22) the quote after it is not taken.
 * A long scenario writes many lines after its mail: the tail read is long enough to keep it. */
export async function mailCode(email: string, after = ""): Promise<string> {
  const id = await containerId("backend");
  const pattern = new RegExp(`DEV MAIL to ${email.replace(/[.+]/g, "\\$&")}: \\S+ code ([0-9A-Za-z]+)`, "g");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const log = (await call("GET", `/containers/${id}/logs?stdout=1&stderr=1&tail=5000`)).toString("latin1");
    const codes = [...log.matchAll(pattern)].map((m) => m[1]).filter((code): code is string => Boolean(code));
    const code = codes[codes.length - 1];
    if (code && code !== after) return code;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`No mail code for ${email}`);
}

/** The path of the latest link sent to `email`: `/<page>/<token>`. */
export async function mailUrl(email: string, page: string, after = ""): Promise<string> {
  const id = await containerId("backend");
  const pattern = new RegExp(`DEV MAIL to ${email.replace(/[.+]/g, "\\$&")}: [a-z ]+ https?://[^/\\s]+(/${page}/[\\w-]+)`, "g");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const log = (await call("GET", `/containers/${id}/logs?stdout=1&stderr=1&tail=5000`)).toString("latin1");
    const path = [...log.matchAll(pattern)].map((m) => m[1]).at(-1);
    if (path && path !== after) return path;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`No link «${page}» for ${email}`);
}

export async function restart(service: string): Promise<void> {
  await call("POST", `/containers/${await containerId(service)}/restart?t=10`);
}

/** Forgets how many codes were asked for from the address of the scenarios, in the database of
 * the e2e stand only. The server allows 30 an hour from one address, and the scenarios — all
 * from one address — register more users than that in a run; the limit of the server itself is
 * not touched. */
export async function forgetRequestCounts(): Promise<void> {
  await runSql("DELETE FROM ip_request_count");
}

/** Leaves a signed document without its PDF, as those signed before the PDFs were made. */
export async function forgetSignedPdf(documentId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(documentId)) throw new Error("Not an id of a document");
  // A made file is protected by a trigger, switched off for this one command.
  await runSql(`SET session_replication_role = replica; DELETE FROM document_signed_pdf WHERE document_id = '${documentId}'`);
}

/** In the database of the e2e stand only. */
async function runSql(query: string): Promise<void> {
  await run("db", ["sh", "-c", `psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "${query}"`]);
}

/** Reads the queued documents in place of the worker, which the stand does not run: the outer
 * service is replaced by these answers, one for each kind of a document. */
export async function readDocuments(answers: Record<string, unknown>): Promise<void> {
  const data = Buffer.from(JSON.stringify(answers)).toString("base64");
  const code = [
    "import base64, json",
    "from decimal import Decimal",
    "from django.conf import settings",
    "from c4rsys.recognition import queue, services",
    `answers = json.loads(base64.b64decode('${data}'))`,
    "services.register('e2e', lambda kind, content, content_type: services.Reply(answers[kind.code], services.Spent('e2e', 0, 0, Decimal(0))))",
    "settings.C4R_INVOICE_RECOGNITION = 'e2e'",
    "while queue.run_one(): pass",
  ].join("\n");
  await run("backend", ["python", "manage.py", "shell", "-c", code], 300);
}

async function run(service: string, command: string[], attempts = 50): Promise<void> {
  const id = await containerId(service);
  const exec = JSON.parse((await call("POST", `/containers/${id}/exec`, { Cmd: command })).toString()) as { Id: string };
  await call("POST", `/exec/${exec.Id}/start`, { Detach: true });
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const state = JSON.parse((await call("GET", `/exec/${exec.Id}/json`)).toString()) as { Running: boolean; ExitCode: number | null };
    if (!state.Running) {
      if (state.ExitCode) throw new Error(`The command in «${service}» failed: exit code ${state.ExitCode}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`The command in «${service}» did not finish in time`);
}
