/** Standalone Cloudflare Worker that serves only the QA Lab API (the site itself is on GitHub Pages). */
import { handleQaLab, type QaLabEnv } from "../worker/qa-lab";

const worker = {
  async fetch(request: Request, env: QaLabEnv): Promise<Response> {
    if (new URL(request.url).pathname === "/api/qa-lab") return handleQaLab(request, env);
    return new Response("Not Found", { status: 404 });
  },
};

export default worker;
