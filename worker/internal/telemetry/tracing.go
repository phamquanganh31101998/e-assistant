package telemetry

import (
	"context"
	"os"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

var tracer = otel.Tracer("worker")

// StartTracing gửi trace tới OTEL_EXPORTER_OTLP_ENDPOINT. Không đặt biến này thì tắt hẳn,
// các hàm khác vẫn gọi được nhưng không làm gì. Hàm trả về gửi nốt các span còn trong bộ nhớ.
func StartTracing(ctx context.Context, onError func(error)) (func(context.Context) error, error) {
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") == "" {
		return func(context.Context) error { return nil }, nil
	}
	exporter, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, err
	}
	otel.SetErrorHandler(otel.ErrorHandlerFunc(onError))
	return setProvider(sdktrace.WithBatcher(exporter)).Shutdown, nil
}

func setProvider(opts ...sdktrace.TracerProviderOption) *sdktrace.TracerProvider {
	provider := sdktrace.NewTracerProvider(append(opts,
		sdktrace.WithResource(resource.NewSchemaless(attribute.String("service.name", "worker"))))...)
	otel.SetTracerProvider(provider)
	return provider
}

// TraceID trả mã trace đang chạy để ghi vào log, rỗng nếu không có.
func TraceID(ctx context.Context) string {
	if sc := trace.SpanContextFromContext(ctx); sc.HasTraceID() {
		return sc.TraceID().String()
	}
	return ""
}

func end(span trace.Span, err error) {
	if err != nil {
		span.SetStatus(codes.Error, err.Error())
	}
	span.End()
}

// Step ghi lại một bước của job.
func Step(ctx context.Context, name string, run func(context.Context) error) error {
	ctx, span := tracer.Start(ctx, name)
	err := run(ctx)
	end(span, err)
	return err
}

// parent nối vào trace mà API gửi kèm trong job. Rỗng thì job bắt đầu một trace mới.
func parent(ctx context.Context, traceparent string) context.Context {
	return propagation.TraceContext{}.Extract(ctx, propagation.MapCarrier{"traceparent": traceparent})
}
