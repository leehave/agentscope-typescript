/**
 * Tracer factory stub for OpenTelemetry tracing.
 * Port of agentscope.middleware._tracing._setup
 *
 * Defines minimal Span / Tracer interfaces so the tracing middleware
 * can be compiled without an OTel SDK dependency.  Real OTel integration
 * can be swapped in later by providing a TracerProvider.
 */

// ─── Span & Tracer interfaces (no OTel SDK required) ───────────

export interface Span {
  setAttribute(key: string, value: unknown): void;
  setAttributes(attrs: Record<string, unknown>): void;
  setStatus(status: { code: number; message?: string }): void;
  recordException(exception: unknown): void;
  end(): void;
}

export interface Tracer {
  startSpan(
    name: string,
    opts?: { attributes?: Record<string, unknown> },
  ): Span;
}

// ─── Noop implementations ──────────────────────────────────────

class NoopSpan implements Span {
  setAttribute(_key: string, _value: unknown): void { /* noop */ }
  setAttributes(_attrs: Record<string, unknown>): void { /* noop */ }
  setStatus(_status: { code: number; message?: string }): void { /* noop */ }
  recordException(_exception: unknown): void { /* noop */ }
  end(): void { /* noop */ }
}

const NOOP_SPAN = new NoopSpan();

class NoopTracer implements Tracer {
  startSpan(
    _name: string,
    _opts?: { attributes?: Record<string, unknown> },
  ): Span {
    return NOOP_SPAN;
  }
}

const NOOP_TRACER = new NoopTracer();
let _tracer: Tracer = NOOP_TRACER;

// ─── Public API ────────────────────────────────────────────────

/**
 * Get the current tracer instance.
 * Returns the noop tracer by default; a real tracer can be set
 * via `setupTracing`.
 */
export function _getTracer(): Tracer {
  return _tracer;
}

/**
 * Replace the tracer with a custom implementation (e.g. real OTel).
 */
export function setupTracing(tracer: Tracer): void {
  _tracer = tracer;
}

/**
 * Check whether a real (non-noop) tracer is installed.
 * Always returns false when only the default noop tracer is active.
 */
export function _checkTracingEnabled(): boolean {
  return _tracer !== NOOP_TRACER;
}
