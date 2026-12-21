export interface InterruptLatchOptions {
  readonly windowMs?: number;
  readonly isBusy: () => boolean;
  readonly onArmedChange?: (armed: boolean) => void;
  readonly onAbort: () => void;
}

export interface InterruptLatch {
  readonly isArmed: () => boolean;
  readonly pressEscape: () => "ignored" | "armed" | "aborted";
  readonly disarm: () => void;
  readonly dispose: () => void;
}

const DEFAULT_INTERRUPT_WINDOW_MS = 2000;

export function createInterruptLatch(options: InterruptLatchOptions): InterruptLatch {
  const windowMs = options.windowMs ?? DEFAULT_INTERRUPT_WINDOW_MS;
  let armed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const setArmed = (next: boolean): void => {
    if (armed !== next) {
      armed = next;
      options.onArmedChange?.(next);
    }
  };

  const disarm = (): void => {
    clearTimer();
    setArmed(false);
  };

  const pressEscape = (): "ignored" | "armed" | "aborted" => {
    if (!options.isBusy()) {
      disarm();
      return "ignored";
    }

    if (armed) {
      disarm();
      options.onAbort();
      return "aborted";
    }

    clearTimer();
    setArmed(true);
    timer = setTimeout(() => {
      timer = null;
      setArmed(false);
    }, windowMs);
    return "armed";
  };

  return {
    isArmed: () => armed,
    pressEscape,
    disarm,
    dispose: disarm,
  };
}
