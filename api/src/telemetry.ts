import type { FastifyInstance } from "fastify";
import { type Attributes, type Context, context, propagation, type Span, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, type SpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

// Trace: theo một bài đi qua api → queue → worker → AI, xem mỗi bước tốn bao lâu.
// Một trace gồm nhiều span, mỗi span là một bước.

const tracer = trace.getTracer("api");
let provider: TracerProvider | undefined;

export function startTracing(processor: SpanProcessor): void {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": "api" }),
    spanProcessors: [processor],
  });
  trace.setGlobalTracerProvider(provider);
}

// Không đặt địa chỉ nhận trace thì tắt hẳn: mọi hàm bên dưới vẫn gọi được nhưng không làm gì.
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) startTracing(new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }));

// Gửi nốt các span còn trong bộ nhớ. Nơi nhận đang tắt thì bỏ qua, không được làm hỏng việc tắt app.
export async function stopTracing(): Promise<void> {
  await provider?.shutdown().catch(() => {});
}

function fail(span: Span, err: unknown): void {
  span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
}

// Ghi lại một bước bên trong request. Ngoài request (vd kiểm tra sức khoẻ mỗi 10 giây) thì không ghi, cho đỡ rác.
export async function step<T>(name: string, attributes: Attributes, run: () => Promise<T>): Promise<T> {
  if (!trace.getActiveSpan()) return run();
  return tracer.startActiveSpan(name, { kind: SpanKind.CLIENT, attributes }, async (span) => {
    try {
      return await run();
    } catch (err) {
      fail(span, err);
      throw err;
    } finally {
      span.end();
    }
  });
}

// Mã trace hiện tại, gửi kèm job để worker ghi tiếp vào cùng một trace.
export function traceHeaders(): { traceparent?: string } {
  const headers: { traceparent?: string } = {};
  propagation.inject(context.active(), headers);
  return headers;
}

const UNTRACED = new Set(["/healthz", "/readyz"]);

export function tracing(app: FastifyInstance): void {
  const contexts = new WeakMap<object, Context>();

  app.addHook("onRequest", async (req, reply) => {
    const route = req.routeOptions.url;
    if (!route || UNTRACED.has(route)) return;
    const span = tracer.startSpan(`${req.method} ${route}`, {
      kind: SpanKind.SERVER,
      attributes: { "http.request.method": req.method, "http.route": route },
    });
    if (!span.isRecording()) return;
    contexts.set(req, trace.setSpan(context.active(), span));
    // Log của request có trace_id, nên từ một dòng log mở được trace và ngược lại.
    req.log = reply.log = req.log.child({ trace_id: span.spanContext().traceId });
  });

  // Bật ở preHandler chứ không phải onRequest: đọc body xong thì context đặt từ trước có thể đã mất.
  app.addHook("preHandler", (req, _reply, done) => {
    const ctx = contexts.get(req);
    if (ctx) context.with(ctx, done);
    else done();
  });

  app.addHook("onResponse", async (req, reply) => {
    const ctx = contexts.get(req);
    const span = ctx && trace.getSpan(ctx);
    if (!span) return;
    span.setAttribute("http.response.status_code", reply.statusCode);
    if (reply.statusCode >= 500) fail(span, `HTTP ${reply.statusCode}`);
    span.end();
  });
}
