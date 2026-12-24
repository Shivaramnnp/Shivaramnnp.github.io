/**
 * Safe mobile Vibration API wrapper for tactile arcade feedback.
 * Gracefully no-ops on desktop browsers or devices without haptics support.
 */

function trigger(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore blocked vibration calls (e.g. before user gesture or restricted iframe).
  }
}

export const haptics = {
  drop(): void {
    trigger(12);
  },
  merge(tier: number): void {
    if (tier >= 4) {
      trigger([22, 16, 32]);
    } else {
      trigger(18);
    }
  },
  swap(): void {
    trigger(10);
  },
  overdrive(): void {
    trigger([30, 20, 40, 20, 50]);
  },
  shake(): void {
    trigger([28, 22, 28, 22, 28]);
  },
  boom(): void {
    trigger([55, 25, 45]);
  },
  warning(): void {
    trigger(24);
  },
  titanWake(): void {
    trigger([60, 30, 80, 30, 100]);
  },
  win(): void {
    trigger([40, 25, 40, 25, 70, 30, 110]);
  },
  lose(): void {
    trigger([90, 40, 90]);
  },
};
