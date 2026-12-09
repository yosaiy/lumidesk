import type { AllowedOrigin, OriginProbeResult } from './types.ts';

export async function probeOrigin(origin: AllowedOrigin): Promise<OriginProbeResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const response = await fetch(origin, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    const xFrameOptions = response.headers.get('x-frame-options');
    const contentSecurityPolicy = response.headers.get('content-security-policy');

    const xfoBlocks =
      xFrameOptions !== null &&
      /^(deny|sameorigin)$/i.test(xFrameOptions.trim());
    const cspBlocks =
      contentSecurityPolicy !== null &&
      /frame-ancestors\s+[^;]*'none'|frame-ancestors\s+[^;]*'self'/i.test(
        contentSecurityPolicy,
      );

    return {
      origin,
      reachable: response.status >= 200 && response.status < 500,
      statusCode: response.status,
      latencyMs,
      xFrameOptions,
      contentSecurityPolicy,
      frameBlocked: xfoBlocks || cspBlocks,
      checkedAt: new Date().toISOString(),
    };
  } catch (err: unknown) {
    return {
      origin,
      reachable: false,
      statusCode: null,
      latencyMs: Date.now() - started,
      xFrameOptions: null,
      contentSecurityPolicy: null,
      frameBlocked: true,
      checkedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    clearTimeout(timeout);
  }
}
