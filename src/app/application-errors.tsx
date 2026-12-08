import { createSignal, Errored, Loading, onSettled, Show, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";

function ErrorAlert(props: { error: Accessor<unknown>; dismiss?: () => void; retry?: () => void }) {
  const message = () => {
    const error = props.error();
    return error instanceof Error ? error.message : String(error);
  };
  return (
    <div
      role="alert"
      class="flex items-center gap-3 border border-destructive/30 bg-card px-4 py-2 text-sm"
    >
      <span class="flex-1">{message()}</span>
      <Show when={props.retry}>
        <button type="button" onClick={() => props.retry?.()}>
          Retry
        </button>
      </Show>
      <Show when={props.dismiss}>
        <button type="button" onClick={() => props.dismiss?.()}>
          Dismiss
        </button>
      </Show>
    </div>
  );
}

export function ApplicationErrorBoundary(props: { children: JSX.Element }) {
  const [failure, setFailure] = createSignal<{ reason: unknown }>();
  onSettled(() => {
    const error = (event: ErrorEvent) => setFailure({ reason: event.error ?? event.message });
    const rejected = (event: PromiseRejectionEvent) => setFailure({ reason: event.reason });
    window.addEventListener("error", error);
    window.addEventListener("unhandledrejection", rejected);
    return () => {
      window.removeEventListener("error", error);
      window.removeEventListener("unhandledrejection", rejected);
    };
  });
  return (
    <>
      <Show when={failure()}>
        <ErrorAlert error={() => failure()?.reason} dismiss={() => setFailure(undefined)} />
      </Show>
      <Errored fallback={(error, retry) => <ErrorAlert error={error} retry={retry} />}>
        <Loading fallback={<p role="status">Loading…</p>}>{props.children}</Loading>
      </Errored>
    </>
  );
}
