import { useEffect, useState } from 'react';

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

export interface BatteryState {
  supported: boolean;
  level: number | null; // 0-100
  charging: boolean;
  low: boolean;
}

export function useBattery(): BatteryState {
  const [state, setState] = useState<BatteryState>({
    supported: false,
    level: null,
    charging: false,
    low: false,
  });

  useEffect(() => {
    let battery: BatteryManagerLike | null = null;
    let cancelled = false;

    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> };
    if (!nav.getBattery) return;

    const sync = () => {
      if (!battery || cancelled) return;
      const pct = Math.round(battery.level * 100);
      setState({
        supported: true,
        level: pct,
        charging: battery.charging,
        low: !battery.charging && pct <= 20,
      });
    };

    nav
      .getBattery()
      .then((bat) => {
        if (cancelled) return;
        battery = bat;
        sync();
        bat.addEventListener('levelchange', sync);
        bat.addEventListener('chargingchange', sync);
      })
      .catch(() => {
        // Battery API unavailable or blocked
      });

    return () => {
      cancelled = true;
      if (battery) {
        battery.removeEventListener('levelchange', sync);
        battery.removeEventListener('chargingchange', sync);
      }
    };
  }, []);

  return state;
}
