var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// ../worker/qa-lab.ts
var GITHUB_OWNER = "joaquinganan";
var GITHUB_REPO = "portfolio-e2e-automation";
var GITHUB_WORKFLOW = "playwright.yml";
var QA_LAB_ORIGINS = /* @__PURE__ */ new Set([
  "https://joaquinganan.dev",
  "https://www.joaquinganan.dev",
  "https://joaquinganan-dev.joaquinganan.chatgpt.site"
]);
var DISPATCH_COOLDOWN_MS = 10 * 60 * 1e3;
function corsHeaders(request) {
  const origin = request.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": QA_LAB_ORIGINS.has(origin) ? origin : "https://joaquinganan.dev",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin"
  };
}
__name(corsHeaders, "corsHeaders");
function json(request, body, init = {}) {
  return Response.json(body, {
    ...init,
    headers: { ...corsHeaders(request), "Cache-Control": "no-store", ...init.headers }
  });
}
__name(json, "json");
async function github(env, path, init = {}) {
  const send = /* @__PURE__ */ __name((token) => fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      ...token ? { Authorization: `Bearer ${token}` } : {},
      "User-Agent": "joaquinganan-qa-lab",
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers
    }
  }), "send");
  let response = await send(env.GITHUB_ACTIONS_TOKEN);
  if (response.status === 401 && (init.method ?? "GET") === "GET") {
    console.error("GITHUB_ACTIONS_TOKEN was rejected (401); reading without it. Renew the token.");
    response = await send();
  }
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`GitHub API ${response.status}: ${message.slice(0, 240)}`);
  }
  return response;
}
__name(github, "github");
function normalizeRun(run) {
  const started = run.run_started_at ? Date.parse(run.run_started_at) : Date.parse(run.created_at);
  const finished = run.status === "completed" ? Date.parse(run.updated_at) : Date.now();
  return {
    id: run.id,
    number: run.run_number,
    title: run.display_title,
    event: run.event,
    status: run.status,
    conclusion: run.conclusion,
    url: run.html_url,
    branch: run.head_branch,
    commit: run.head_sha.slice(0, 7),
    commitSha: run.head_sha,
    actor: run.actor?.login ?? "GitHub Actions",
    createdAt: run.created_at,
    startedAt: run.run_started_at,
    updatedAt: run.updated_at,
    durationSeconds: Math.max(0, Math.round((finished - started) / 1e3))
  };
}
__name(normalizeRun, "normalizeRun");
async function getQaLabStatus(request, env) {
  const requestId = new URL(request.url).searchParams.get("request_id");
  const runsResponse = await github(
    env,
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}/runs?per_page=10`
  );
  const runsPayload = await runsResponse.json();
  const requestedRun = requestId ? runsPayload.workflow_runs.find((run) => run.display_title.includes(requestId)) : void 0;
  const selectedRun = requestedRun ?? runsPayload.workflow_runs[0];
  if (!selectedRun) return json(request, { error: "No workflow runs are available." }, { status: 404 });
  const [jobsResponse, artifactsResponse] = await Promise.all([
    github(env, `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/runs/${selectedRun.id}/jobs?per_page=20`),
    github(env, `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/runs/${selectedRun.id}/artifacts?per_page=20`)
  ]);
  const jobsPayload = await jobsResponse.json();
  const artifactsPayload = await artifactsResponse.json();
  const reportArtifact = artifactsPayload.artifacts.find(
    (artifact) => artifact.name === "playwright-report" && !artifact.expired
  );
  return json(request, {
    run: normalizeRun(selectedRun),
    requestedRunFound: requestId ? Boolean(requestedRun) : true,
    coverage: {
      definedTests: 33,
      executions: 93,
      projects: 5,
      categories: [
        { name: "Smoke", defined: 5, executions: 15 },
        { name: "Regression", defined: 22, executions: 66 },
        { name: "Responsive", defined: 6, executions: 12 }
      ],
      browsers: [
        { project: "chromium-desktop", target: "Desktop Chrome", executions: 27 },
        { project: "firefox-desktop", target: "Desktop Firefox", executions: 27 },
        { project: "webkit-desktop", target: "Desktop Safari", executions: 27 },
        { project: "mobile-chrome", target: "Pixel 7", executions: 6 },
        { project: "mobile-safari", target: "iPhone 15", executions: 6 }
      ]
    },
    environment: { name: "Production", baseUrl: "https://joaquinganan.dev", runner: "ubuntu-latest" },
    jobs: jobsPayload.jobs,
    artifacts: artifactsPayload.artifacts.map((artifact) => ({
      ...artifact,
      downloadUrl: `${selectedRun.html_url}/artifacts/${artifact.id}`
    })),
    links: {
      report: reportArtifact ? `${selectedRun.html_url}/artifacts/${reportArtifact.id}` : selectedRun.html_url,
      repository: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`,
      actions: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}`
    }
  });
}
__name(getQaLabStatus, "getQaLabStatus");
async function dispatchQaLab(request, env) {
  const origin = request.headers.get("Origin") ?? "";
  if (!QA_LAB_ORIGINS.has(origin)) return json(request, { error: "Origin not allowed." }, { status: 403 });
  if (!request.headers.get("Content-Type")?.includes("application/json")) {
    return json(request, { error: "JSON body required." }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  if (!body || body.intent !== "run-production-regression" || body.website) {
    return json(request, { error: "Invalid request." }, { status: 400 });
  }
  const latestResponse = await github(
    env,
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}/runs?per_page=1`
  );
  const latestPayload = await latestResponse.json();
  const activeRun = latestPayload.workflow_runs.find((run) => run.status !== "completed");
  if (activeRun) {
    return json(request, { error: "A QA Lab run is already active.", run: normalizeRun(activeRun) }, { status: 409 });
  }
  const requestId = crypto.randomUUID();
  const now = Date.now();
  const reserved = await env.DB.prepare(
    `INSERT INTO qa_lab_dispatch_locks (key, request_id, dispatched_at)
     VALUES ('production', ?1, ?2)
     ON CONFLICT(key) DO UPDATE SET request_id = ?1, dispatched_at = ?2
     WHERE qa_lab_dispatch_locks.dispatched_at <= ?3
     RETURNING request_id`
  ).bind(requestId, now, now - DISPATCH_COOLDOWN_MS).first();
  if (!reserved) {
    const lock = await env.DB.prepare(
      "SELECT dispatched_at FROM qa_lab_dispatch_locks WHERE key = 'production'"
    ).first();
    const retryAfterSeconds = Math.max(1, Math.ceil(((lock?.dispatched_at ?? now) + DISPATCH_COOLDOWN_MS - now) / 1e3));
    return json(request, { error: "The QA Lab is cooling down.", retryAfterSeconds }, { status: 429 });
  }
  try {
    await github(env, `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}/dispatches`, {
      method: "POST",
      body: JSON.stringify({ ref: "main", inputs: { request_id: requestId } })
    });
  } catch (error) {
    await env.DB.prepare(
      "DELETE FROM qa_lab_dispatch_locks WHERE key = 'production' AND request_id = ?1"
    ).bind(requestId).run();
    throw error;
  }
  return json(request, { requestId, status: "queued" }, { status: 202 });
}
__name(dispatchQaLab, "dispatchQaLab");
async function handleQaLab(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (!env.GITHUB_ACTIONS_TOKEN) return json(request, { error: "QA Lab integration is not configured." }, { status: 503 });
  try {
    if (request.method === "GET") return await getQaLabStatus(request, env);
    if (request.method === "POST") return await dispatchQaLab(request, env);
    return json(request, { error: "Method not allowed." }, { status: 405 });
  } catch (error) {
    console.error("QA Lab error", error);
    return json(request, { error: "The QA Lab could not reach GitHub Actions." }, { status: 502 });
  }
}
__name(handleQaLab, "handleQaLab");

// index.ts
var worker = {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/api/qa-lab") return handleQaLab(request, env);
    return new Response("Not Found", { status: 404 });
  }
};
var index_default = worker;

// ../node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    return Response.json(error, {
      status: 500,
      headers: { "MF-Experimental-Error-Stack": "true" }
    });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-FlHJqb/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = index_default;

// ../node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-FlHJqb/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker2) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker2;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker2.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker2.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker2,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker2.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker2.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
